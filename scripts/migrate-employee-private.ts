/**
 * TeamFlow employee_private Migration, Verification, Cleanup & Rollback Script
 *
 * Defaults to READ-ONLY --dry-run mode. Never modifies Firestore unless --apply is passed.
 * Always performs a GLOBAL ownership/missing-companyId audit even when --company=<ID> is passed.
 *
 * Usage (via tsx):
 *   1) Global read-only dry-run audit + JSON backup:
 *      npx tsx scripts/migrate-employee-private.ts --dry-run --backup-out=backup-before-cutover.json
 *
 *   2) Backfill missing sensitive fields users/{uid} -> employee_private/{uid}
 *      (idempotent; preserves newer private data; keeps legacy users/* fields intact):
 *      npx tsx scripts/migrate-employee-private.ts --mode=backfill --apply --backup-out=backup-before-backfill.json
 *
 *   3) Verify completeness & ownership integrity (read-only):
 *      npx tsx scripts/migrate-employee-private.ts --mode=verify
 *
 *   4) Cleanup legacy sensitive fields from users/{uid} (run ONLY after verification;
 *      hard-fails and performs zero deletes if ANY mismatch, missing companyId, or missing private doc exists):
 *      npx tsx scripts/migrate-employee-private.ts --mode=cleanup --dry-run
 *      npx tsx scripts/migrate-employee-private.ts --mode=cleanup --apply
 *
 *   5) Rollback (restores sensitive fields from employee_private/{uid} back onto users/{uid}):
 *      npx tsx scripts/migrate-employee-private.ts --mode=rollback --dry-run
 *      npx tsx scripts/migrate-employee-private.ts --mode=rollback --apply
 *
 * Auth: reads FIREBASE_SERVICE_ACCOUNT_KEY (server-only JSON string), GOOGLE_APPLICATION_CREDENTIALS,
 *       or FIRESTORE_EMULATOR_HOST. Never hardcode secrets.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { SENSITIVE_USER_FIELDS, privateValuesEqual } from '../utils/employeePrivateSync.js';

export type MigrationMode = 'backfill' | 'verify' | 'cleanup' | 'rollback';

export interface MigrationDocEntry {
  id: string;
  data: Record<string, any>;
}

export interface OwnershipIssue {
  uid: string;
  kind:
    | 'user_missing_company_id'
    | 'user_non_canonical_company_id'
    | 'private_missing_company_id'
    | 'private_non_canonical_company_id'
    | 'private_user_id_mismatch'
    | 'company_id_mismatch'
    | 'orphan_employee_private';
  detail: string;
}

export interface PlannedOperation {
  uid: string;
  companyId: string;
  action: 'backfill' | 'cleanup' | 'rollback';
  fields: string[];
  patch: Record<string, any>;
}

export interface MigrationPlanResult {
  mode: MigrationMode;
  companyFilter: string | null;
  globalAudit: {
    totalUsers: number;
    totalPrivateDocs: number;
    ownershipIssues: OwnershipIssue[];
    blockingGlobalIssues: number;
  };
  scopedStats: {
    scannedUsers: number;
    usersWithLegacySensitive: number;
    alreadyComplete: number;
    missingPrivateDocs: string[];
    unmigratedOrDriftedFields: Array<{ uid: string; field: string; reason: string }>;
  };
  operations: PlannedOperation[];
  blocked: boolean;
  blockReason: string | null;
}

function normCid(val: unknown): string {
  return typeof val === 'string' ? val.trim().toUpperCase() : '';
}

function toTimestampMs(val: unknown): number | null {
  if (!val) return null;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'object') {
    const v: any = val;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
  }
  return null;
}

/**
 * Pure planner for global audit + backfill/verify/cleanup/rollback.
 * Safe to unit-test without network or Firestore Admin credentials.
 */
export function planEmployeePrivateMigration(params: {
  allUsers: MigrationDocEntry[];
  allPrivateDocs: MigrationDocEntry[];
  mode: MigrationMode;
  companyFilter?: string | null;
}): MigrationPlanResult {
  const { allUsers, allPrivateDocs, mode } = params;
  const companyFilter = params.companyFilter ? normCid(params.companyFilter) : null;

  const userById = new Map<string, Record<string, any>>();
  for (const u of allUsers) userById.set(u.id, u.data || {});

  const privateById = new Map<string, Record<string, any>>();
  for (const p of allPrivateDocs) privateById.set(p.id, p.data || {});

  // 1) ALWAYS run a global ownership & companyId audit across ALL docs
  const ownershipIssues: OwnershipIssue[] = [];
  const mismatchedUids = new Set<string>();

  for (const u of allUsers) {
    const rawCid = u.data?.companyId;
    const cid = normCid(rawCid);
    if (!cid) {
      ownershipIssues.push({
        uid: u.id,
        kind: 'user_missing_company_id',
        detail: 'users doc is missing companyId',
      });
      mismatchedUids.add(u.id);
    } else if (rawCid !== cid) {
      ownershipIssues.push({
        uid: u.id,
        kind: 'user_non_canonical_company_id',
        detail: `users.companyId "${String(rawCid)}" should be "${cid}"`,
      });
      mismatchedUids.add(u.id);
    }
  }

  for (const p of allPrivateDocs) {
    const rawCid = p.data?.companyId;
    const cid = normCid(rawCid);
    if (!cid) {
      ownershipIssues.push({
        uid: p.id,
        kind: 'private_missing_company_id',
        detail: 'employee_private doc is missing companyId',
      });
      mismatchedUids.add(p.id);
    } else if (rawCid !== cid) {
      ownershipIssues.push({
        uid: p.id,
        kind: 'private_non_canonical_company_id',
        detail: `employee_private.companyId "${String(rawCid)}" should be "${cid}"`,
      });
      mismatchedUids.add(p.id);
    }
    if (p.data?.userId !== undefined && p.data.userId !== p.id) {
      ownershipIssues.push({
        uid: p.id,
        kind: 'private_user_id_mismatch',
        detail: `employee_private.userId "${String(p.data.userId)}" !== doc ID "${p.id}"`,
      });
      mismatchedUids.add(p.id);
    }
    const uData = userById.get(p.id);
    if (!uData) {
      ownershipIssues.push({
        uid: p.id,
        kind: 'orphan_employee_private',
        detail: `employee_private/${p.id} has no matching users/${p.id} document`,
      });
      mismatchedUids.add(p.id);
    } else {
      const uCid = normCid(uData.companyId);
      if (uCid && cid && uCid !== cid) {
        ownershipIssues.push({
          uid: p.id,
          kind: 'company_id_mismatch',
          detail: `users.companyId "${uCid}" !== employee_private.companyId "${cid}"`,
        });
        mismatchedUids.add(p.id);
      }
    }
  }

  const blockingGlobalIssues = ownershipIssues.length;

  // 2) Filter users for the requested migration/verify/cleanup/rollback action
  const scopedUsers = companyFilter
    ? allUsers.filter((u) => normCid(u.data?.companyId) === companyFilter)
    : allUsers;

  const operations: PlannedOperation[] = [];
  const missingPrivateDocs: string[] = [];
  const unmigratedOrDriftedFields: Array<{ uid: string; field: string; reason: string }> = [];
  let usersWithLegacySensitive = 0;
  let alreadyComplete = 0;

  for (const u of scopedUsers) {
    const uid = u.id;
    const uData = u.data || {};
    const cid = normCid(uData.companyId);
    const privData = privateById.get(uid) || null;

    const legacyFields: Record<string, any> = {};
    for (const field of SENSITIVE_USER_FIELDS) {
      if (field in uData && uData[field] !== undefined) {
        legacyFields[field] = uData[field];
      }
    }
    const legacyKeys = Object.keys(legacyFields);
    if (legacyKeys.length > 0) {
      usersWithLegacySensitive++;
    }

    if (mismatchedUids.has(uid)) {
      continue;
    }
    if (!cid) {
      continue;
    }

    if (mode === 'backfill') {
      if (legacyKeys.length === 0) continue;
      // Never overwrite existing fields in employee_private (preserves newer self-service/admin edits)
      const userUpdatedMs = toTimestampMs(uData.updatedAt);
      const privUpdatedMs = toTimestampMs(privData?.updatedAt);
      const patch: Record<string, any> = {};
      for (const key of legacyKeys) {
        const privHasKey = privData !== null && key in privData && privData[key] !== undefined;
        if (!privHasKey) {
          patch[key] = legacyFields[key];
        } else if (privUpdatedMs !== null && userUpdatedMs !== null && privUpdatedMs >= userUpdatedMs) {
          // Newer or equal private record explicitly wins
          continue;
        }
      }
      const patchKeys = Object.keys(patch);
      if (patchKeys.length === 0) {
        alreadyComplete++;
        continue;
      }
      operations.push({
        uid,
        companyId: cid,
        action: 'backfill',
        fields: patchKeys,
        patch: {
          userId: uid,
          companyId: cid,
          ...patch,
        },
      });
    } else if (mode === 'verify') {
      if (legacyKeys.length === 0) {
        if (!privData) {
          missingPrivateDocs.push(uid);
        } else {
          alreadyComplete++;
        }
        continue;
      }
      if (!privData) {
        missingPrivateDocs.push(uid);
        for (const key of legacyKeys) {
          unmigratedOrDriftedFields.push({ uid, field: key, reason: 'missing_employee_private_doc' });
        }
        continue;
      }
      let userOk = true;
      for (const key of legacyKeys) {
        if (!(key in privData) || privData[key] === undefined) {
          unmigratedOrDriftedFields.push({ uid, field: key, reason: 'missing_in_employee_private' });
          userOk = false;
        } else if (!privateValuesEqual(uData[key], privData[key])) {
          unmigratedOrDriftedFields.push({ uid, field: key, reason: 'value_differs_from_employee_private' });
          userOk = false;
        }
      }
      if (userOk) alreadyComplete++;
    } else if (mode === 'cleanup') {
      if (legacyKeys.length === 0) continue;
      if (!privData) {
        missingPrivateDocs.push(uid);
        for (const key of legacyKeys) {
          unmigratedOrDriftedFields.push({ uid, field: key, reason: 'missing_employee_private_doc' });
        }
        continue;
      }
      const fieldsToDelete: string[] = [];
      let hasUserDrift = false;
      for (const key of legacyKeys) {
        if (!(key in privData) || privData[key] === undefined) {
          unmigratedOrDriftedFields.push({ uid, field: key, reason: 'missing_in_employee_private' });
          hasUserDrift = true;
        } else if (!privateValuesEqual(uData[key], privData[key])) {
          unmigratedOrDriftedFields.push({ uid, field: key, reason: 'value_differs_from_employee_private' });
          hasUserDrift = true;
        } else {
          fieldsToDelete.push(key);
        }
      }
      if (!hasUserDrift && fieldsToDelete.length > 0) {
        const patch: Record<string, any> = {};
        for (const f of fieldsToDelete) patch[f] = true;
        operations.push({
          uid,
          companyId: cid,
          action: 'cleanup',
          fields: fieldsToDelete,
          patch,
        });
      }
    } else if (mode === 'rollback') {
      if (!privData) continue;
      const restorePatch: Record<string, any> = {};
      for (const field of SENSITIVE_USER_FIELDS) {
        if (field in privData && privData[field] !== undefined) {
          restorePatch[field] = privData[field];
        }
      }
      const restoreKeys = Object.keys(restorePatch);
      if (restoreKeys.length === 0) continue;
      operations.push({
        uid,
        companyId: cid,
        action: 'rollback',
        fields: restoreKeys,
        patch: restorePatch,
      });
    }
  }

  let blocked = false;
  let blockReason: string | null = null;

  if (mode === 'cleanup') {
    if (blockingGlobalIssues > 0) {
      blocked = true;
      blockReason = `Cleanup blocked: ${blockingGlobalIssues} global ownership/companyId issue(s) must be resolved first.`;
    } else if (missingPrivateDocs.length > 0) {
      blocked = true;
      blockReason = `Cleanup blocked: ${missingPrivateDocs.length} user(s) with legacy sensitive fields lack employee_private records.`;
    } else if (unmigratedOrDriftedFields.length > 0) {
      blocked = true;
      blockReason = `Cleanup blocked: ${unmigratedOrDriftedFields.length} un-backfilled or drifted sensitive field(s) require review.`;
    }
  } else if (mode === 'backfill' && blockingGlobalIssues > 0) {
    blocked = true;
    blockReason = `Backfill blocked: ${blockingGlobalIssues} global ownership/companyId issue(s) detected. Resolve ownership inconsistencies before applying.`;
  } else if (mode === 'rollback' && blockingGlobalIssues > 0) {
    blocked = true;
    blockReason = `Rollback blocked: ${blockingGlobalIssues} global ownership/companyId issue(s) detected. Resolve ownership inconsistencies before restoring.`;
  } else if (mode === 'verify' && (blockingGlobalIssues > 0 || missingPrivateDocs.length > 0 || unmigratedOrDriftedFields.length > 0)) {
    blocked = true;
    blockReason = `Verification found unresolved issues (global=${blockingGlobalIssues}, missingPrivate=${missingPrivateDocs.length}, fieldIssues=${unmigratedOrDriftedFields.length}).`;
  }

  return {
    mode,
    companyFilter,
    globalAudit: {
      totalUsers: allUsers.length,
      totalPrivateDocs: allPrivateDocs.length,
      ownershipIssues,
      blockingGlobalIssues,
    },
    scopedStats: {
      scannedUsers: scopedUsers.length,
      usersWithLegacySensitive,
      alreadyComplete,
      missingPrivateDocs,
      unmigratedOrDriftedFields,
    },
    operations: blocked && mode === 'cleanup' ? [] : operations,
    blocked,
    blockReason,
  };
}

interface CliOptions {
  mode: MigrationMode;
  apply: boolean;
  company: string | null;
  backupOut: string | null;
}

function parseArgs(argv: string[]): CliOptions {
  let mode: MigrationMode = 'backfill';
  let apply = false;
  let company: string | null = null;
  let backupOut: string | null = null;

  for (const arg of argv) {
    if (arg === '--apply') {
      apply = true;
    } else if (arg === '--dry-run') {
      apply = false;
    } else if (arg.startsWith('--mode=')) {
      const value = arg.slice('--mode='.length).trim();
      if (value !== 'backfill' && value !== 'verify' && value !== 'cleanup' && value !== 'rollback') {
        throw new Error(`Invalid --mode value "${value}". Use backfill, verify, cleanup, or rollback.`);
      }
      mode = value;
    } else if (arg.startsWith('--company=')) {
      const value = arg.slice('--company='.length).trim().toUpperCase();
      company = value || null;
    } else if (arg.startsWith('--backup-out=')) {
      backupOut = arg.slice('--backup-out='.length).trim() || null;
    } else {
      throw new Error(`Unknown flag "${arg}".`);
    }
  }

  return { mode, apply, company, backupOut };
}

function initAdminFirestore(): Firestore {
  const defaultProjectId = process.env.PROJECT_ID || 'attendance-pro-a9257';
  const rawKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;

  if (rawKey && rawKey.trim()) {
    let cleaned = rawKey.trim();
    if (
      (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'"))
    ) {
      cleaned = cleaned.slice(1, -1);
    }
    const parsedKey = JSON.parse(cleaned);
    const normalizedKey = {
      ...parsedKey,
      private_key: String(parsedKey.private_key).replace(/\\n/g, '\n'),
    };
    const resolvedProjectId =
      typeof parsedKey.project_id === 'string' && parsedKey.project_id.trim()
        ? parsedKey.project_id.trim()
        : defaultProjectId;
    if (!getApps().length) {
      initializeApp({
        credential: cert(normalizedKey),
        projectId: resolvedProjectId,
      });
    }
    return getFirestore();
  }

  if (
    process.env.FIRESTORE_EMULATOR_HOST?.trim() ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()
  ) {
    if (!getApps().length) {
      initializeApp({ projectId: defaultProjectId });
    }
    return getFirestore();
  }

  throw new Error(
    'No Admin credentials configured. Set FIREBASE_SERVICE_ACCOUNT_KEY, GOOGLE_APPLICATION_CREDENTIALS, or FIRESTORE_EMULATOR_HOST.'
  );
}

async function runCli() {
  const opts = parseArgs(process.argv.slice(2));
  const db = initAdminFirestore();

  console.log(
    `[Migration] mode=${opts.mode} dryRun=${!opts.apply} companyFilter=${opts.company || 'ALL'} (global audit ALWAYS enabled)`
  );

  // ALWAYS fetch globally so missing companyId & cross-company mismatches are caught even with --company
  const [usersSnap, privateSnap] = await Promise.all([
    db.collection('users').get(),
    db.collection('employee_private').get(),
  ]);

  const allUsers: MigrationDocEntry[] = usersSnap.docs.map((d) => ({
    id: d.id,
    data: d.data() || {},
  }));
  const allPrivateDocs: MigrationDocEntry[] = privateSnap.docs.map((d) => ({
    id: d.id,
    data: d.data() || {},
  }));

  if (opts.backupOut) {
    const privateById = new Map(allPrivateDocs.map((p) => [p.id, p.data]));
    const scopedBackup = opts.company
      ? allUsers.filter((u) => normCid(u.data?.companyId) === opts.company)
      : allUsers;
    fs.writeFileSync(
      opts.backupOut,
      JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          companyFilter: opts.company || 'ALL',
          records: scopedBackup.map((u) => ({
            uid: u.id,
            user: u.data,
            employeePrivate: privateById.get(u.id) || null,
          })),
        },
        null,
        2
      ),
      'utf8'
    );
    console.log(`[Backup] Wrote ${scopedBackup.length} snapshots to ${opts.backupOut}`);
  }

  const plan = planEmployeePrivateMigration({
    allUsers,
    allPrivateDocs,
    mode: opts.mode,
    companyFilter: opts.company,
  });

  console.log('\n=== Global Ownership Audit ===');
  console.log(`Total users (global):               ${plan.globalAudit.totalUsers}`);
  console.log(`Total employee_private (global):    ${plan.globalAudit.totalPrivateDocs}`);
  console.log(`Ownership / companyId issues:       ${plan.globalAudit.blockingGlobalIssues}`);
  if (plan.globalAudit.ownershipIssues.length > 0) {
    for (const issue of plan.globalAudit.ownershipIssues.slice(0, 30)) {
      console.log(`  [${issue.kind}] uid=${issue.uid} — ${issue.detail}`);
    }
  }

  console.log(`\n=== Scoped Summary (company=${plan.companyFilter || 'ALL'}, mode=${plan.mode}) ===`);
  console.log(`Users scanned in scope:             ${plan.scopedStats.scannedUsers}`);
  console.log(`Users with legacy sensitive fields: ${plan.scopedStats.usersWithLegacySensitive}`);
  console.log(`Already complete in scope:          ${plan.scopedStats.alreadyComplete}`);
  console.log(`Missing employee_private docs:      ${plan.scopedStats.missingPrivateDocs.length}`);
  console.log(`Unmigrated / drifted fields:        ${plan.scopedStats.unmigratedOrDriftedFields.length}`);
  console.log(`Planned operations:                 ${plan.operations.length}`);

  if (plan.blocked) {
    console.error(`\n[BLOCKED] ${plan.blockReason}`);
    if (opts.apply || opts.mode === 'verify') {
      process.exitCode = 1;
      console.error('[Status] NO WRITES PERFORMED.');
      return;
    }
  }

  for (const op of plan.operations) {
    console.log(`  [${op.action}] uid=${op.uid} companyId=${op.companyId} fields=${op.fields.join(',')}`);
  }

  if (!opts.apply || opts.mode === 'verify') {
    console.log('[Status] READ-ONLY / DRY-RUN ONLY (0 writes performed).');
    return;
  }

  let batch = db.batch();
  let count = 0;
  for (const op of plan.operations) {
    if (op.action === 'backfill') {
      batch.set(
        db.collection('employee_private').doc(op.uid),
        { ...op.patch, updatedAt: FieldValue.serverTimestamp() },
        { merge: true }
      );
    } else if (op.action === 'cleanup') {
      const delPatch: Record<string, any> = {};
      for (const f of op.fields) delPatch[f] = FieldValue.delete();
      batch.update(db.collection('users').doc(op.uid), delPatch);
    } else if (op.action === 'rollback') {
      batch.set(db.collection('users').doc(op.uid), op.patch, { merge: true });
    }
    count++;
    if (count >= 400) {
      await batch.commit();
      batch = db.batch();
      count = 0;
    }
  }
  if (count > 0) {
    await batch.commit();
  }
  console.log(`[Status] APPLIED ${plan.operations.length} operation(s).`);
}

const currentModuleUrl = typeof import.meta !== 'undefined' && import.meta.url ? import.meta.url : null;
const entryArg = process.argv[1] ? path.resolve(process.argv[1]) : '';
const isMain = Boolean(
  currentModuleUrl && entryArg && entryArg === path.resolve(fileURLToPath(currentModuleUrl))
);

if (isMain) {
  runCli().catch((err) => {
    console.error('[Migration Error]', err?.message || err);
    process.exit(1);
  });
}
