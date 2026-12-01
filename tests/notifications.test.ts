import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  buildCancellationNotifications,
  buildDecisionNotifications,
  buildNewRequestNotifications,
  buildNewUserActivationNotifications,
  buildRequestAbsoluteUrl,
  buildRequestDeepLinkPath,
  buildResubmittedForCorrectionNotifications,
  buildReturnForCorrectionNotifications,
  escapeHtml,
  renderAlertEmailContent,
} from '../utils/notificationEngine';
import { RequestApprovalStep, User } from '../types';
import { createApp } from '../server';

const sampleStaff: User[] = [
  {
    id: 'u-emp',
    name: 'Ali Worker',
    email: 'ali@company.com',
    role: 'employee',
    workflowRoles: [],
    department: 'Engineering',
    companyId: 'ABSAR',
    company: 'Absar',
    employeeId: 'E01',
    disabled: false,
  },
  {
    id: 'u-sup',
    name: 'Sara Supervisor',
    email: 'sara@company.com',
    role: 'employee',
    workflowRoles: ['supervisor'],
    department: 'Engineering',
    companyId: 'ABSAR',
    company: 'Absar',
    employeeId: 'E02',
    disabled: false,
  },
  {
    id: 'u-fin',
    name: 'Omar Finance',
    email: 'omar@company.com',
    role: 'employee',
    workflowRoles: ['finance_manager'],
    department: 'Management',
    companyId: 'ABSAR',
    company: 'Absar',
    employeeId: 'E03',
    disabled: false,
  },
  {
    id: 'u-disabled',
    name: 'Disabled Sup',
    email: 'disabled@company.com',
    role: 'employee',
    workflowRoles: ['supervisor'],
    department: 'Engineering',
    companyId: 'ABSAR',
    company: 'Absar',
    employeeId: 'E04',
    disabled: true,
  },
  {
    id: 'u-admin',
    name: 'Tariq Admin',
    email: 'tariq@company.com',
    role: 'admin',
    workflowRoles: ['admin'],
    department: 'Management',
    companyId: 'ABSAR',
    company: 'Absar',
    employeeId: 'E00',
    disabled: false,
  },
];

const twoSteps: RequestApprovalStep[] = [
  {
    id: 's1',
    stepOrder: 1,
    title: 'Supervisor Review',
    requiredRole: 'supervisor',
    allowAdminOverride: true,
    status: 'pending',
  },
  {
    id: 's2',
    stepOrder: 2,
    title: 'Finance Sign-off',
    requiredRole: 'finance_manager',
    allowAdminOverride: false,
    status: 'waiting',
  },
];

test('buildRequestDeepLinkPath and buildRequestAbsoluteUrl construct valid HashRouter links', () => {
  const path = buildRequestDeepLinkPath('material', 'req_123');
  assert.equal(path, '/requests?id=req_123&category=material');

  const url = buildRequestAbsoluteUrl('https://portal.example.com///', 'employee', 'emp_456');
  assert.equal(url, 'https://portal.example.com/#/requests?id=emp_456&category=employee');
});

test('buildNewRequestNotifications notifies active step approvers and excludes disabled users', () => {
  const plans = buildNewRequestNotifications(
    {
      id: 'req1',
      requestCode: 'EMP-1001',
      category: 'employee',
      title: 'Annual Leave',
      requesterId: 'u-emp',
      requesterName: 'Ali Worker',
      steps: twoSteps,
      currentStepIndex: 0,
    },
    sampleStaff
  );

  assert.equal(plans.length, 1);
  assert.equal(plans[0].type, 'approval_needed');
  assert.equal(plans[0].link, '/requests?id=req1&category=employee');
  const recipientUids = plans[0].recipients.map((r) => r.uid);
  assert.ok(recipientUids.includes('u-sup'));
  assert.ok(!recipientUids.includes('u-admin'));
  assert.ok(!recipientUids.includes('u-disabled'));
  assert.ok(!recipientUids.includes('u-emp'));
});

test('buildDecisionNotifications handles intermediate step progression, final approval, and rejection', () => {
  const baseReq = {
    id: 'req2',
    requestCode: 'MAT-2002',
    category: 'material' as const,
    title: 'Safety Helmets',
    requesterId: 'u-emp',
    requesterName: 'Ali Worker',
    steps: twoSteps,
    currentStepIndex: 0,
  };

  // Step 1 -> Step 2
  const stepPlans = buildDecisionNotifications(
    baseReq,
    {
      status: 'pending',
      currentStepIndex: 1,
      currentStepTitle: 'Finance Sign-off',
      steps: [
        { ...twoSteps[0], status: 'approved' },
        { ...twoSteps[1], status: 'pending' },
      ],
    },
    { id: 'u-sup', name: 'Sara Supervisor', email: 'sara@company.com' },
    sampleStaff
  );

  assert.equal(stepPlans.length, 2);
  const nextApproverPlan = stepPlans.find((p) => p.type === 'approval_needed');
  const requesterProgressPlan = stepPlans.find((p) => p.type === 'step_approved');
  assert.ok(nextApproverPlan);
  assert.deepEqual(nextApproverPlan!.recipients.map((r) => r.uid), ['u-fin']);
  assert.ok(requesterProgressPlan);
  assert.deepEqual(requesterProgressPlan!.recipients.map((r) => r.uid), ['u-emp']);

  // Final approval
  const finalPlans = buildDecisionNotifications(
    { ...baseReq, currentStepIndex: 1 },
    {
      status: 'approved',
      currentStepIndex: -1,
      currentStepTitle: 'Completed',
      steps: twoSteps.map((s) => ({ ...s, status: 'approved' as const })),
    },
    { id: 'u-fin', name: 'Omar Finance', email: 'omar@company.com' },
    sampleStaff
  );
  assert.equal(finalPlans.length, 1);
  assert.equal(finalPlans[0].type, 'request_approved');
  assert.deepEqual(finalPlans[0].recipients.map((r) => r.uid), ['u-emp']);

  // Rejection
  const rejectPlans = buildDecisionNotifications(
    baseReq,
    {
      status: 'rejected',
      currentStepIndex: -1,
      currentStepTitle: 'Rejected',
      steps: [{ ...twoSteps[0], status: 'rejected' }, twoSteps[1]],
      rejectionReason: 'Budget frozen',
    },
    { id: 'u-sup', name: 'Sara Supervisor', email: 'sara@company.com' },
    sampleStaff
  );
  assert.equal(rejectPlans.length, 1);
  assert.equal(rejectPlans[0].type, 'request_rejected');
  assert.ok(rejectPlans[0].message.includes('Budget frozen'));
});

test('buildCancellationNotifications alerts pending step approvers and requester when cancelled by admin', () => {
  const plans = buildCancellationNotifications(
    {
      id: 'req3',
      requestCode: 'EMP-3003',
      category: 'employee',
      title: 'Loan Request',
      requesterId: 'u-emp',
      requesterName: 'Ali Worker',
      steps: twoSteps,
      currentStepIndex: 0,
    },
    { id: 'u-admin', name: 'Tariq Admin' },
    sampleStaff
  );

  assert.equal(plans.length, 1);
  assert.equal(plans[0].type, 'request_cancelled');
  const uids = plans[0].recipients.map((r) => r.uid);
  assert.ok(uids.includes('u-emp'));
  assert.ok(uids.includes('u-sup'));
});

test('renderAlertEmailContent escapes HTML safely and embeds deep request link', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');

  const email = renderAlertEmailContent({
    type: 'approval_needed',
    title: 'Approval Required: #MAT-400',
    message: 'Urgent <script>evil()</script> request',
    requestCode: 'MAT-400',
    requestCategory: 'material',
    requestTitle: 'Cables & Conduit',
    stepTitle: 'Procurement Review',
    actorName: 'Ali',
    requestUrl: 'https://app.example.com/#/requests?id=req400&category=material',
  });

  assert.ok(email.subject.includes('#MAT-400'));
  assert.ok(email.html.includes('https://app.example.com/#/requests?id=req400&amp;category=material'));
  assert.ok(email.text.includes('https://app.example.com/#/requests?id=req400&category=material'));
  assert.ok(!email.html.includes('<script>'));
});

test('Notification API endpoints reject unauthenticated requests with HTTP 401', async () => {
  const app = await createApp({ includeFrontend: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const addr = server.address() as any;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const capRes = await fetch(`${baseUrl}/api/notifications/capabilities`);
    assert.equal(capRes.status, 401);

    const dispRes = await fetch(`${baseUrl}/api/notifications/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(dispRes.status, 401);

    const testEmailRes = await fetch(`${baseUrl}/api/notifications/test-email`, {
      method: 'POST',
    });
    assert.equal(testEmailRes.status, 401);

    const testPushRes = await fetch(`${baseUrl}/api/notifications/test-push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(testPushRes.status, 401);

    const invalidHeaderRes = await fetch(`${baseUrl}/api/notifications/capabilities`, {
      headers: { 'X-Firebase-Auth': 'not-a-valid-jwt' },
    });
    assert.equal(invalidHeaderRes.status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('buildNewUserActivationNotifications notifies active company admins and renders activation email', () => {
  const newSignup: User = {
    id: 'u-new',
    name: 'Nora Newcomer',
    email: 'nora@company.com',
    role: 'employee',
    workflowRoles: [],
    department: 'Pending',
    companyId: 'ABSAR',
    company: 'Absar',
    employeeId: 'Pending',
    disabled: true,
    activationStatus: 'pending',
  };

  const staffWithExtraAdmins: User[] = [
    ...sampleStaff,
    {
      id: 'u-admin-pending',
      name: 'Pending Admin',
      email: 'pending-admin@company.com',
      role: 'admin',
      workflowRoles: ['admin'],
      department: 'Management',
      companyId: 'ABSAR',
      company: 'Absar',
      employeeId: 'E05',
      disabled: true,
      activationStatus: 'pending',
    },
    {
      id: 'u-admin-disabled',
      name: 'Disabled Admin',
      email: 'disabled-admin@company.com',
      role: 'admin',
      workflowRoles: ['admin'],
      department: 'Management',
      companyId: 'ABSAR',
      company: 'Absar',
      employeeId: 'E06',
      disabled: true,
      activationStatus: 'suspended',
    },
  ];

  const plans = buildNewUserActivationNotifications(newSignup, staffWithExtraAdmins);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].type, 'account_activation_needed');
  assert.equal(plans[0].link, '/admin/users?activate=u-new');
  assert.deepEqual(plans[0].recipients.map((r) => r.uid), ['u-admin']);

  const email = renderAlertEmailContent({
    type: 'account_activation_needed',
    title: plans[0].title,
    message: plans[0].message,
    requestCode: 'USER-ACT',
    requestCategory: 'employee',
    requestTitle: newSignup.name,
    actorName: newSignup.name,
    requestUrl: 'https://app.example.com/#/admin/users?activate=u-new',
  });

  assert.ok(email.subject.includes('Nora Newcomer'));
  assert.ok(email.html.includes('Activation Required'));
  assert.ok(email.html.includes('https://app.example.com/#/admin/users?activate=u-new'));
});

test('buildDecisionNotifications does not notify company admin for HR step unless admin is assigned hr_manager', () => {
  const staffWithHr: User[] = [
    ...sampleStaff,
    {
      id: 'u-hr',
      name: 'Huda HR',
      email: 'huda@company.com',
      role: 'employee',
      workflowRoles: ['hr_manager'],
      department: 'HR',
      companyId: 'ABSAR',
      company: 'Absar',
      employeeId: 'E07',
      disabled: false,
    },
    {
      id: 'u-admin-with-hr',
      name: 'Nadia Admin HR',
      email: 'nadia@company.com',
      role: 'admin',
      workflowRoles: ['admin', 'hr_manager'],
      department: 'Management',
      companyId: 'ABSAR',
      company: 'Absar',
      employeeId: 'E08',
      disabled: false,
    },
  ];

  const erSteps: RequestApprovalStep[] = [
    {
      id: 'er-1',
      stepOrder: 1,
      title: "Employee's Manager Approval",
      requiredRole: 'employee_manager',
      specificUserId: 'u-sup',
      allowAdminOverride: true,
      status: 'pending',
    },
    {
      id: 'er-2',
      stepOrder: 2,
      title: 'HR Approval',
      requiredRole: 'hr_manager',
      allowAdminOverride: true, // even when override is enabled, admin shouldn't be notified as HR unless assigned hr_manager
      status: 'waiting',
    },
  ];

  const plans = buildDecisionNotifications(
    {
      id: 'er-req-1',
      requestCode: 'ER-0101',
      category: 'employee',
      title: 'Leave Request',
      requesterId: 'u-emp',
      requesterName: 'Ali Worker',
      steps: erSteps,
      currentStepIndex: 0,
    },
    {
      status: 'pending',
      currentStepIndex: 1,
      currentStepTitle: 'HR Approval',
      steps: [
        { ...erSteps[0], status: 'approved' },
        { ...erSteps[1], status: 'pending' },
      ],
    },
    { id: 'u-sup', name: 'Sara Supervisor', email: 'sara@company.com' },
    staffWithHr
  );

  const hrPlan = plans.find((p) => p.type === 'approval_needed');
  assert.ok(hrPlan);
  const recipientUids = hrPlan!.recipients.map((r) => r.uid);
  assert.ok(recipientUids.includes('u-hr'));
  assert.ok(recipientUids.includes('u-admin-with-hr'));
  assert.ok(!recipientUids.includes('u-admin'));
});

test('buildReturnForCorrectionNotifications alerts requester and buildResubmittedForCorrectionNotifications alerts returning approver only', () => {
  const stepReturnedReq = {
    id: 'req-corr-1',
    requestCode: 'MAT-0500',
    category: 'material' as const,
    title: 'Site Cables',
    requesterId: 'u-emp',
    requesterName: 'Ali Worker',
    steps: [
      { ...twoSteps[0], status: 'approved' as const },
      { ...twoSteps[1], status: 'returned' as const },
    ],
    currentStepIndex: 1,
    resubmissionNote: 'Fixed cable gauge specification',
  };

  const returnPlans = buildReturnForCorrectionNotifications(
    stepReturnedReq,
    { currentStepTitle: 'Finance Sign-off', returnReason: 'Please specify AWG cable gauge' },
    { id: 'u-fin', name: 'Omar Finance', email: 'omar@company.com' },
    sampleStaff
  );
  assert.equal(returnPlans.length, 1);
  assert.equal(returnPlans[0].type, 'request_returned');
  assert.deepEqual(returnPlans[0].recipients.map((r) => r.uid), ['u-emp']);
  assert.ok(returnPlans[0].message.includes('Please specify AWG cable gauge'));

  const email = renderAlertEmailContent({
    type: returnPlans[0].type,
    title: returnPlans[0].title,
    message: returnPlans[0].message,
    requestCode: returnPlans[0].requestCode,
    requestCategory: returnPlans[0].requestCategory,
    requestTitle: returnPlans[0].requestTitle,
    stepTitle: returnPlans[0].stepTitle,
    actorName: 'Omar Finance',
    requestUrl: 'https://teamflow-absar.vercel.app/#/requests?id=req-corr-1&category=material',
  });
  assert.ok(email.html.includes('Correction Requested'));

  const resubmitPlans = buildResubmittedForCorrectionNotifications(
    {
      ...stepReturnedReq,
      steps: [
        { ...twoSteps[0], status: 'approved' as const },
        { ...twoSteps[1], status: 'pending' as const },
      ],
    },
    { id: 'u-emp', name: 'Ali Worker' },
    sampleStaff
  );
  assert.equal(resubmitPlans.length, 1);
  assert.equal(resubmitPlans[0].type, 'approval_needed');
  assert.deepEqual(resubmitPlans[0].recipients.map((r) => r.uid), ['u-fin']);
  assert.ok(resubmitPlans[0].message.includes('Fixed cable gauge specification'));
});

