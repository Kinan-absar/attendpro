/**
 * TeamFlow SaaS Company Workspace Verification & Repair Script
 *
 * Defaults to READ-ONLY --dry-run mode. Never modifies Firestore unless --apply is passed.
 * Reuses SaasService.repairCompanyWorkspace() so CLI repair matches server provisioning logic.
 *
 * Usage (via tsx):
 *   1) Dry-run verification for a single company (accepts TFCO-DH06UW or TFCODH06UW):
 *      npx tsx scripts/repair-saas-company.ts --company=TFCO-DH06UW
 *
 *   2) Apply idempotent missing-record fixes ONLY (never deletes data or alters subscriptions/employees):
 *      npx tsx scripts/repair-saas-company.ts --company=TFCO-DH06UW --apply
 *
 *   3) Verify all non-internal commercial companies in read-only mode:
 *      npx tsx scripts/repair-saas-company.ts --all
 *
 * Auth: reads FIREBASE_SERVICE_ACCOUNT_KEY (server-only JSON string), GOOGLE_APPLICATION_CREDENTIALS,
 *       or FIRESTORE_EMULATOR_HOST. Never hardcode secrets.
 */

import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { PayPalRestClient, loadPayPalConfig } from '../server/paypalClient.js';
import { SaasService } from '../server/saasService.js';
import { INTERNAL_ABSAR_COMPANY_ID } from '../utils/saasPlans.js';

function parseArgs(argv: string[]) {
  const args = new Map<string, string | boolean>();
  for (const token of argv) {
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq === -1) {
      args.set(token.slice(2), true);
    } else {
      args.set(token.slice(2, eq), token.slice(eq + 1));
    }
  }
  return args;
}

function initAdminApp() {
  if (getApps().length > 0) return getApps()[0];
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (rawJson) {
    const parsed = JSON.parse(rawJson);
    return initializeApp({ credential: cert(parsed), projectId: parsed.project_id });
  }
  return initializeApp();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const companyArg = typeof args.get('company') === 'string' ? String(args.get('company')).trim() : '';
  const runAll = args.get('all') === true;
  const apply = args.get('apply') === true;

  if (!companyArg && !runAll) {
    console.error('Usage: npx tsx scripts/repair-saas-company.ts --company=TFCO-DH06UW [--apply]');
    console.error('   or: npx tsx scripts/repair-saas-company.ts --all [--apply]');
    process.exit(1);
  }

  const app = initAdminApp();
  const db = getFirestore(app);
  const auth = getAuth(app);
  const service = new SaasService({
    db,
    auth: {
      getUserByEmail: (email) => auth.getUserByEmail(email),
      createUser: (props) => auth.createUser(props),
      deleteUser: (uid) => auth.deleteUser(uid),
      generatePasswordResetLink: (email, settings) => auth.generatePasswordResetLink(email, settings),
    },
    paypal: new PayPalRestClient(loadPayPalConfig()),
    sendEmails: async () => ({ provider: 'none', sent: 0, failed: 0 }),
  });

  const targetIds: string[] = [];
  if (companyArg) {
    targetIds.push(companyArg);
  } else {
    const snap = await db.collection('companies').get();
    for (const d of snap.docs) {
      if (d.id === INTERNAL_ABSAR_COMPANY_ID) continue;
      if (d.data()?.isInternal === true) continue;
      targetIds.push(d.id);
    }
  }

  console.log(`\nTeamFlow SaaS Company Repair (${apply ? 'APPLY MODE' : 'DRY-RUN READ-ONLY'})`);
  console.log(`Targets: ${targetIds.length}\n`);

  for (const cid of targetIds) {
    try {
      const report = await service.repairCompanyWorkspace({
        companyId: cid,
        apply,
      });
      console.log(JSON.stringify(report, null, 2));
    } catch (err: any) {
      console.error(`Failed checking ${cid}:`, err?.message || err);
      process.exitCode = 1;
    }
  }
}

void main();
