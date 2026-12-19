import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { initializeApp, getApps, deleteApp, type App as AdminApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { createApp } from '../server';

const PROJECT_ID = 'teamflow-security-test';

interface SentEmailRecord {
  recipients: Array<{ email: string; name?: string }>;
  subject: string;
  html: string;
  text: string;
}

interface SentPushRecord {
  endpoint: string;
  payload: Record<string, any>;
}

function makeFakeTokenVerifier(validTokens: Record<string, { uid: string; email?: string }>) {
  return async (token: string): Promise<DecodedIdToken> => {
    const entry = validTokens[token];
    if (!entry) {
      const err: any = new Error('Invalid test token');
      err.code = 'auth/argument-error';
      throw err;
    }
    return {
      uid: entry.uid,
      email: entry.email,
      aud: PROJECT_ID,
      auth_time: 0,
      exp: 9999999999,
      firebase: { identities: {}, sign_in_provider: 'password' },
      iat: 0,
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      sub: entry.uid,
    } as DecodedIdToken;
  };
}

async function clearCollection(db: Firestore, name: string) {
  const snap = await db.collection(name).get();
  if (snap.empty) return;
  const batch = db.batch();
  snap.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
}

async function seedDispatchFixture(db: Firestore) {
  await Promise.all([
    clearCollection(db, 'users'),
    clearCollection(db, 'employee_requests'),
    clearCollection(db, 'material_requests'),
    clearCollection(db, 'push_subscriptions'),
  ]);

  // Company A (ABSAR) users
  await db.collection('users').doc('adminA').set({
    email: 'admin-a@absar.test',
    name: 'Admin A',
    role: 'admin',
    workflowRoles: ['admin'],
    disabled: false,
    activationStatus: 'active',
    companyId: 'ABSAR',
  });
  await db.collection('users').doc('disabledAdminA').set({
    email: 'disabled-admin@absar.test',
    name: 'Disabled Admin A',
    role: 'admin',
    workflowRoles: ['admin'],
    disabled: true,
    activationStatus: 'suspended',
    companyId: 'ABSAR',
  });
  await db.collection('users').doc('empA1').set({
    email: 'emp-a1@absar.test',
    name: 'Alice A',
    role: 'employee',
    workflowRoles: [],
    disabled: false,
    activationStatus: 'active',
    companyId: 'ABSAR',
  });
  await db.collection('users').doc('empA2').set({
    email: 'emp-a2@absar.test',
    name: 'Charlie A',
    role: 'employee',
    workflowRoles: [],
    disabled: false,
    activationStatus: 'active',
    companyId: 'ABSAR',
  });
  await db.collection('users').doc('hrA').set({
    email: 'hr-a@absar.test',
    name: 'Hana HR',
    role: 'employee',
    workflowRoles: ['hr_manager'],
    disabled: false,
    activationStatus: 'active',
    companyId: 'ABSAR',
  });
  await db.collection('users').doc('finA').set({
    email: 'fin-a@absar.test',
    name: 'Fahad Finance',
    role: 'employee',
    workflowRoles: ['finance_manager'],
    disabled: false,
    activationStatus: 'active',
    companyId: 'ABSAR',
  });
  await db.collection('users').doc('pendingA').set({
    email: 'pending-a@absar.test',
    name: 'New Pending User',
    role: 'employee',
    workflowRoles: [],
    disabled: true,
    activationStatus: 'pending',
    companyId: 'ABSAR',
  });
  await db.collection('users').doc('disabledEmpA').set({
    email: 'disabled-emp@absar.test',
    name: 'Disabled Employee',
    role: 'employee',
    workflowRoles: [],
    disabled: true,
    activationStatus: 'suspended',
    companyId: 'ABSAR',
  });

  // Company B (COMPB) users
  await db.collection('users').doc('adminB').set({
    email: 'admin-b@compb.test',
    name: 'Admin B',
    role: 'admin',
    workflowRoles: ['admin'],
    disabled: false,
    activationStatus: 'active',
    companyId: 'COMPB',
  });
  await db.collection('users').doc('empB1').set({
    email: 'emp-b1@compb.test',
    name: 'Bob B',
    role: 'employee',
    workflowRoles: [],
    disabled: false,
    activationStatus: 'active',
    companyId: 'COMPB',
  });

  // Requests
  await db.collection('employee_requests').doc('reqA_pending').set({
    requestCode: 'ER-0001',
    companyId: 'ABSAR',
    category: 'employee',
    requestType: 'leave',
    requesterId: 'empA1',
    requesterName: 'Alice A',
    requesterEmployeeId: 'E-101',
    requesterDepartment: 'Operations',
    workflowId: 'wfA',
    workflowName: 'Standard',
    title: 'Annual Leave Request',
    description: 'Two days off',
    priority: 'normal',
    status: 'pending',
    currentStepIndex: 0,
    currentStepTitle: 'HR Review',
    currentStepRole: 'hr_manager',
    currentStepAllowAdminOverride: false,
    steps: [
      { id: 's1', stepOrder: 1, title: 'HR Review', requiredRole: 'hr_manager', allowAdminOverride: false, status: 'pending' },
      { id: 's2', stepOrder: 2, title: 'Finance Review', requiredRole: 'finance_manager', allowAdminOverride: false, status: 'waiting' },
    ],
    viewerUids: ['empA1', 'hrA', 'finA', 'adminA'],
  });

  await db.collection('employee_requests').doc('reqA_step2').set({
    requestCode: 'ER-0002',
    companyId: 'ABSAR',
    category: 'employee',
    requestType: 'leave',
    requesterId: 'empA1',
    requesterName: 'Alice A',
    requesterEmployeeId: 'E-101',
    requesterDepartment: 'Operations',
    workflowId: 'wfA',
    workflowName: 'Standard',
    title: 'Travel Expense',
    description: 'Flight',
    priority: 'normal',
    status: 'pending',
    currentStepIndex: 1,
    currentStepTitle: 'Finance Review',
    currentStepRole: 'finance_manager',
    currentStepAllowAdminOverride: false,
    steps: [
      { id: 's1', stepOrder: 1, title: 'HR Review', requiredRole: 'hr_manager', allowAdminOverride: false, status: 'approved', actorUid: 'hrA', actorName: 'Hana HR' },
      { id: 's2', stepOrder: 2, title: 'Finance Review', requiredRole: 'finance_manager', allowAdminOverride: false, status: 'pending' },
    ],
    viewerUids: ['empA1', 'hrA', 'finA', 'adminA'],
  });

  await db.collection('employee_requests').doc('reqA_approved').set({
    requestCode: 'ER-0003',
    companyId: 'ABSAR',
    category: 'employee',
    requestType: 'leave',
    requesterId: 'empA1',
    requesterName: 'Alice A',
    requesterEmployeeId: 'E-101',
    requesterDepartment: 'Operations',
    workflowId: 'wfA',
    workflowName: 'Standard',
    title: 'Approved Leave',
    description: 'Done',
    priority: 'normal',
    status: 'approved',
    currentStepIndex: -1,
    currentStepTitle: 'Completed',
    currentStepRole: null,
    currentStepAllowAdminOverride: false,
    steps: [
      { id: 's1', stepOrder: 1, title: 'HR Review', requiredRole: 'hr_manager', allowAdminOverride: false, status: 'approved', actorUid: 'hrA', actorName: 'Hana HR' },
    ],
    viewerUids: ['empA1', 'hrA', 'adminA'],
  });

  await db.collection('employee_requests').doc('reqA_rejected').set({
    requestCode: 'ER-0004',
    companyId: 'ABSAR',
    category: 'employee',
    requestType: 'leave',
    requesterId: 'empA1',
    requesterName: 'Alice A',
    requesterEmployeeId: 'E-101',
    requesterDepartment: 'Operations',
    workflowId: 'wfA',
    workflowName: 'Standard',
    title: 'Rejected Claim',
    description: 'Invalid receipt',
    priority: 'normal',
    status: 'rejected',
    currentStepIndex: -1,
    currentStepTitle: 'Rejected',
    currentStepRole: null,
    currentStepAllowAdminOverride: false,
    rejectionReason: 'Missing receipt',
    steps: [
      { id: 's1', stepOrder: 1, title: 'HR Review', requiredRole: 'hr_manager', allowAdminOverride: false, status: 'rejected', actorUid: 'hrA', actorName: 'Hana HR' },
    ],
    viewerUids: ['empA1', 'hrA', 'adminA'],
  });

  await db.collection('employee_requests').doc('reqA_returned').set({
    requestCode: 'ER-0005',
    companyId: 'ABSAR',
    category: 'employee',
    requestType: 'leave',
    requesterId: 'empA1',
    requesterName: 'Alice A',
    requesterEmployeeId: 'E-101',
    requesterDepartment: 'Operations',
    workflowId: 'wfA',
    workflowName: 'Standard',
    title: 'Returned Leave',
    description: 'Needs dates',
    priority: 'normal',
    status: 'returned',
    currentStepIndex: 0,
    currentStepTitle: 'HR Review',
    currentStepRole: 'hr_manager',
    currentStepAllowAdminOverride: false,
    returnReason: 'Clarify dates',
    returnedByUid: 'hrA',
    steps: [
      { id: 's1', stepOrder: 1, title: 'HR Review', requiredRole: 'hr_manager', allowAdminOverride: false, status: 'returned', actorUid: 'hrA', actorName: 'Hana HR' },
    ],
    viewerUids: ['empA1', 'hrA', 'adminA'],
  });

  await db.collection('employee_requests').doc('reqA_resubmitted').set({
    requestCode: 'ER-0006',
    companyId: 'ABSAR',
    category: 'employee',
    requestType: 'leave',
    requesterId: 'empA1',
    requesterName: 'Alice A',
    requesterEmployeeId: 'E-101',
    requesterDepartment: 'Operations',
    workflowId: 'wfA',
    workflowName: 'Standard',
    title: 'Corrected Leave',
    description: 'Updated dates',
    priority: 'normal',
    status: 'pending',
    currentStepIndex: 0,
    currentStepTitle: 'HR Review',
    currentStepRole: 'hr_manager',
    currentStepAllowAdminOverride: false,
    resubmissionNote: 'Confirmed dates',
    resubmittedAt: new Date().toISOString(),
    steps: [
      { id: 's1', stepOrder: 1, title: 'HR Review', requiredRole: 'hr_manager', allowAdminOverride: false, status: 'pending' },
    ],
    viewerUids: ['empA1', 'hrA', 'adminA'],
  });

  await db.collection('employee_requests').doc('reqA_cancelled').set({
    requestCode: 'ER-0007',
    companyId: 'ABSAR',
    category: 'employee',
    requestType: 'leave',
    requesterId: 'empA1',
    requesterName: 'Alice A',
    requesterEmployeeId: 'E-101',
    requesterDepartment: 'Operations',
    workflowId: 'wfA',
    workflowName: 'Standard',
    title: 'Cancelled Leave',
    description: 'Withdrawn',
    priority: 'normal',
    status: 'cancelled',
    currentStepIndex: -1,
    currentStepTitle: 'Cancelled',
    currentStepRole: null,
    currentStepAllowAdminOverride: false,
    steps: [
      { id: 's1', stepOrder: 1, title: 'HR Review', requiredRole: 'hr_manager', allowAdminOverride: false, status: 'skipped' },
    ],
    viewerUids: ['empA1', 'hrA', 'adminA'],
  });

  await db.collection('employee_requests').doc('reqB_pending').set({
    requestCode: 'ER-0001',
    companyId: 'COMPB',
    category: 'employee',
    requestType: 'leave',
    requesterId: 'empB1',
    requesterName: 'Bob B',
    requesterEmployeeId: 'B-001',
    requesterDepartment: 'Ops',
    workflowId: 'wfB',
    workflowName: 'B Standard',
    title: 'Company B Secret Request',
    description: 'Confidential',
    priority: 'normal',
    status: 'pending',
    currentStepIndex: 0,
    currentStepTitle: 'Admin Review',
    currentStepRole: 'admin',
    currentStepAllowAdminOverride: true,
    steps: [
      { id: 's1', stepOrder: 1, title: 'Admin Review', requiredRole: 'admin', allowAdminOverride: true, status: 'pending' },
    ],
    viewerUids: ['empB1', 'adminB'],
  });

  // Push subscriptions (server reads via Admin SDK only)
  await db.collection('push_subscriptions').doc('hrA_sub1').set({
    userId: 'hrA',
    companyId: 'ABSAR',
    endpoint: 'https://fcm.googleapis.com/fcm/send/hrA-valid',
    p256dh: 'p256dh_hrA_key_123456',
    auth: 'auth_hrA_key',
    enabled: true,
  });
  await db.collection('push_subscriptions').doc('hrA_stale').set({
    userId: 'hrA',
    companyId: 'ABSAR',
    endpoint: 'https://fcm.googleapis.com/fcm/send/hrA-stale',
    p256dh: 'p256dh_hrA_stale_1234',
    auth: 'auth_hrA_stale',
    enabled: true,
  });
  await db.collection('push_subscriptions').doc('empA1_sub1').set({
    userId: 'empA1',
    companyId: 'ABSAR',
    endpoint: 'https://fcm.googleapis.com/fcm/send/empA1-valid',
    p256dh: 'p256dh_empA1_key_1234',
    auth: 'auth_empA1_key',
    enabled: true,
  });
  await db.collection('push_subscriptions').doc('adminA_sub1').set({
    userId: 'adminA',
    companyId: 'ABSAR',
    endpoint: 'https://fcm.googleapis.com/fcm/send/adminA-valid',
    p256dh: 'p256dh_adminA_key_123',
    auth: 'auth_adminA_key',
    enabled: true,
  });
  await db.collection('push_subscriptions').doc('adminB_sub1').set({
    userId: 'adminB',
    companyId: 'COMPB',
    endpoint: 'https://fcm.googleapis.com/fcm/send/adminB-valid',
    p256dh: 'p256dh_adminB_key_123',
    auth: 'auth_adminB_key',
    enabled: true,
  });
}

describe('/api/notifications/dispatch Server-Side Authorization (Live Firestore Emulator)', () => {
  let adminApp: AdminApp;
  let db: Firestore;
  let server: http.Server;
  let baseUrl: string;
  let sentEmails: SentEmailRecord[];
  let sentPushes: SentPushRecord[];

  const validTokens = {
    'tok-adminA': { uid: 'adminA', email: 'admin-a@absar.test' },
    'tok-empA1': { uid: 'empA1', email: 'emp-a1@absar.test' },
    'tok-empA2': { uid: 'empA2', email: 'emp-a2@absar.test' },
    'tok-hrA': { uid: 'hrA', email: 'hr-a@absar.test' },
    'tok-finA': { uid: 'finA', email: 'fin-a@absar.test' },
    'tok-pendingA': { uid: 'pendingA', email: 'pending-a@absar.test' },
    'tok-disabledEmpA': { uid: 'disabledEmpA', email: 'disabled-emp@absar.test' },
    'tok-ghost': { uid: 'noSuchUser', email: 'ghost@absar.test' },
    'tok-adminB': { uid: 'adminB', email: 'admin-b@compb.test' },
  };

  before(async () => {
    assert.ok(
      process.env.FIRESTORE_EMULATOR_HOST,
      'FIRESTORE_EMULATOR_HOST must be set (run via firebase emulators:exec).'
    );
    const existing = getApps().find((a) => a.name === 'dispatch-auth-test');
    adminApp = existing || initializeApp({ projectId: PROJECT_ID }, 'dispatch-auth-test');
    db = getFirestore(adminApp);

    const app = await createApp({
      includeFrontend: false,
      firestoreDb: db,
      tokenVerifier: makeFakeTokenVerifier(validTokens),
      emailSender: async (params) => {
        sentEmails.push(params);
        return { provider: 'resend', sent: params.recipients.length, failed: 0 };
      },
      pushSender: async (sub, payload) => {
        if (sub.endpoint.includes('hrA-stale')) {
          const err: any = new Error('Subscription gone');
          err.statusCode = 410;
          throw err;
        }
        sentPushes.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
        return {};
      },
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as any;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(async () => {
    sentEmails = [];
    sentPushes = [];
    await seedDispatchFixture(db);
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
    if (adminApp) {
      await deleteApp(adminApp);
    }
  });

  async function postDispatch(token: string | null, body: Record<string, any>) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}/api/notifications/dispatch`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  it('rejects unauthenticated, missing-profile, disabled, cross-company, and nonexistent requests', async () => {
    const rUnauth = await postDispatch(null, {
      type: 'approval_needed',
      requestCategory: 'employee',
      requestId: 'reqA_pending',
    });
    assert.equal(rUnauth.status, 401);

    const rGhost = await postDispatch('tok-ghost', {
      type: 'approval_needed',
      requestCategory: 'employee',
      requestId: 'reqA_pending',
    });
    assert.equal(rGhost.status, 403);

    const rDisabled = await postDispatch('tok-disabledEmpA', {
      type: 'approval_needed',
      requestCategory: 'employee',
      requestId: 'reqA_pending',
    });
    assert.equal(rDisabled.status, 403);

    const rCrossCompany = await postDispatch('tok-empA1', {
      type: 'approval_needed',
      requestCategory: 'employee',
      requestId: 'reqB_pending',
    });
    assert.equal(rCrossCompany.status, 403);

    const rAdminCrossCompany = await postDispatch('tok-adminA', {
      type: 'approval_needed',
      requestCategory: 'employee',
      requestId: 'reqB_pending',
    });
    assert.equal(rAdminCrossCompany.status, 403);

    const rMissing = await postDispatch('tok-empA1', {
      type: 'approval_needed',
      requestCategory: 'employee',
      requestId: 'does_not_exist',
    });
    assert.equal(rMissing.status, 404);

    assert.equal(sentEmails.length, 0);
    assert.equal(sentPushes.length, 0);
  });

  it('blocks unauthorized event types and colleagues attempting to send arbitrary notifications', async () => {
    // Colleague cannot trigger approval alert for someone else's request
    assert.equal(
      (await postDispatch('tok-empA2', { type: 'approval_needed', requestCategory: 'employee', requestId: 'reqA_pending' })).status,
      403
    );
    // Requester cannot claim request was approved, step_approved, rejected, or returned
    assert.equal(
      (await postDispatch('tok-empA1', { type: 'request_approved', requestCategory: 'employee', requestId: 'reqA_pending' })).status,
      403
    );
    assert.equal(
      (await postDispatch('tok-empA1', { type: 'request_approved', requestCategory: 'employee', requestId: 'reqA_approved' })).status,
      403
    );
    assert.equal(
      (await postDispatch('tok-empA1', { type: 'step_approved', requestCategory: 'employee', requestId: 'reqA_step2' })).status,
      403
    );
    assert.equal(
      (await postDispatch('tok-empA1', { type: 'request_rejected', requestCategory: 'employee', requestId: 'reqA_rejected' })).status,
      403
    );
    assert.equal(
      (await postDispatch('tok-empA1', { type: 'request_returned', requestCategory: 'employee', requestId: 'reqA_returned' })).status,
      403
    );
    // Cannot trigger cancelled alert on pending request
    assert.equal(
      (await postDispatch('tok-empA1', { type: 'request_cancelled', requestCategory: 'employee', requestId: 'reqA_pending' })).status,
      403
    );
    // Active employee cannot spoof account_activation_needed spam; pending user cannot target another UID
    assert.equal(
      (await postDispatch('tok-empA1', { type: 'account_activation_needed', requestCategory: 'employee', requestId: 'empA1' })).status,
      403
    );
    assert.equal(
      (await postDispatch('tok-pendingA', { type: 'account_activation_needed', requestCategory: 'employee', requestId: 'empA1' })).status,
      403
    );

    assert.equal(sentEmails.length, 0);
    assert.equal(sentPushes.length, 0);
  });

  it('ignores spoofed client recipients, pushSubscriptions, companyId, and content; cleans up stale push sub server-side', async () => {
    const res = await postDispatch('tok-empA1', {
      type: 'approval_needed',
      requestCategory: 'employee',
      requestId: 'reqA_pending',
      // Attempted spoofing fields — MUST be completely ignored
      companyId: 'COMPB',
      title: 'PHISHING ALERT',
      message: 'Click http://evil.test now',
      actorName: 'CEO Impersonator',
      recipients: [{ uid: 'adminB', email: 'attacker@evil.test', name: 'Evil' }],
      pushSubscriptions: [
        { endpoint: 'https://evil.test/steal', p256dh: 'fake_key_123456', auth: 'fake_auth' },
      ],
    });

    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.emailSent, 1);
    assert.equal(res.json.pushSent, 1);
    assert.equal(res.json.pushFailed, 1);

    // Response must NOT leak colleague email or push endpoints / staleEndpoints
    const serializedRes = JSON.stringify(res.json);
    assert.ok(!serializedRes.includes('hr-a@absar.test'));
    assert.ok(!serializedRes.includes('hrA-valid'));
    assert.ok(!serializedRes.includes('hrA-stale'));
    assert.ok(!('staleEndpoints' in res.json));

    // Email went ONLY to Firestore-authorized HR approver with trusted content
    assert.equal(sentEmails.length, 1);
    assert.deepEqual(
      sentEmails[0].recipients.map((r) => r.email),
      ['hr-a@absar.test']
    );
    assert.ok(sentEmails[0].subject.includes('ER-0001'));
    assert.ok(!sentEmails[0].html.includes('PHISHING'));
    assert.ok(!sentEmails[0].html.includes('evil.test'));

    // Push went ONLY to server-retrieved valid hrA subscription (NOT spoofed evil.test)
    assert.equal(sentPushes.length, 1);
    assert.equal(sentPushes[0].endpoint, 'https://fcm.googleapis.com/fcm/send/hrA-valid');
    assert.ok(!sentPushes[0].payload.title.includes('PHISHING'));

    // Stale 410 subscription was removed server-side via Admin SDK
    const staleSnap = await db.collection('push_subscriptions').doc('hrA_stale').get();
    assert.equal(staleSnap.exists, false);
  });

  it('returns 503 and never trusts client recipients when Admin Firestore is unavailable', async () => {
    const appNoDb = await createApp({
      includeFrontend: false,
      firestoreDb: null,
      tokenVerifier: makeFakeTokenVerifier(validTokens),
      emailSender: async (params) => {
        sentEmails.push(params);
        return { provider: 'resend', sent: params.recipients.length, failed: 0 };
      },
    });
    const tmpServer = http.createServer(appNoDb);
    await new Promise<void>((resolve) => tmpServer.listen(0, '127.0.0.1', resolve));
    try {
      const addr = tmpServer.address() as any;
      const resp = await fetch(`http://127.0.0.1:${addr.port}/api/notifications/dispatch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-empA1',
        },
        body: JSON.stringify({
          type: 'approval_needed',
          requestCategory: 'employee',
          requestId: 'reqA_pending',
          recipients: [{ email: 'attacker@evil.test', name: 'Evil' }],
        }),
      });
      assert.equal(resp.status, 503);
      assert.equal(sentEmails.length, 0);
    } finally {
      await new Promise<void>((resolve, reject) => tmpServer.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it('allows all legitimate workflow and pending-activation dispatches to exact authorized recipients', async () => {
    // 1. Step advance: HR approved step 0 -> notify Finance (approval_needed) & requester (step_approved)
    const rAdvance = await postDispatch('tok-hrA', {
      type: 'approval_needed',
      requestCategory: 'employee',
      requestId: 'reqA_step2',
    });
    assert.equal(rAdvance.status, 200);
    assert.deepEqual(sentEmails[0].recipients.map((r) => r.email), ['fin-a@absar.test']);

    const rStepOk = await postDispatch('tok-hrA', {
      type: 'step_approved',
      requestCategory: 'employee',
      requestId: 'reqA_step2',
    });
    assert.equal(rStepOk.status, 200);
    assert.deepEqual(sentEmails[1].recipients.map((r) => r.email), ['emp-a1@absar.test']);

    // 2. Final approval
    const rApproved = await postDispatch('tok-hrA', {
      type: 'request_approved',
      requestCategory: 'employee',
      requestId: 'reqA_approved',
    });
    assert.equal(rApproved.status, 200);
    assert.deepEqual(sentEmails[2].recipients.map((r) => r.email), ['emp-a1@absar.test']);

    // 3. Rejection
    const rRejected = await postDispatch('tok-hrA', {
      type: 'request_rejected',
      requestCategory: 'employee',
      requestId: 'reqA_rejected',
    });
    assert.equal(rRejected.status, 200);
    assert.deepEqual(sentEmails[3].recipients.map((r) => r.email), ['emp-a1@absar.test']);

    // 4. Return for correction
    const rReturned = await postDispatch('tok-hrA', {
      type: 'request_returned',
      requestCategory: 'employee',
      requestId: 'reqA_returned',
    });
    assert.equal(rReturned.status, 200);
    assert.deepEqual(sentEmails[4].recipients.map((r) => r.email), ['emp-a1@absar.test']);

    // 5. Resubmitted for correction -> back to HR
    const rResub = await postDispatch('tok-empA1', {
      type: 'approval_needed',
      requestCategory: 'employee',
      requestId: 'reqA_resubmitted',
    });
    assert.equal(rResub.status, 200);
    assert.deepEqual(sentEmails[5].recipients.map((r) => r.email), ['hr-a@absar.test']);
    assert.ok(sentEmails[5].subject.includes('Corrected & Returned'));

    // 6. Cancellation
    const rCancel = await postDispatch('tok-empA1', {
      type: 'request_cancelled',
      requestCategory: 'employee',
      requestId: 'reqA_cancelled',
    });
    assert.equal(rCancel.status, 200);
    assert.deepEqual(sentEmails[6].recipients.map((r) => r.email), ['hr-a@absar.test']);

    // 7. Pending self-signup activation alert -> ONLY active Company A admin (NOT disabledAdminA or adminB)
    const rAct = await postDispatch('tok-pendingA', {
      type: 'account_activation_needed',
      requestCategory: 'employee',
      requestId: 'pendingA',
    });
    assert.equal(rAct.status, 200);
    assert.deepEqual(sentEmails[7].recipients.map((r) => r.email), ['admin-a@absar.test']);
  });
});
