import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCancellation,
  applyRequesterCorrectionResubmit,
  applyStepDecision,
  applyStepReturnForCorrection,
  buildDefaultWorkflowSeeds,
  buildRequestSequenceDocId,
  calculateMaterialTotalCost,
  canUserActOnRequest,
  canUserCorrectReturnedRequest,
  canUserUploadMaterialQuotations,
  canViewMaterialProcurementDetails,
  computeViewerUids,
  EXPANDED_MATERIAL_UNITS,
  extractMaxSequenceNumber,
  formatSequenceRequestCode,
  getMaterialQuotationStatus,
  getMinMaterialDeliveryDate,
  getUserAssignedProjects,
  initializeRequestStepsFromWorkflow,
  isValidMaterialDeliveryDate,
  parseLocalDateYmd,
  resolveWorkflowForProject,
  userHasApprovalRole,
  userIsAssignedStepApprover,
} from '../utils/workflowEngine.js';
import { ApprovalWorkflow, EmployeeRequest, MaterialRequest, Project, User } from '../types.js';

const COMPANY_ID = 'ABSAR';

const supervisorUser: User = {
  id: 'u-sup',
  email: 'sup@example.com',
  name: 'Tariq Supervisor',
  employeeId: 'E-101',
  department: 'Operations',
  role: 'employee',
  workflowRoles: ['supervisor'],
  companyId: COMPANY_ID,
};

const hrUser: User = {
  id: 'u-hr',
  email: 'hr@example.com',
  name: 'Nora HR',
  employeeId: 'E-102',
  department: 'HR',
  role: 'employee',
  workflowRoles: ['hr_manager'],
  companyId: COMPANY_ID,
};

const pmUser: User = {
  id: 'u-pm',
  email: 'pm@example.com',
  name: 'Khaled PM',
  employeeId: 'E-103',
  department: 'Engineering',
  role: 'employee',
  workflowRoles: ['project_manager'],
  companyId: COMPANY_ID,
};

const financeUser: User = {
  id: 'u-fin',
  email: 'fin@example.com',
  name: 'Lina Finance',
  employeeId: 'E-104',
  department: 'Finance',
  role: 'employee',
  workflowRoles: ['finance_manager'],
  companyId: COMPANY_ID,
};

const plainEmployee: User = {
  id: 'u-emp',
  email: 'emp@example.com',
  name: 'Omar Worker',
  employeeId: 'E-200',
  department: 'Operations',
  role: 'employee',
  workflowRoles: [],
  companyId: COMPANY_ID,
};

const adminUser: User = {
  id: 'u-adm',
  email: 'admin@example.com',
  name: 'Salman Admin',
  employeeId: 'E-001',
  department: 'Management',
  role: 'admin',
  workflowRoles: [],
  companyId: COMPANY_ID,
};

const sampleWorkflow: ApprovalWorkflow = {
  id: 'wf-emp-1',
  companyId: COMPANY_ID,
  name: 'Leave Two-Step',
  requestCategory: 'employee',
  isDefault: true,
  active: true,
  createdAt: new Date(),
  steps: [
    {
      id: 's1',
      stepOrder: 2,
      title: 'HR Verification',
      requiredRole: 'hr_manager',
      allowAdminOverride: false,
    },
    {
      id: 's2',
      stepOrder: 1,
      title: 'Supervisor Review',
      requiredRole: 'supervisor',
      allowAdminOverride: true,
    },
  ],
};

test('initializeRequestStepsFromWorkflow sorts steps by stepOrder and marks step 0 pending', () => {
  const init = initializeRequestStepsFromWorkflow(sampleWorkflow);
  assert.equal(init.currentStepIndex, 0);
  assert.equal(init.currentStepTitle, 'Supervisor Review');
  assert.equal(init.currentStepRole, 'supervisor');
  assert.equal(init.steps.length, 2);
  assert.equal(init.steps[0].status, 'pending');
  assert.equal(init.steps[1].status, 'waiting');
});

test('multi-step employee request progresses strictly through assigned workflowRoles and blocks unauthorized users', () => {
  const init = initializeRequestStepsFromWorkflow(sampleWorkflow);
  let req: EmployeeRequest = {
    id: 'req-1',
    requestCode: 'EMP-100001',
    companyId: COMPANY_ID,
    category: 'employee',
    requestType: 'leave',
    requesterId: plainEmployee.id,
    requesterName: plainEmployee.name,
    requesterEmployeeId: plainEmployee.employeeId,
    requesterDepartment: plainEmployee.department,
    workflowId: sampleWorkflow.id,
    workflowName: sampleWorkflow.name,
    title: 'Annual Leave',
    description: 'Family travel',
    priority: 'normal',
    status: 'pending',
    ...init,
    viewerUids: computeViewerUids(plainEmployee.id, sampleWorkflow.steps, [
      supervisorUser,
      hrUser,
      plainEmployee,
      adminUser,
    ]),
    createdAt: new Date(),
  };

  assert.equal(canUserActOnRequest(req, supervisorUser), true);
  assert.equal(canUserActOnRequest(req, hrUser), false);
  assert.equal(canUserActOnRequest(req, plainEmployee), false);
  assert.equal(canUserActOnRequest(req, adminUser), true); // step 0 has allowAdminOverride = true

  // Step 1 approved by supervisor
  const t1 = applyStepDecision(req, supervisorUser, 'approve', 'Coverage arranged');
  assert.equal(t1.status, 'pending');
  assert.equal(t1.currentStepIndex, 1);
  assert.equal(t1.currentStepRole, 'hr_manager');
  assert.equal(t1.steps[0].status, 'approved');
  assert.equal(t1.steps[1].status, 'pending');

  req = { ...req, ...t1 };

  // Step 2 has allowAdminOverride = false -> only HR manager can approve, admin cannot override
  assert.equal(canUserActOnRequest(req, hrUser), true);
  assert.equal(canUserActOnRequest(req, adminUser), false);
  assert.throws(() => applyStepDecision(req, adminUser, 'approve'), /PERMISSION_DENIED/);

  // Step 2 approved by HR -> request becomes approved
  const t2 = applyStepDecision(req, hrUser, 'approve', 'Verified leave balance');
  assert.equal(t2.status, 'approved');
  assert.equal(t2.currentStepIndex, -1);
  assert.equal(t2.completedNow, true);
  assert.equal(t2.steps[1].status, 'approved');
});

test('rejecting a request requires a reason and terminates workflow immediately', () => {
  const init = initializeRequestStepsFromWorkflow(sampleWorkflow);
  const req: EmployeeRequest = {
    id: 'req-2',
    requestCode: 'EMP-100002',
    companyId: COMPANY_ID,
    category: 'employee',
    requestType: 'loan_advance',
    requesterId: plainEmployee.id,
    requesterName: plainEmployee.name,
    requesterEmployeeId: plainEmployee.employeeId,
    requesterDepartment: plainEmployee.department,
    workflowId: sampleWorkflow.id,
    workflowName: sampleWorkflow.name,
    title: 'Salary Advance',
    description: 'Emergency',
    priority: 'high',
    status: 'pending',
    ...init,
    viewerUids: [plainEmployee.id, supervisorUser.id, hrUser.id, adminUser.id],
    createdAt: new Date(),
  };

  assert.throws(() => applyStepDecision(req, supervisorUser, 'reject', '   '), /reason/i);

  const rejected = applyStepDecision(req, supervisorUser, 'reject', 'Policy requires 6 months tenure');
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.currentStepIndex, -1);
  assert.equal(rejected.rejectionReason, 'Policy requires 6 months tenure');
  assert.equal(rejected.steps[0].status, 'rejected');
  assert.equal(rejected.steps[1].status, 'waiting');
});

test('specificUserId restricts approval to that named user unless allowAdminOverride is enabled', () => {
  const wf: ApprovalWorkflow = {
    id: 'wf-specific',
    companyId: COMPANY_ID,
    name: 'Named PM Only',
    requestCategory: 'material',
    isDefault: false,
    active: true,
    createdAt: new Date(),
    steps: [
      {
        id: 's1',
        stepOrder: 1,
        title: 'Khaled Specific Signoff',
        requiredRole: 'project_manager',
        specificUserId: pmUser.id,
        specificUserName: pmUser.name,
        allowAdminOverride: false,
      },
    ],
  };

  const otherPm: User = { ...pmUser, id: 'u-pm-2', name: 'Other PM' };
  const init = initializeRequestStepsFromWorkflow(wf);
  const matReq: MaterialRequest = {
    id: 'mat-1',
    requestCode: 'MAT-200001',
    companyId: COMPANY_ID,
    category: 'material',
    requestType: 'tools_equipment',
    requesterId: plainEmployee.id,
    requesterName: plainEmployee.name,
    requesterEmployeeId: plainEmployee.employeeId,
    requesterDepartment: plainEmployee.department,
    workflowId: wf.id,
    workflowName: wf.name,
    title: 'Hammer Drill',
    description: 'Tower A',
    priority: 'normal',
    items: [{ id: 'i1', name: 'Rotary Hammer', quantity: 2, unit: 'pcs', estimatedUnitCost: 450 }],
    totalEstimatedCost: 900,
    status: 'pending',
    ...init,
    viewerUids: computeViewerUids(plainEmployee.id, wf.steps, [pmUser, otherPm, adminUser, plainEmployee]),
    createdAt: new Date(),
  };

  assert.equal(canUserActOnRequest(matReq, pmUser), true);
  assert.equal(canUserActOnRequest(matReq, otherPm), false);
  assert.equal(canUserActOnRequest(matReq, adminUser), false);
});

test('applyCancellation allows requester on pending request and marks remaining steps skipped', () => {
  const init = initializeRequestStepsFromWorkflow(sampleWorkflow);
  const req: EmployeeRequest = {
    id: 'req-3',
    requestCode: 'EMP-100003',
    companyId: COMPANY_ID,
    category: 'employee',
    requestType: 'general',
    requesterId: plainEmployee.id,
    requesterName: plainEmployee.name,
    requesterEmployeeId: plainEmployee.employeeId,
    requesterDepartment: plainEmployee.department,
    workflowId: sampleWorkflow.id,
    workflowName: sampleWorkflow.name,
    title: 'Parking Pass',
    description: '',
    priority: 'low',
    status: 'pending',
    ...init,
    viewerUids: [plainEmployee.id, adminUser.id],
    createdAt: new Date(),
  };

  assert.throws(() => applyCancellation(req, supervisorUser.id, false), /only the requester/i);

  const cancelled = applyCancellation(req, plainEmployee.id, false);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.currentStepIndex, -1);
  assert.ok(cancelled.steps.every((s) => s.status === 'skipped'));
});

test('calculateMaterialTotalCost and default workflow seeds work cleanly', () => {
  const total = calculateMaterialTotalCost([
    { id: '1', name: 'Helmet', quantity: 10, unit: 'pcs', estimatedUnitCost: 35.5 },
    { id: '2', name: 'Gloves', quantity: 4, unit: 'box', estimatedUnitCost: 120 },
  ]);
  assert.equal(total, 835);

  const seeds = buildDefaultWorkflowSeeds(COMPANY_ID, adminUser.id);
  assert.equal(seeds.length, 4);
  const defaultEr = seeds.find((s) => s.requestCategory === 'employee' && s.isDefault);
  const defaultMr = seeds.find((s) => s.requestCategory === 'material' && s.isDefault);
  assert.ok(defaultEr);
  assert.ok(defaultMr);

  assert.deepEqual(
    defaultEr.steps.map((s) => s.requiredRole),
    ['employee_manager', 'hr_manager', 'finance_manager', 'ceo']
  );
  assert.deepEqual(
    defaultMr.steps.map((s) => s.requiredRole),
    ['purchase_representative', 'store_manager', 'project_manager', 'projects_director', 'ceo']
  );

  const viewers = computeViewerUids(plainEmployee.id, defaultMr.steps, [
    plainEmployee,
    pmUser,
    financeUser,
    adminUser,
    supervisorUser,
  ]);
  assert.ok(viewers.includes(plainEmployee.id));
  assert.ok(viewers.includes(pmUser.id));
  assert.equal(viewers.includes(financeUser.id), false);
  assert.ok(viewers.includes(adminUser.id));
  assert.equal(viewers.includes(supervisorUser.id), false);
});

test("employee_manager step binds requester's reporting manager dynamically and allows approval without workflowRoles", () => {
  const managerUser: User = {
    id: 'u-direct-mgr',
    email: 'mgr@example.com',
    name: 'Hassan Manager',
    employeeId: 'E-050',
    department: 'Operations',
    role: 'employee',
    workflowRoles: [], // no blanket approval role granted
    companyId: COMPANY_ID,
  };
  const ceoUser: User = {
    id: 'u-ceo',
    email: 'ceo@example.com',
    name: 'Rami CEO',
    employeeId: 'E-000',
    department: 'Management',
    role: 'employee',
    workflowRoles: ['ceo'],
    companyId: COMPANY_ID,
  };
  const managedEmployee: User = {
    ...plainEmployee,
    managerId: managerUser.id,
    managerName: managerUser.name,
  };

  const seeds = buildDefaultWorkflowSeeds(COMPANY_ID, adminUser.id);
  const erWorkflow: ApprovalWorkflow = {
    ...seeds[0],
    id: 'wf-er-default',
    createdAt: new Date(),
  };

  const init = initializeRequestStepsFromWorkflow(erWorkflow, {
    requesterManagerId: managedEmployee.managerId,
    requesterManagerName: managedEmployee.managerName,
  });

  assert.equal(init.currentStepRole, 'employee_manager');
  assert.equal(init.currentStepSpecificUserId, managerUser.id);
  assert.equal(init.steps[0].specificUserId, managerUser.id);
  assert.equal(init.steps[0].specificUserName, managerUser.name);
  assert.equal(init.steps[1].specificUserId, undefined);

  const viewers = computeViewerUids(
    managedEmployee.id,
    init.steps,
    [managedEmployee, managerUser, supervisorUser, hrUser, financeUser, ceoUser, adminUser],
    'employee'
  );
  assert.ok(viewers.includes(managerUser.id));
  assert.ok(viewers.includes(hrUser.id));
  assert.ok(viewers.includes(financeUser.id));
  assert.ok(viewers.includes(ceoUser.id));
  assert.equal(viewers.includes(supervisorUser.id), false);

  let req: EmployeeRequest = {
    id: 'req-mgr-1',
    requestCode: 'ER-0001',
    companyId: COMPANY_ID,
    category: 'employee',
    requestType: 'leave',
    requesterId: managedEmployee.id,
    requesterName: managedEmployee.name,
    requesterEmployeeId: managedEmployee.employeeId,
    requesterDepartment: managedEmployee.department,
    workflowId: erWorkflow.id,
    workflowName: erWorkflow.name,
    title: 'Annual Leave',
    description: 'Trip',
    priority: 'normal',
    status: 'pending',
    ...init,
    viewerUids: viewers,
    createdAt: new Date(),
  };

  // Direct manager can act on step 0, unrelated employees/managers cannot
  assert.equal(canUserActOnRequest(req, managerUser), true);
  assert.equal(canUserActOnRequest(req, supervisorUser), false);
  assert.equal(canUserActOnRequest(req, hrUser), false);

  const s1 = applyStepDecision(req, managerUser, 'approve', 'Approved by direct manager');
  assert.equal(s1.steps[0].actorRole, 'employee_manager');
  assert.equal(s1.steps[0].actorUid, managerUser.id);
  req = { ...req, ...s1 };
  assert.equal(req.currentStepRole, 'hr_manager');
  assert.equal(canUserActOnRequest(req, hrUser), true);

  const s2 = applyStepDecision(req, hrUser, 'approve', 'HR ok');
  req = { ...req, ...s2 };
  assert.equal(req.currentStepRole, 'finance_manager');
  assert.equal(canUserActOnRequest(req, financeUser), true);

  const s3 = applyStepDecision(req, financeUser, 'approve', 'Finance ok');
  req = { ...req, ...s3 };
  assert.equal(req.currentStepRole, 'ceo');
  assert.equal(canUserActOnRequest(req, ceoUser), true);

  const s4 = applyStepDecision(req, ceoUser, 'approve', 'Final CEO approval');
  assert.equal(s4.status, 'approved');
  assert.equal(s4.completedNow, true);
});

test('default material workflow progresses through Purchase Rep -> Store Manager -> Project Manager -> Projects Director -> CEO', () => {
  const purchaseRep: User = { ...plainEmployee, id: 'u-pr', name: 'PR', workflowRoles: ['purchase_representative'] };
  const storeMgr: User = { ...plainEmployee, id: 'u-sm', name: 'SM', workflowRoles: ['store_manager'] };
  const projDir: User = { ...plainEmployee, id: 'u-pd', name: 'PD', workflowRoles: ['projects_director'] };
  const ceoUser: User = { ...plainEmployee, id: 'u-ceo', name: 'CEO', workflowRoles: ['ceo'] };

  const seeds = buildDefaultWorkflowSeeds(COMPANY_ID, adminUser.id);
  const mrWorkflow: ApprovalWorkflow = {
    ...seeds[2],
    id: 'wf-mr-default',
    createdAt: new Date(),
  };
  const init = initializeRequestStepsFromWorkflow(mrWorkflow);
  let req: MaterialRequest = {
    id: 'mat-pipe-1',
    requestCode: 'MR-0001',
    companyId: COMPANY_ID,
    category: 'material',
    requestType: 'tools_equipment',
    requesterId: plainEmployee.id,
    requesterName: plainEmployee.name,
    requesterEmployeeId: plainEmployee.employeeId,
    requesterDepartment: plainEmployee.department,
    workflowId: mrWorkflow.id,
    workflowName: mrWorkflow.name,
    title: 'Concrete Supply',
    description: 'Foundation',
    priority: 'high',
    items: [{ id: 'i1', name: 'Portland Cement', quantity: 100, unit: 'bag', estimatedUnitCost: 20 }],
    totalEstimatedCost: 2000,
    status: 'pending',
    ...init,
    viewerUids: computeViewerUids(plainEmployee.id, init.steps, [plainEmployee, purchaseRep, storeMgr, pmUser, projDir, ceoUser, adminUser], 'material'),
    createdAt: new Date(),
  };

  for (const [actor, expectedNext] of [
    [purchaseRep, 'store_manager'],
    [storeMgr, 'project_manager'],
    [pmUser, 'projects_director'],
    [projDir, 'ceo'],
  ] as const) {
    assert.equal(canUserActOnRequest(req, actor), true);
    const next = applyStepDecision(req, actor, 'approve', 'Proceed');
    req = { ...req, ...next };
    assert.equal(req.status, 'pending');
    assert.equal(req.currentStepRole, expectedNext);
  }

  assert.equal(canUserActOnRequest(req, ceoUser), true);
  const finalStep = applyStepDecision(req, ceoUser, 'approve', 'CEO signed off');
  assert.equal(finalStep.status, 'approved');
  assert.equal(finalStep.completedNow, true);
});

test('getUserAssignedProjects and resolveWorkflowForProject resolve project-specific workflows with safe fallback', () => {
  const wfEmpDefault: ApprovalWorkflow = {
    ...sampleWorkflow,
    id: 'wf-emp-default',
    name: 'Default Employee Flow',
    isDefault: true,
    active: true,
  };
  const wfEmpProjectA: ApprovalWorkflow = {
    ...sampleWorkflow,
    id: 'wf-emp-proj-a',
    name: 'Tower A HR Fast Track',
    requestCategory: 'employee',
    isDefault: false,
    active: true,
  };
  const wfMatDefault: ApprovalWorkflow = {
    ...sampleWorkflow,
    id: 'wf-mat-default',
    name: 'Default Material Flow',
    requestCategory: 'material',
    isDefault: true,
    active: true,
  };
  const wfBothProjectB: ApprovalWorkflow = {
    ...sampleWorkflow,
    id: 'wf-both-proj-b',
    name: 'Site B Unified Workflow',
    requestCategory: 'both',
    isDefault: false,
    active: true,
  };
  const wfInactive: ApprovalWorkflow = {
    ...sampleWorkflow,
    id: 'wf-inactive',
    name: 'Retired Project Flow',
    requestCategory: 'employee',
    isDefault: false,
    active: false,
  };

  const projects: Project[] = [
    {
      id: 'proj-a',
      companyId: COMPANY_ID,
      name: 'Tower A',
      geofence: { lat: 24.7, lng: 46.6, radius: 100, enabled: true },
      assignedUserIds: [plainEmployee.id, supervisorUser.id],
      employeeWorkflowId: wfEmpProjectA.id,
      // materialWorkflowId intentionally omitted -> falls back to company default
    },
    {
      id: 'proj-b',
      companyId: COMPANY_ID,
      name: 'Site B',
      geofence: { lat: 24.8, lng: 46.7, radius: 150, enabled: true },
      assignedUserIds: [pmUser.id],
      employeeWorkflowId: wfInactive.id, // inactive -> falls back to default
      materialWorkflowId: wfBothProjectB.id, // 'both' category works for material
    },
  ];

  const workflows = [wfEmpDefault, wfEmpProjectA, wfMatDefault, wfBothProjectB, wfInactive];

  const empProjects = getUserAssignedProjects(plainEmployee.id, projects);
  assert.equal(empProjects.length, 1);
  assert.equal(empProjects[0].id, 'proj-a');

  // Project A has dedicated employee workflow
  const resEmpA = resolveWorkflowForProject('employee', 'proj-a', projects, workflows);
  assert.equal(resEmpA.source, 'project');
  assert.equal(resEmpA.workflow?.id, wfEmpProjectA.id);

  // Project A has no material workflow -> falls back to default material workflow
  const resMatA = resolveWorkflowForProject('material', 'proj-a', projects, workflows);
  assert.equal(resMatA.source, 'default');
  assert.equal(resMatA.workflow?.id, wfMatDefault.id);

  // Project B has inactive employee workflow -> ignores inactive and uses default
  const resEmpB = resolveWorkflowForProject('employee', 'proj-b', projects, workflows);
  assert.equal(resEmpB.source, 'default');
  assert.equal(resEmpB.workflow?.id, wfEmpDefault.id);

  // Project B has 'both' workflow for material -> resolves directly as 'project'
  const resMatB = resolveWorkflowForProject('material', 'proj-b', projects, workflows);
  assert.equal(resMatB.source, 'project');
  assert.equal(resMatB.workflow?.id, wfBothProjectB.id);

  // No project selected -> uses company default
  const resUnassigned = resolveWorkflowForProject('employee', undefined, projects, workflows);
  assert.equal(resUnassigned.source, 'default');
  assert.equal(resUnassigned.workflow?.id, wfEmpDefault.id);
});

test('getMinMaterialDeliveryDate and isValidMaterialDeliveryDate enforce at least 3 days after request date', () => {
  const baseDate = new Date(2026, 10, 28); // Nov 28, 2026
  const minDate = getMinMaterialDeliveryDate(baseDate);
  assert.equal(minDate, '2026-12-01');

  assert.equal(isValidMaterialDeliveryDate(undefined, baseDate), false);
  assert.equal(isValidMaterialDeliveryDate('', baseDate), false);
  assert.equal(isValidMaterialDeliveryDate('2026-11-28', baseDate), false); // same day
  assert.equal(isValidMaterialDeliveryDate('2026-11-29', baseDate), false); // +1 day
  assert.equal(isValidMaterialDeliveryDate('2026-11-30', baseDate), false); // +2 days
  assert.equal(isValidMaterialDeliveryDate('2026-12-01', baseDate), true);  // +3 days
  assert.equal(isValidMaterialDeliveryDate('2026-12-10', baseDate), true);  // later
  assert.equal(isValidMaterialDeliveryDate('2026-02-31', baseDate), false); // invalid calendar date
});

test('EXPANDED_MATERIAL_UNITS includes comprehensive measurement units with unique codes', () => {
  const values = EXPANDED_MATERIAL_UNITS.map((u) => u.value);
  assert.ok(values.length >= 15);
  assert.equal(new Set(values).size, values.length);
  for (const requiredUnit of ['pcs', 'box', 'kg', 'ton', 'm', 'sqm', 'cbm', 'ltr', 'bag', 'roll', 'pallet']) {
    assert.ok(values.includes(requiredUnit), `Expected unit ${requiredUnit}`);
  }
});

test('formatSequenceRequestCode and buildRequestSequenceDocId produce padded ER/MR sequence codes and valid IDs', () => {
  assert.equal(formatSequenceRequestCode('employee', 1), 'ER-0001');
  assert.equal(formatSequenceRequestCode('employee', 42), 'ER-0042');
  assert.equal(formatSequenceRequestCode('material', 1), 'MR-0001');
  assert.equal(formatSequenceRequestCode('material', 10000), 'MR-10000');

  assert.equal(buildRequestSequenceDocId(' absar ', 'material'), 'ABSAR_material');
  assert.equal(buildRequestSequenceDocId('My Co!', 'employee'), 'MY_CO__employee');
  assert.match(buildRequestSequenceDocId('company 123/test', 'material'), /^[a-zA-Z0-9_-]+$/);

  assert.equal(extractMaxSequenceNumber(['ER-0001', 'ER-0014', 'EMP-999999'], 'employee'), 14);
  assert.equal(extractMaxSequenceNumber(['MR-0003', 'ER-0020', 'MR-0009'], 'material'), 9);
  assert.equal(extractMaxSequenceNumber([], 'material'), 0);
});

test('parseLocalDateYmd parses valid YYYY-MM-DD and shifts delivery minimum relative to request date', () => {
  const reqDate = parseLocalDateYmd('2026-12-05');
  assert.equal(getMinMaterialDeliveryDate(reqDate), '2026-12-08');
  assert.equal(isValidMaterialDeliveryDate('2026-12-07', reqDate), false);
  assert.equal(isValidMaterialDeliveryDate('2026-12-08', reqDate), true);
});

test('canUserUploadMaterialQuotations and computeViewerUids grant material visibility to Purchase Representatives', () => {
  const purchaseRepUser: User = {
    id: 'u-prep',
    email: 'prep@example.com',
    name: 'Mona Purchase Rep',
    employeeId: 'E-105',
    department: 'Procurement',
    role: 'employee',
    workflowRoles: ['purchase_representative'],
    companyId: COMPANY_ID,
  };

  assert.equal(canUserUploadMaterialQuotations(purchaseRepUser), true);
  assert.equal(canUserUploadMaterialQuotations(supervisorUser), false);
  assert.equal(canUserUploadMaterialQuotations(adminUser), false);

  const matViewers = computeViewerUids(
    plainEmployee.id,
    sampleWorkflow.steps,
    [plainEmployee, supervisorUser, hrUser, purchaseRepUser, adminUser],
    'material'
  );
  assert.ok(matViewers.includes(purchaseRepUser.id));

  const empViewers = computeViewerUids(
    plainEmployee.id,
    sampleWorkflow.steps,
    [plainEmployee, supervisorUser, hrUser, purchaseRepUser, adminUser],
    'employee'
  );
  assert.equal(empViewers.includes(purchaseRepUser.id), false);
});

test('getMaterialQuotationStatus computes remaining quotations, single source completion, and invoice readiness', () => {
  assert.deepEqual(getMaterialQuotationStatus({ quotations: [] }), {
    count: 0,
    required: 3,
    remaining: 3,
    isSingleSource: false,
    isComplete: false,
    hasInvoice: false,
  });

  assert.deepEqual(getMaterialQuotationStatus({ quotations: [{ id: 'q1' }] }), {
    count: 1,
    required: 3,
    remaining: 2,
    isSingleSource: false,
    isComplete: false,
    hasInvoice: false,
  });

  assert.deepEqual(
    getMaterialQuotationStatus({
      quotations: [{ id: 'q1' }, { id: 'q2' }, { id: 'q3' }],
      invoice: { dataUrl: 'data:application/pdf;base64,AAA' },
    }),
    {
      count: 3,
      required: 3,
      remaining: 0,
      isSingleSource: false,
      isComplete: true,
      hasInvoice: true,
    }
  );

  assert.deepEqual(
    getMaterialQuotationStatus({
      quotations: [],
      isSingleSource: true,
    }),
    {
      count: 0,
      required: 3,
      remaining: 0,
      isSingleSource: true,
      isComplete: true,
      hasInvoice: false,
    }
  );
});

test('canViewMaterialProcurementDetails hides quotations and invoice from requesters and unrelated roles, showing only to approvers, purchase reps, and admins', () => {
  const purchaseRepUser: User = {
    id: 'u-prep',
    email: 'prep@example.com',
    name: 'Mona Purchase Rep',
    employeeId: 'E-105',
    department: 'Procurement',
    role: 'employee',
    workflowRoles: ['purchase_representative'],
    companyId: COMPANY_ID,
  };

  const wfMat: ApprovalWorkflow = {
    id: 'wf-mat-vis',
    companyId: COMPANY_ID,
    name: 'Site MR Flow',
    requestCategory: 'material',
    isDefault: true,
    active: true,
    createdAt: new Date(),
    steps: [
      {
        id: 'ms1',
        stepOrder: 1,
        title: 'PM Signoff',
        requiredRole: 'project_manager',
        allowAdminOverride: false,
      },
      {
        id: 'ms2',
        stepOrder: 2,
        title: 'Finance Signoff',
        requiredRole: 'finance_manager',
        allowAdminOverride: true,
      },
    ],
  };

  const initMat = initializeRequestStepsFromWorkflow(wfMat);
  const matReq: MaterialRequest = {
    id: 'mat-vis-1',
    requestCode: 'MR-0001',
    companyId: COMPANY_ID,
    category: 'material',
    requestType: 'tools_equipment',
    requesterId: plainEmployee.id,
    requesterName: plainEmployee.name,
    requesterEmployeeId: plainEmployee.employeeId,
    requesterDepartment: plainEmployee.department,
    workflowId: wfMat.id,
    workflowName: wfMat.name,
    title: 'Steel Beams',
    description: 'Structural order',
    priority: 'normal',
    items: [{ id: 'i1', name: 'H-Beam', quantity: 5, unit: 'pcs', estimatedUnitCost: 0 }],
    totalEstimatedCost: 0,
    status: 'pending',
    ...initMat,
    viewerUids: [plainEmployee.id, pmUser.id, financeUser.id, purchaseRepUser.id, adminUser.id],
    createdAt: new Date(),
  };

  // Plain requester cannot see quotations or invoice
  assert.equal(canViewMaterialProcurementDetails(matReq, plainEmployee), false);
  // Employee with unrelated approval role (supervisor) not in MR steps cannot see quotations or invoice
  assert.equal(canViewMaterialProcurementDetails(matReq, supervisorUser), false);
  // Approvers on the MR steps (current or upcoming) CAN see quotations & invoice
  assert.equal(canViewMaterialProcurementDetails(matReq, pmUser), true);
  assert.equal(canViewMaterialProcurementDetails(matReq, financeUser), true);
  // Purchase Representative & Admin CAN see quotations & invoice
  assert.equal(canViewMaterialProcurementDetails(matReq, purchaseRepUser), true);
  assert.equal(canViewMaterialProcurementDetails(matReq, adminUser), true);
  // User from another company cannot see quotations & invoice
  assert.equal(
    canViewMaterialProcurementDetails(matReq, { ...adminUser, companyId: 'OTHER_CO' }),
    false
  );

  // User who acted on a step previously (even if role changed later) retains visibility via actorUid
  const actedReq: MaterialRequest = {
    ...matReq,
    steps: matReq.steps.map((s, idx) => (idx === 0 ? { ...s, actorUid: 'u-former-pm' } : s)),
  };
  assert.equal(
    canViewMaterialProcurementDetails(actedReq, { ...plainEmployee, id: 'u-former-pm' }),
    true
  );

  // Employee Requests always return false
  const empReq: EmployeeRequest = {
    id: 'emp-vis-1',
    requestCode: 'ER-0001',
    companyId: COMPANY_ID,
    category: 'employee',
    requestType: 'general',
    requesterId: plainEmployee.id,
    requesterName: plainEmployee.name,
    requesterEmployeeId: plainEmployee.employeeId,
    requesterDepartment: plainEmployee.department,
    workflowId: sampleWorkflow.id,
    workflowName: sampleWorkflow.name,
    title: 'Leave',
    description: '',
    priority: 'normal',
    status: 'pending',
    ...initializeRequestStepsFromWorkflow(sampleWorkflow),
    viewerUids: [plainEmployee.id, supervisorUser.id, adminUser.id],
    createdAt: new Date(),
  };
  assert.equal(canViewMaterialProcurementDetails(empReq, adminUser), false);
  assert.equal(canViewMaterialProcurementDetails(empReq, purchaseRepUser), false);
});

test('userHasApprovalRole returns false for regular employees and true for admins or workflow role holders', () => {
  assert.equal(userHasApprovalRole(null), false);
  assert.equal(userHasApprovalRole(undefined), false);
  assert.equal(userHasApprovalRole(plainEmployee), false);
  assert.equal(userHasApprovalRole({ role: 'employee' }), false);
  assert.equal(userHasApprovalRole(supervisorUser), true);
  assert.equal(userHasApprovalRole(pmUser), true);
  assert.equal(userHasApprovalRole(adminUser), true);
});

test('userIsAssignedStepApprover excludes plain admins unless step requires admin, and default seeds disable override on role steps', () => {
  const hrStep = { requiredRole: 'hr_manager' as const, allowAdminOverride: true };
  assert.equal(userIsAssignedStepApprover(hrStep, hrUser), true);
  assert.equal(userIsAssignedStepApprover(hrStep, adminUser), false);
  assert.equal(
    userIsAssignedStepApprover(hrStep, { ...adminUser, workflowRoles: ['hr_manager'] }),
    true
  );

  const seeds = buildDefaultWorkflowSeeds(COMPANY_ID, adminUser.id);
  const defaultEr = seeds.find((s) => s.requestCategory === 'employee' && s.isDefault)!;
  const defaultMr = seeds.find((s) => s.requestCategory === 'material' && s.isDefault)!;
  assert.ok(defaultEr.steps.every((s) => s.allowAdminOverride === false));
  assert.ok(defaultMr.steps.every((s) => s.allowAdminOverride === false));
});

test('applyStepReturnForCorrection and applyRequesterCorrectionResubmit preserve earlier steps and route directly back to returning approver', () => {
  const init = initializeRequestStepsFromWorkflow(sampleWorkflow);
  let req: EmployeeRequest = {
    id: 'req-ret-1',
    requestCode: 'ER-0201',
    companyId: COMPANY_ID,
    category: 'employee',
    requestType: 'leave',
    requesterId: plainEmployee.id,
    requesterName: plainEmployee.name,
    requesterEmployeeId: plainEmployee.employeeId,
    requesterDepartment: plainEmployee.department,
    workflowId: sampleWorkflow.id,
    workflowName: sampleWorkflow.name,
    title: 'Annual Leave',
    description: 'Trip dates',
    priority: 'normal',
    startDate: '2026-06-01',
    endDate: '2026-06-10',
    status: 'pending',
    ...init,
    viewerUids: [plainEmployee.id, supervisorUser.id, hrUser.id, adminUser.id],
    createdAt: new Date(),
  };

  // Step 0 approved by supervisor; advances to Step 1 (HR)
  const step0Approved = applyStepDecision(req, supervisorUser, 'approve', 'Looks good');
  req = { ...req, ...step0Approved };
  assert.equal(req.currentStepIndex, 1);

  // HR cannot return without correction note
  assert.throws(() => applyStepReturnForCorrection(req, hrUser, '   '), /correction instructions/i);
  // Unauthorized user cannot return
  assert.throws(() => applyStepReturnForCorrection(req, supervisorUser, 'Fix dates'), /PERMISSION_DENIED/);

  // HR returns request for correction
  const returned = applyStepReturnForCorrection(req, hrUser, 'Please attach flight ticket and shorten end date');
  assert.equal(returned.status, 'returned');
  assert.equal(returned.currentStepIndex, 1);
  assert.equal(returned.currentStepRole, 'hr_manager');
  assert.equal(returned.steps[0].status, 'approved');
  assert.equal(returned.steps[1].status, 'returned');
  assert.equal(returned.steps[1].note, 'Please attach flight ticket and shorten end date');
  assert.equal(returned.returnReason, 'Please attach flight ticket and shorten end date');

  req = { ...req, ...returned };

  // While returned, approvers cannot approve/reject until requester resubmits
  assert.equal(canUserActOnRequest(req, hrUser), false);
  assert.equal(canUserActOnRequest(req, supervisorUser), false);
  assert.equal(canUserCorrectReturnedRequest(req, plainEmployee), true);
  assert.equal(canUserCorrectReturnedRequest(req, hrUser), false);
  assert.throws(() => applyRequesterCorrectionResubmit(req, hrUser, 'Fixed'), /PERMISSION_DENIED/);

  // Requester edits & resubmits -> goes strictly back to Step 1 (HR), Step 0 stays approved
  const resubmitted = applyRequesterCorrectionResubmit(req, plainEmployee, 'Updated end date to June 5');
  assert.equal(resubmitted.status, 'pending');
  assert.equal(resubmitted.currentStepIndex, 1);
  assert.equal(resubmitted.currentStepTitle, 'HR Verification');
  assert.equal(resubmitted.currentStepRole, 'hr_manager');
  assert.equal(resubmitted.steps[0].status, 'approved');
  assert.equal(resubmitted.steps[1].status, 'pending');
  assert.equal(resubmitted.resubmissionNote, 'Updated end date to June 5');

  req = { ...req, ...resubmitted };
  assert.equal(canUserActOnRequest(req, supervisorUser), false);
  assert.equal(canUserActOnRequest(req, hrUser), true);

  // HR can now approve directly -> completes workflow
  const finalApproved = applyStepDecision(req, hrUser, 'approve', 'Updated dates accepted');
  assert.equal(finalApproved.status, 'approved');
  assert.equal(finalApproved.completedNow, true);
});

test('applyCancellation also allows cancelling a returned request by requester or admin', () => {
  const init = initializeRequestStepsFromWorkflow(sampleWorkflow);
  const req: EmployeeRequest = {
    id: 'req-ret-cancel',
    requestCode: 'ER-0202',
    companyId: COMPANY_ID,
    category: 'employee',
    requestType: 'other',
    requesterId: plainEmployee.id,
    requesterName: plainEmployee.name,
    requesterEmployeeId: plainEmployee.employeeId,
    requesterDepartment: plainEmployee.department,
    workflowId: sampleWorkflow.id,
    workflowName: sampleWorkflow.name,
    title: 'Correction Request',
    description: '',
    priority: 'normal',
    status: 'pending',
    ...init,
    viewerUids: [plainEmployee.id, supervisorUser.id],
    createdAt: new Date(),
  };

  const returned = { ...req, ...applyStepReturnForCorrection(req, supervisorUser, 'Missing details') };
  const cancelled = applyCancellation(returned, plainEmployee.id, false);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.currentStepIndex, -1);
  assert.ok(cancelled.steps.every((s) => s.status === 'skipped'));
});

