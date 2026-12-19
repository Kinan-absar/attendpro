import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import {
  buildTransactionalUserSavePlan,
  mergePrivateIntoUser,
} from '../utils/employeePrivateSync.js';
import { planEmployeePrivateMigration } from '../scripts/migrate-employee-private.js';
import { createApp, resolveTrustedOrigin } from '../server.js';

describe('Transactional saveUser planner (employee_private consistency)', () => {
  it('preserves existing private and un-migrated legacy fields during a partial employee save', () => {
    const plan = buildTransactionalUserSavePlan({
      userId: 'emp1',
      targetCompanyId: 'ABSAR',
      incomingUser: {
        id: 'emp1',
        name: 'Updated Name',
        department: 'Engineering',
        companyId: 'ABSAR',
      },
      existingUserData: {
        companyId: 'ABSAR',
        grossSalary: 8000,
        iqamaNumber: '2345678901',
        ibanNumber: 'SA1111111111111111111111',
      },
      existingPrivateData: {
        userId: 'emp1',
        companyId: 'ABSAR',
        basicSalary: 5000,
        housingAllowance: 2000,
        bankCode: 'RJHI',
      },
    });

    // Legacy fields copied safely into private payload before deletion
    assert.equal(plan.nextPrivateFields.grossSalary, 8000);
    assert.equal(plan.nextPrivateFields.iqamaNumber, '2345678901');
    assert.equal(plan.nextPrivateFields.ibanNumber, 'SA1111111111111111111111');
    // Existing private fields untouched
    assert.equal(plan.nextPrivateFields.basicSalary, 5000);
    assert.equal(plan.nextPrivateFields.housingAllowance, 2000);
    assert.equal(plan.nextPrivateFields.bankCode, 'RJHI');
    // All three verified legacy fields scheduled for atomic deletion from users/{id}
    assert.deepEqual(
      plan.legacyFieldsToDelete.sort(),
      ['grossSalary', 'ibanNumber', 'iqamaNumber']
    );
    assert.deepEqual(plan.legacyFieldsPreserved, []);
  });

  it('preserves intentional salary and banking updates including setting salary to 0', () => {
    const plan = buildTransactionalUserSavePlan({
      userId: 'emp1',
      targetCompanyId: 'ABSAR',
      incomingUser: {
        id: 'emp1',
        companyId: 'ABSAR',
        grossSalary: 0,
        ibanNumber: 'SA9999999999999999999999',
      },
      existingUserData: {
        companyId: 'ABSAR',
        grossSalary: 8000,
        ibanNumber: 'SA1111111111111111111111',
        mobileNumber: '0500000000',
      },
      existingPrivateData: {
        userId: 'emp1',
        companyId: 'ABSAR',
        grossSalary: 8000,
        ibanNumber: 'SA1111111111111111111111',
        basicSalary: 5000,
      },
    });

    assert.equal(plan.nextPrivateFields.grossSalary, 0);
    assert.equal(plan.nextPrivateFields.ibanNumber, 'SA9999999999999999999999');
    assert.equal(plan.nextPrivateFields.basicSalary, 5000);
    assert.equal(plan.nextPrivateFields.mobileNumber, '0500000000');
    assert.ok(plan.legacyFieldsToDelete.includes('grossSalary'));
    assert.ok(plan.legacyFieldsToDelete.includes('ibanNumber'));
    assert.ok(plan.legacyFieldsToDelete.includes('mobileNumber'));
  });

  it('keeps legacy field intact when private value differs and was not explicitly replaced', () => {
    const plan = buildTransactionalUserSavePlan({
      userId: 'emp1',
      targetCompanyId: 'ABSAR',
      incomingUser: {
        id: 'emp1',
        companyId: 'ABSAR',
        name: 'Edited Name Only',
      },
      existingUserData: {
        companyId: 'ABSAR',
        grossSalary: 7500,
        ibanNumber: 'SA1111111111111111111111',
      },
      existingPrivateData: {
        userId: 'emp1',
        companyId: 'ABSAR',
        grossSalary: 8200,
        ibanNumber: 'SA1111111111111111111111',
      },
    });

    // Newer private value kept
    assert.equal(plan.nextPrivateFields.grossSalary, 8200);
    // Drifted legacy field NOT deleted silently
    assert.deepEqual(plan.legacyFieldsToDelete, ['ibanNumber']);
    assert.deepEqual(plan.legacyFieldsPreserved, ['grossSalary']);
  });

  it('rejects cross-company ownership mismatches in saveUser planner', () => {
    assert.throws(() => {
      buildTransactionalUserSavePlan({
        userId: 'empB1',
        targetCompanyId: 'ABSAR',
        incomingUser: { id: 'empB1', companyId: 'ABSAR', grossSalary: 1000 },
        existingUserData: { companyId: 'COMPB', grossSalary: 9000 },
        existingPrivateData: { userId: 'empB1', companyId: 'COMPB', grossSalary: 9000 },
      });
    }, /OWNERSHIP_MISMATCH/);

    assert.throws(() => {
      buildTransactionalUserSavePlan({
        userId: 'empA1',
        targetCompanyId: 'ABSAR',
        incomingUser: { id: 'empA1', companyId: 'ABSAR', grossSalary: 5000 },
        existingUserData: { companyId: 'ABSAR' },
        existingPrivateData: { userId: 'empA1', companyId: 'COMPB', grossSalary: 5000 },
      });
    }, /OWNERSHIP_MISMATCH/);

    assert.throws(() => {
      buildTransactionalUserSavePlan({
        userId: 'empA1',
        targetCompanyId: 'ABSAR',
        incomingUser: { id: 'empA1', companyId: 'ABSAR', grossSalary: 5000 },
        existingUserData: { companyId: 'ABSAR' },
        existingPrivateData: { userId: 'differentUid', companyId: 'ABSAR', grossSalary: 5000 },
      });
    }, /OWNERSHIP_MISMATCH/);
  });

  it('merges private fields over legacy user data cleanly for reads', () => {
    const merged = mergePrivateIntoUser(
      'emp1',
      { name: 'Ali', companyId: 'ABSAR', grossSalary: 5000, mobileNumber: '0501111111' },
      { grossSalary: 6200, ibanNumber: 'SA2222222222222222222222' }
    );
    assert.equal(merged.grossSalary, 6200);
    assert.equal(merged.mobileNumber, '0501111111');
    assert.equal(merged.ibanNumber, 'SA2222222222222222222222');
  });
});

describe('Migration script planner (audit, backfill resume, cleanup safety, rollback)', () => {
  it('runs a global audit for missing companyId even when filtered to ABSAR', () => {
    const plan = planEmployeePrivateMigration({
      allUsers: [
        { id: 'uAbsar', data: { companyId: 'ABSAR', grossSalary: 5000 } },
        { id: 'uOrphanCompany', data: { grossSalary: 3000 } },
      ],
      allPrivateDocs: [],
      mode: 'backfill',
      companyFilter: 'ABSAR',
    });

    assert.equal(plan.blocked, true);
    assert.equal(plan.globalAudit.blockingGlobalIssues, 1);
    assert.equal(plan.globalAudit.ownershipIssues[0].uid, 'uOrphanCompany');
    assert.equal(plan.globalAudit.ownershipIssues[0].kind, 'user_missing_company_id');
  });

  it('detects mismatched companyId, userId mismatch, and orphan employee_private docs', () => {
    const plan = planEmployeePrivateMigration({
      allUsers: [
        { id: 'u1', data: { companyId: 'ABSAR', grossSalary: 4000 } },
        { id: 'u2', data: { companyId: 'ABSAR', grossSalary: 5000 } },
      ],
      allPrivateDocs: [
        { id: 'u1', data: { userId: 'u1', companyId: 'COMPB', grossSalary: 4000 } },
        { id: 'u2', data: { userId: 'wrongUid', companyId: 'ABSAR', grossSalary: 5000 } },
        { id: 'ghost', data: { userId: 'ghost', companyId: 'ABSAR', grossSalary: 1000 } },
      ],
      mode: 'cleanup',
    });

    assert.equal(plan.blocked, true);
    assert.equal(plan.operations.length, 0);
    const kinds = plan.globalAudit.ownershipIssues.map((i) => i.kind).sort();
    assert.deepEqual(kinds, [
      'company_id_mismatch',
      'orphan_employee_private',
      'private_user_id_mismatch',
    ]);
  });

  it('resumes interrupted backfill idempotently without overwriting newer private values', () => {
    const plan = planEmployeePrivateMigration({
      allUsers: [
        {
          id: 'u1',
          data: {
            companyId: 'ABSAR',
            grossSalary: 5000,
            ibanNumber: 'SA0000000000000000000001',
            iqamaNumber: '2000000001',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        },
        {
          id: 'u2',
          data: {
            companyId: 'ABSAR',
            grossSalary: 6000,
          },
        },
      ],
      allPrivateDocs: [
        // u1 already partially migrated AND employee updated IBAN more recently
        {
          id: 'u1',
          data: {
            userId: 'u1',
            companyId: 'ABSAR',
            grossSalary: 5000,
            ibanNumber: 'SA9999999999999999999999',
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
        },
      ],
      mode: 'backfill',
    });

    assert.equal(plan.blocked, false);
    const opU1 = plan.operations.find((o) => o.uid === 'u1');
    const opU2 = plan.operations.find((o) => o.uid === 'u2');
    assert.ok(opU1);
    assert.deepEqual(opU1.fields, ['iqamaNumber']);
    assert.equal(opU1.patch.ibanNumber, undefined); // never overwrites newer IBAN
    assert.ok(opU2);
    assert.deepEqual(opU2.fields, ['grossSalary']);
  });

  it('blocks cleanup when private docs are missing or fields drift, and allows once verified', () => {
    const blockedMissing = planEmployeePrivateMigration({
      allUsers: [{ id: 'u1', data: { companyId: 'ABSAR', grossSalary: 5000 } }],
      allPrivateDocs: [],
      mode: 'cleanup',
    });
    assert.equal(blockedMissing.blocked, true);
    assert.equal(blockedMissing.operations.length, 0);

    const blockedDrift = planEmployeePrivateMigration({
      allUsers: [{ id: 'u1', data: { companyId: 'ABSAR', grossSalary: 5000 } }],
      allPrivateDocs: [{ id: 'u1', data: { userId: 'u1', companyId: 'ABSAR', grossSalary: 6500 } }],
      mode: 'cleanup',
    });
    assert.equal(blockedDrift.blocked, true);
    assert.equal(blockedDrift.operations.length, 0);

    const ready = planEmployeePrivateMigration({
      allUsers: [{ id: 'u1', data: { companyId: 'ABSAR', grossSalary: 5000, iqamaNumber: '2000000001' } }],
      allPrivateDocs: [
        { id: 'u1', data: { userId: 'u1', companyId: 'ABSAR', grossSalary: 5000, iqamaNumber: '2000000001' } },
      ],
      mode: 'cleanup',
    });
    assert.equal(ready.blocked, false);
    assert.equal(ready.operations.length, 1);
    assert.deepEqual(ready.operations[0].fields.sort(), ['grossSalary', 'iqamaNumber']);
  });

  it('plans rollback restoring private fields to users and blocks rollback on ownership mismatch', () => {
    const okRollback = planEmployeePrivateMigration({
      allUsers: [{ id: 'u1', data: { companyId: 'ABSAR', name: 'Sara' } }],
      allPrivateDocs: [{ id: 'u1', data: { userId: 'u1', companyId: 'ABSAR', grossSalary: 7200, bankCode: 'RJHI' } }],
      mode: 'rollback',
    });
    assert.equal(okRollback.blocked, false);
    assert.equal(okRollback.operations.length, 1);
    assert.equal(okRollback.operations[0].patch.grossSalary, 7200);
    assert.equal(okRollback.operations[0].patch.bankCode, 'RJHI');

    const badRollback = planEmployeePrivateMigration({
      allUsers: [{ id: 'u1', data: { companyId: 'ABSAR', name: 'Sara' } }],
      allPrivateDocs: [{ id: 'u1', data: { userId: 'u1', companyId: 'COMPB', grossSalary: 7200 } }],
      mode: 'rollback',
    });
    assert.equal(badRollback.blocked, true);
  });
});

describe('Notification origin pinning, idempotency, and rate limiting', () => {
  it('rejects malicious Origin, X-Forwarded-Host, and Host headers in production', () => {
    const fakeReq: any = {
      headers: {
        origin: 'https://evil-phishing.example',
        'x-forwarded-host': 'attacker.example',
        'x-forwarded-proto': 'https',
        host: 'attacker.example',
      },
      protocol: 'https',
    };

    assert.equal(
      resolveTrustedOrigin(fakeReq, {
        appUrl: 'https://teamflow-absar.vercel.app',
        isProduction: true,
      }),
      'https://teamflow-absar.vercel.app'
    );

    // Fallback when APP_URL is missing in production never uses caller headers
    assert.equal(
      resolveTrustedOrigin(fakeReq, { appUrl: '', isProduction: true }),
      'https://teamflow-absar.vercel.app'
    );

    // Explicit allowlisted preview origin IS permitted
    assert.equal(
      resolveTrustedOrigin(
        { headers: { origin: 'https://preview.teamflow.example' } } as any,
        {
          appUrl: 'https://teamflow-absar.vercel.app',
          allowedOrigins: ['https://preview.teamflow.example'],
          isProduction: true,
        }
      ),
      'https://preview.teamflow.example'
    );
  });

  it('pins email URLs, deduplicates repeated dispatches, and rate-limits burst calls', async () => {
    const docs: Record<string, Record<string, any>> = {
      'users/empA1': {
        email: 'emp-a1@absar.test',
        name: 'Emp A1',
        role: 'employee',
        companyId: 'ABSAR',
        disabled: false,
        activationStatus: 'active',
      },
      'users/hrA': {
        email: 'hr-a@absar.test',
        name: 'HR A',
        role: 'employee',
        workflowRoles: ['hr_manager'],
        companyId: 'ABSAR',
        disabled: false,
        activationStatus: 'active',
      },
      'employee_requests/reqA1': {
        requestCode: 'EMP-001',
        companyId: 'ABSAR',
        category: 'employee',
        requesterId: 'empA1',
        requesterName: 'Emp A1',
        requesterEmployeeId: 'A001',
        requesterDepartment: 'Ops',
        workflowId: 'wf1',
        workflowName: 'Standard',
        title: 'Annual Leave',
        description: 'Requesting leave',
        priority: 'normal',
        status: 'pending',
        currentStepIndex: 0,
        currentStepTitle: 'HR Review',
        currentStepRole: 'hr_manager',
        currentStepAllowAdminOverride: false,
        steps: [
          {
            stepIndex: 0,
            title: 'HR Review',
            requiredRole: 'hr_manager',
            allowAdminOverride: false,
            status: 'pending',
          },
        ],
        viewerUids: ['empA1', 'hrA'],
      },
    };

    const mockDb: any = {
      collection(name: string) {
        return {
          doc(id: string) {
            return {
              async get() {
                const data = docs[`${name}/${id}`];
                return { id, exists: Boolean(data), data: () => data };
              },
            };
          },
          where(field: string, op: string, value: any) {
            const filters: Array<[string, string, any]> = [[field, op, value]];
            const q: any = {
              where(f2: string, o2: string, v2: any) {
                filters.push([f2, o2, v2]);
                return q;
              },
              async get() {
                const matched = Object.entries(docs)
                  .filter(([k]) => k.startsWith(`${name}/`))
                  .map(([k, v]) => ({ id: k.slice(name.length + 1), data: () => v, ref: { delete: async () => {} } }))
                  .filter((d) =>
                    filters.every(([f, o, v]) => {
                      const dv = d.data()[f];
                      if (o === '==') return dv === v;
                      if (o === 'in') return Array.isArray(v) && v.includes(dv);
                      return false;
                    })
                  );
                return { docs: matched, empty: matched.length === 0 };
              },
            };
            return q;
          },
        };
      },
    };

    const sentUrls: string[] = [];
    const app = await createApp({
      includeFrontend: false,
      firestoreDb: mockDb,
      tokenVerifier: async () => ({ uid: 'empA1', email: 'emp-a1@absar.test' } as any),
      trustedAppUrl: 'https://teamflow-absar.vercel.app',
      isProduction: true,
      dispatchRateMaxPerWindow: 2,
      dispatchRateWindowMs: 60_000,
      dispatchIdempotencyWindowMs: 30_000,
      emailSender: async (params) => {
        sentUrls.push(params.text);
        return { provider: 'resend', sent: params.recipients.length, failed: 0 };
      },
      pushSender: async () => ({}),
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as any;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const post = () =>
        fetch(`${baseUrl}/api/notifications/dispatch`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer mock',
            Origin: 'https://evil-phishing.example',
            'X-Forwarded-Host': 'evil-phishing.example',
          },
          body: JSON.stringify({
            type: 'approval_needed',
            requestCategory: 'employee',
            requestId: 'reqA1',
          }),
        });

      // 1st call succeeds with pinned trusted URL
      const r1 = await post();
      const j1: any = await r1.json();
      assert.equal(r1.status, 200);
      assert.ok(j1.requestUrl.startsWith('https://teamflow-absar.vercel.app/'));
      assert.equal(sentUrls.length, 1);
      assert.ok(sentUrls[0].includes('https://teamflow-absar.vercel.app/'));
      assert.ok(!sentUrls[0].includes('evil-phishing.example'));

      // 2nd identical call inside idempotency window is deduplicated
      const r2 = await post();
      const j2: any = await r2.json();
      assert.equal(r2.status, 200);
      assert.equal(j2.deduplicated, true);
      assert.equal(sentUrls.length, 1);

      // 3rd call hits per-user rate limit (max 2)
      const r3 = await post();
      assert.equal(r3.status, 429);
      assert.ok(r3.headers.get('retry-after'));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
