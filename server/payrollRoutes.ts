import express from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { isPlatformOwnerToken } from './saasRoutes.js';
import {
  calculatePayroll,
  getPayrollFinalizationReadiness,
} from '../utils/payrollEngine.js';
import {
  buildHistoricalPayrollPeriods,
  getFallbackPayrollPolicyForCompany,
  getPayrollPeriodByKey,
  resolveEffectivePolicyForPeriod,
} from '../utils/payrollPeriod.js';
import type {
  ApprovedLeaveEntry,
  AttendanceRecord,
  Holiday,
  PayrollAdjustmentInput,
  PayrollPeriodSnapshot,
  PayrollPolicy,
  PayrollPolicyVersion,
  ShiftSchedule,
  User,
} from '../types.js';

export interface PayrollRouterDeps {
  db: Firestore | null;
  verifyBearerUser: (
    req: express.Request,
    res: express.Response
  ) => Promise<DecodedIdToken | null>;
  platformOwnerUids?: Set<string>;
  platformOwnerEmail?: string;
}

const SAFE_COMPANY_ID_REGEX = /^[A-Z0-9_-]{1,64}$/;
const PERIOD_KEY_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

function normalizeCompanyId(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function isActiveUserDoc(data: Record<string, any> | undefined): boolean {
  if (!data) return false;
  if (data.disabled === true) return false;
  if (data.activationStatus === 'pending' || data.activationStatus === 'suspended') return false;
  return true;
}

function sanitizeForFirestore<T>(value: T): T {
  if (value === undefined) return null as any;
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString() as any;
  if (typeof (value as any).toDate === 'function') return value;
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : sanitizeForFirestore(item))) as any;
  }
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(value as Record<string, any>)) {
    if (v !== undefined) {
      out[k] = sanitizeForFirestore(v);
    }
  }
  return out as T;
}

async function authorizeCompanyAdmin(
  db: Firestore,
  decoded: DecodedIdToken,
  companyId: string,
  ownerOverrides?: { uids?: Set<string>; email?: string }
): Promise<{ authorized: boolean; actorName: string }> {
  const uid = decoded.uid;
  const fallbackName = String(decoded.name || decoded.email || 'Admin');

  if (isPlatformOwnerToken(decoded, ownerOverrides)) {
    return { authorized: true, actorName: fallbackName };
  }

  const userSnap = await db.collection('users').doc(uid).get();
  const userData = userSnap.exists ? (userSnap.data() as Record<string, any>) : undefined;
  const actorName = String(userData?.name || userData?.email || fallbackName);

  // Disabled or pending/suspended users can never authorize payroll period mutations
  if (userSnap.exists && !isActiveUserDoc(userData)) {
    return { authorized: false, actorName };
  }

  if (
    userSnap.exists &&
    isActiveUserDoc(userData) &&
    userData?.role === 'admin' &&
    normalizeCompanyId(userData?.companyId) === companyId
  ) {
    return { authorized: true, actorName };
  }

  const membershipSnap = await db
    .collection('company_memberships')
    .doc(`${companyId}_${uid}`)
    .get();
  if (membershipSnap.exists) {
    const m = membershipSnap.data() as Record<string, any>;
    if (
      m?.status === 'active' &&
      m?.userId === uid &&
      normalizeCompanyId(m?.companyId) === companyId &&
      m?.role === 'admin'
    ) {
      return { authorized: true, actorName };
    }
  }

  const companySnap = await db.collection('companies').doc(companyId).get();
  if (companySnap.exists) {
    const c = companySnap.data() as Record<string, any>;
    if (c?.ownerId === uid) {
      return { authorized: true, actorName };
    }
  }

  return { authorized: false, actorName };
}

async function loadAuthoritativePayrollInputs(
  db: Firestore,
  companyId: string,
  periodKey: string
): Promise<{
  policy: PayrollPolicy;
  period: ReturnType<typeof getPayrollPeriodByKey>;
  users: User[];
  attendanceRecords: AttendanceRecord[];
  shifts: ShiftSchedule[];
  holidays: Holiday[];
  approvedLeaves: ApprovedLeaveEntry[];
  adjustmentsByUserId: Record<string, PayrollAdjustmentInput>;
}> {
  const [
    policySnap,
    versionsSnap,
    usersSnap,
    privateSnap,
    attendanceSnap,
    shiftsSnap,
    holidaysSnap,
    requestsSnap,
    adjustmentsSnap,
  ] = await Promise.all([
    db.collection('payroll_policies').doc(companyId).get(),
    db.collection('payroll_policy_versions').where('companyId', '==', companyId).get(),
    db.collection('users').where('companyId', '==', companyId).get(),
    db.collection('employee_private').where('companyId', '==', companyId).get(),
    db.collection('attendance').where('companyId', '==', companyId).get(),
    db.collection('shifts').where('companyId', '==', companyId).get(),
    db.collection('holidays').where('companyId', '==', companyId).get(),
    db
      .collection('employee_requests')
      .where('companyId', '==', companyId)
      .where('requestType', '==', 'leave')
      .where('status', '==', 'approved')
      .get(),
    db.collection('payroll_adjustments').where('companyId', '==', companyId).get(),
  ]);

  const baseFallback = getFallbackPayrollPolicyForCompany(companyId);
  const currentPolicy: PayrollPolicy = policySnap.exists
    ? {
        ...baseFallback,
        ...(policySnap.data() as Partial<PayrollPolicy>),
        companyId,
        isLegacyDefault: false,
      }
    : baseFallback;

  const policyVersions: PayrollPolicyVersion[] = versionsSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as any) } as PayrollPolicyVersion))
    .sort((a, b) => (b.version || 0) - (a.version || 0));

  const historicalPeriods = buildHistoricalPayrollPeriods(policyVersions, currentPolicy, 36);
  const matchedHistorical = historicalPeriods.find((p) => p.periodKey === periodKey);
  const period = matchedHistorical || getPayrollPeriodByKey(periodKey, currentPolicy);

  const effectivePolicy: PayrollPolicy = policySnap.exists
    ? resolveEffectivePolicyForPeriod(policyVersions, currentPolicy, period.endDate)
    : currentPolicy;

  const privateById = new Map<string, Record<string, any>>();
  for (const d of privateSnap.docs) {
    privateById.set(d.id, d.data() as Record<string, any>);
  }

  const users: User[] = usersSnap.docs.map((d) => {
    const pub = d.data() as Record<string, any>;
    const priv = privateById.get(d.id) || {};
    return {
      ...pub,
      ...priv,
      id: d.id,
      companyId,
    } as User;
  });

  const attendanceRecords: AttendanceRecord[] = attendanceSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as any),
  }));

  const shifts: ShiftSchedule[] = shiftsSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as any),
  }));

  const holidays: Holiday[] = holidaysSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as any),
  }));

  const approvedLeaves: ApprovedLeaveEntry[] = requestsSnap.docs
    .map((d) => {
      const data = d.data() as Record<string, any>;
      if (!data.requesterId || !data.startDate || !data.endDate) return null;
      const leaveCat = String(data.leaveCategory || '').toLowerCase();
      const isUnpaid = leaveCat.includes('unpaid') || leaveCat.includes('بدون راتب');
      return {
        id: d.id,
        userId: String(data.requesterId),
        startDate: String(data.startDate).slice(0, 10),
        endDate: String(data.endDate).slice(0, 10),
        isPaid: !isUnpaid,
        leaveType: String(data.leaveCategory || 'leave'),
      } as ApprovedLeaveEntry;
    })
    .filter((entry): entry is ApprovedLeaveEntry => Boolean(entry));

  // Match canonical periodKey docs over legacy (year + month) docs for this period
  const adjustmentsByUserId: Record<string, PayrollAdjustmentInput> = {};
  const canonicalUsers = new Set<string>();
  for (const d of adjustmentsSnap.docs) {
    const data = d.data() as Record<string, any>;
    const userId = typeof data.userId === 'string' ? data.userId : '';
    if (!userId) continue;
    const isCanonical = data.periodKey === period.periodKey;
    const isLegacyMatch =
      !data.periodKey && Number(data.year) === period.year && String(data.month || '') === period.monthName;
    if (!isCanonical && !isLegacyMatch) continue;
    if (canonicalUsers.has(userId) && !isCanonical) continue;
    if (isCanonical) canonicalUsers.add(userId);
    adjustmentsByUserId[userId] = {
      otherDeductions: Number(data.otherDeductions || 0),
      reimbursements: Number(data.reimbursements || 0),
      additionalEarnings: Number(data.additionalEarnings || 0),
      absentDays: Number(data.absentDays || 0),
      approvedOvertimeHours:
        data.approvedOvertimeHours === undefined || data.approvedOvertimeHours === null
          ? null
          : Number(data.approvedOvertimeHours),
      overtimeAdjustmentHours:
        data.overtimeAdjustmentHours === undefined || data.overtimeAdjustmentHours === null
          ? null
          : Number(data.overtimeAdjustmentHours),
      overtimeAdjustmentReason:
        typeof data.overtimeAdjustmentReason === 'string' ? data.overtimeAdjustmentReason : '',
      unpaidLeaveDays: Number(data.unpaidLeaveDays || 0),
      notes: typeof data.notes === 'string' ? data.notes : '',
    };
  }

  return {
    policy: effectivePolicy,
    period,
    users,
    attendanceRecords,
    shifts,
    holidays,
    approvedLeaves,
    adjustmentsByUserId,
  };
}

export function createPayrollRouter(deps: PayrollRouterDeps): express.Router {
  const router = express.Router();
  const ownerOverrides = {
    uids: deps.platformOwnerUids,
    email: deps.platformOwnerEmail,
  };

  router.post('/periods/finalize', async (req, res) => {
    try {
      const decoded = await deps.verifyBearerUser(req, res);
      if (!decoded) return;
      if (!deps.db) {
        return res.status(503).json({
          error: 'Payroll finalization service is not configured to access the database.',
        });
      }

      const companyId = normalizeCompanyId(req.body?.companyId);
      const periodKey = typeof req.body?.periodKey === 'string' ? req.body.periodKey.trim() : '';

      if (!SAFE_COMPANY_ID_REGEX.test(companyId)) {
        return res.status(400).json({ error: 'Invalid or missing companyId.' });
      }
      if (!PERIOD_KEY_REGEX.test(periodKey)) {
        return res.status(400).json({ error: 'Invalid or missing periodKey (expected YYYY-MM).' });
      }

      const authz = await authorizeCompanyAdmin(deps.db, decoded, companyId, ownerOverrides);
      if (!authz.authorized) {
        return res.status(403).json({ error: 'Forbidden: Company admin access required to finalize payroll.' });
      }

      // Recompute payroll authoritatively on the server — NEVER trust client totals or employees
      const inputs = await loadAuthoritativePayrollInputs(deps.db, companyId, periodKey);
      if (!inputs.policy.isConfigured) {
        return res.status(400).json({
          error: 'Please configure and save the company payroll policy before finalizing a period.',
        });
      }

      const calculated = calculatePayroll({
        companyId,
        period: inputs.period,
        policy: inputs.policy,
        users: inputs.users,
        attendanceRecords: inputs.attendanceRecords,
        shifts: inputs.shifts,
        holidays: inputs.holidays,
        approvedLeaves: inputs.approvedLeaves,
        adjustmentsByUserId: inputs.adjustmentsByUserId,
      });

      const readiness = getPayrollFinalizationReadiness(calculated);
      if (!readiness.ready) {
        return res.status(400).json({
          error: readiness.summaryMessage || 'Payroll period has unresolved blocking issues and cannot be finalized.',
          code: 'PAYROLL_NOT_READY_FOR_FINALIZATION',
          blockingIssues: readiness.blockingIssues,
          informationalWarnings: readiness.informationalWarnings,
        });
      }

      const docId = `${companyId}_${periodKey}`;
      const nowIso = new Date().toISOString();
      const snapshot: PayrollPeriodSnapshot = {
        id: docId,
        companyId,
        periodKey,
        period: calculated.period,
        status: 'finalized',
        policyVersion: calculated.policySnapshot.version,
        policySnapshot: calculated.policySnapshot,
        totals: calculated.totals,
        employees: calculated.employees,
        warnings: calculated.warnings,
        finalizedAt: nowIso,
        finalizedByUid: decoded.uid,
        finalizedByName: authz.actorName,
        sourceDataIncomplete: false,
        updatedAt: nowIso,
      };

      const periodRef = deps.db.collection('payroll_periods').doc(docId);
      const auditRef = deps.db.collection('payroll_audit_logs').doc();

      await deps.db.runTransaction(async (tx) => {
        const existingSnap = await tx.get(periodRef);
        if (existingSnap.exists && (existingSnap.data() as any)?.status === 'finalized') {
          const conflict: any = new Error(
            `Payroll period ${periodKey} is already finalized. Reopen it before finalizing again.`
          );
          conflict.status = 409;
          throw conflict;
        }
        await tx.set(periodRef, sanitizeForFirestore(snapshot));
        await tx.set(
          auditRef,
          sanitizeForFirestore({
            companyId,
            action: 'period_finalized',
            periodKey,
            actorUid: decoded.uid,
            actorName: authz.actorName,
            summary: `Finalized payroll period ${periodKey} (${snapshot.period.startDate} to ${snapshot.period.endDate})`,
            details: {
              policyVersion: snapshot.policyVersion,
              employeeCount: snapshot.totals.employeeCount,
              totalNetPayable: snapshot.totals.totalNetPayable,
              totalPayableOvertimeHours: snapshot.totals.totalPayableOvertimeHours ?? snapshot.totals.totalApprovedOvertimeHours,
              currency: snapshot.policySnapshot.currency,
              authoritativeServerComputation: true,
            },
            createdAt: nowIso,
          })
        );
      });

      return res.json({ ok: true, snapshot });
    } catch (err: any) {
      const status = Number(err?.status) || 500;
      if (status >= 500) {
        console.error('[Payroll Finalize Error]', err?.message || err);
      }
      return res.status(status).json({ error: err?.message || 'Failed to finalize payroll period.' });
    }
  });

  router.post('/periods/reopen', async (req, res) => {
    try {
      const decoded = await deps.verifyBearerUser(req, res);
      if (!decoded) return;
      if (!deps.db) {
        return res.status(503).json({
          error: 'Payroll reopen service is not configured to access the database.',
        });
      }

      const companyId = normalizeCompanyId(req.body?.companyId);
      const periodKey = typeof req.body?.periodKey === 'string' ? req.body.periodKey.trim() : '';
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';

      if (!SAFE_COMPANY_ID_REGEX.test(companyId)) {
        return res.status(400).json({ error: 'Invalid or missing companyId.' });
      }
      if (!PERIOD_KEY_REGEX.test(periodKey)) {
        return res.status(400).json({ error: 'Invalid or missing periodKey (expected YYYY-MM).' });
      }
      if (reason.length < 3) {
        return res.status(400).json({
          error: 'A written reason (at least 3 characters) is required to reopen a finalized payroll period.',
        });
      }

      const authz = await authorizeCompanyAdmin(deps.db, decoded, companyId, ownerOverrides);
      if (!authz.authorized) {
        return res.status(403).json({ error: 'Forbidden: Company admin access required to reopen payroll.' });
      }

      const docId = `${companyId}_${periodKey}`;
      const nowIso = new Date().toISOString();
      const periodRef = deps.db.collection('payroll_periods').doc(docId);
      const auditRef = deps.db.collection('payroll_audit_logs').doc();

      await deps.db.runTransaction(async (tx) => {
        const existingSnap = await tx.get(periodRef);
        if (!existingSnap.exists) {
          const notFound: any = new Error(`Payroll period snapshot ${periodKey} was not found.`);
          notFound.status = 404;
          throw notFound;
        }
        if ((existingSnap.data() as any)?.status !== 'finalized') {
          const conflict: any = new Error(`Payroll period ${periodKey} is not currently finalized.`);
          conflict.status = 409;
          throw conflict;
        }
        await tx.update(
          periodRef,
          sanitizeForFirestore({
            status: 'reopened',
            reopenedAt: nowIso,
            reopenedByUid: decoded.uid,
            reopenedByName: authz.actorName,
            reopenReason: reason,
            updatedAt: nowIso,
          })
        );
        await tx.set(
          auditRef,
          sanitizeForFirestore({
            companyId,
            action: 'period_reopened',
            periodKey,
            actorUid: decoded.uid,
            actorName: authz.actorName,
            summary: `Reopened payroll period ${periodKey}`,
            details: { reason },
            createdAt: nowIso,
          })
        );
      });

      return res.json({ ok: true, status: 'reopened', reopenedAt: nowIso, reopenReason: reason });
    } catch (err: any) {
      const status = Number(err?.status) || 500;
      if (status >= 500) {
        console.error('[Payroll Reopen Error]', err?.message || err);
      }
      return res.status(status).json({ error: err?.message || 'Failed to reopen payroll period.' });
    }
  });

  return router;
}
