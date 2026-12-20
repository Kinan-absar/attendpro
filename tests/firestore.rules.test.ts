import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';

const PROJECT_ID = 'teamflow-security-test';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

let testEnv: RulesTestEnvironment;

function makeCtx(
  uid: string,
  extraToken: Record<string, any> = {}
) {
  return testEnv.authenticatedContext(uid, extraToken);
}

function makeBaseRequestPayload(overrides: Record<string, any> = {}) {
  const category = overrides.category || 'employee';
  const companyId = overrides.companyId || 'ABSAR';
  const requesterId = overrides.requesterId || 'empA1';
  const base: Record<string, any> = {
    requestCode: category === 'employee' ? 'ER-0001' : 'MR-0001',
    companyId,
    category,
    requestType: category === 'employee' ? 'leave' : 'site_consumables',
    requesterId,
    requesterName: 'Alice Employee',
    requesterEmployeeId: 'E-101',
    requesterDepartment: 'Operations',
    workflowId: category === 'employee' ? 'wfA_emp' : 'wfA_mat',
    workflowName: category === 'employee' ? 'Standard Employee Approval' : 'Standard Material Requisition',
    title: category === 'employee' ? 'Annual Leave Request' : 'Site Consumables Request',
    description: 'Testing workflow permissions under strict company isolation.',
    priority: 'normal',
    status: 'pending',
    currentStepIndex: 0,
    currentStepTitle: category === 'employee' ? 'HR Approval' : 'Purchase Rep Review',
    currentStepRole: category === 'employee' ? 'hr_manager' : 'purchase_representative',
    currentStepAllowAdminOverride: false,
    steps: [
      {
        id: 'step-1',
        stepOrder: 1,
        title: category === 'employee' ? 'HR Approval' : 'Purchase Rep Review',
        requiredRole: category === 'employee' ? 'hr_manager' : 'purchase_representative',
        allowAdminOverride: false,
        status: 'pending',
      },
    ],
    viewerUids: [requesterId, 'hrA', 'adminA'],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (category === 'employee') {
    base.startDate = '2026-12-20';
    base.endDate = '2026-12-22';
  } else {
    base.items = [{ name: 'Cement Bags', quantity: 10, unit: 'bag', estimatedUnitCost: 20 }];
    base.totalEstimatedCost = 200;
  }

  return { ...base, ...overrides };
}

async function seedFixture() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const checkInTime = Timestamp.fromDate(new Date('2026-12-10T05:00:00.000Z'));
    const checkOutTime = Timestamp.fromDate(new Date('2026-12-10T13:00:00.000Z'));

    // Companies
    await setDoc(doc(db, 'companies', 'ABSAR'), {
      id: 'ABSAR',
      name: 'Absar Alomran Co.',
      ownerId: 'adminA',
      employeeCount: 4,
    });
    await setDoc(doc(db, 'companies', 'ABSAR2'), {
      id: 'ABSAR2',
      name: 'Absar Subsidiary',
      ownerId: 'adminA',
      employeeCount: 1,
    });
    await setDoc(doc(db, 'companies', 'COMPB'), {
      id: 'COMPB',
      name: 'Company B LLC',
      ownerId: 'adminB',
      employeeCount: 2,
    });

    // Users — Company A (ABSAR) — non-sensitive directory docs
    await setDoc(doc(db, 'users', 'adminA'), {
      email: 'admin-a@absar.test',
      name: 'Admin A',
      role: 'admin',
      workflowRoles: ['admin'],
      disabled: false,
      activationStatus: 'active',
      companyId: 'ABSAR',
      allowedCompanies: ['ABSAR'],
    });
    await setDoc(doc(db, 'users', 'empA1'), {
      email: 'emp-a1@absar.test',
      name: 'Alice A',
      role: 'employee',
      workflowRoles: [],
      disabled: false,
      activationStatus: 'active',
      companyId: 'ABSAR',
      // Legacy unmigrated field used specifically to verify admin deleteField() cleanup
      grossSalary: 6000,
    });
    await setDoc(doc(db, 'users', 'hrA'), {
      email: 'hr-a@absar.test',
      name: 'Hana HR',
      role: 'employee',
      workflowRoles: ['hr_manager'],
      disabled: false,
      activationStatus: 'active',
      companyId: 'ABSAR',
    });
    await setDoc(doc(db, 'users', 'procA'), {
      email: 'proc-a@absar.test',
      name: 'Omar Procurement',
      role: 'employee',
      workflowRoles: ['purchase_representative'],
      disabled: false,
      activationStatus: 'active',
      companyId: 'ABSAR',
    });
    await setDoc(doc(db, 'users', 'pendingA'), {
      email: 'pending-a@absar.test',
      name: 'Pending User',
      role: 'employee',
      workflowRoles: [],
      disabled: true,
      activationStatus: 'pending',
      companyId: 'ABSAR',
    });
    await setDoc(doc(db, 'users', 'disabledAdminA'), {
      email: 'disabled-admin@absar.test',
      name: 'Suspended Admin',
      role: 'admin',
      workflowRoles: ['admin'],
      disabled: true,
      activationStatus: 'suspended',
      companyId: 'ABSAR',
    });

    // Users — Company B (COMPB)
    await setDoc(doc(db, 'users', 'adminB'), {
      email: 'admin-b@compb.test',
      name: 'Admin B',
      role: 'admin',
      workflowRoles: ['admin'],
      disabled: false,
      activationStatus: 'active',
      companyId: 'COMPB',
    });
    await setDoc(doc(db, 'users', 'empB1'), {
      email: 'emp-b1@compb.test',
      name: 'Bob B',
      role: 'employee',
      workflowRoles: [],
      disabled: false,
      activationStatus: 'active',
      companyId: 'COMPB',
    });

    // Protected employee_private documents (salary, IBAN, Iqama, banking, personal HR)
    await setDoc(doc(db, 'employee_private', 'adminA'), {
      userId: 'adminA',
      companyId: 'ABSAR',
      grossSalary: 15000,
    });
    await setDoc(doc(db, 'employee_private', 'empA1'), {
      userId: 'empA1',
      companyId: 'ABSAR',
      grossSalary: 6000,
      basicSalary: 4000,
      housingAllowance: 1500,
      otherAllowances: 500,
      fixedDeductions: 400,
      standardHours: 240,
      disableOvertime: false,
      disableDeductions: false,
      ibanNumber: 'SA1111111111111111111111',
      iqamaNumber: '2000000001',
      bankCode: 'RJHI',
      mobileNumber: '+966500000001',
      joiningDate: '2024-01-15',
      isOnLeave: false,
    });
    await setDoc(doc(db, 'employee_private', 'hrA'), {
      userId: 'hrA',
      companyId: 'ABSAR',
      grossSalary: 9000,
      ibanNumber: 'SA9999999999999999999999',
      iqamaNumber: '2000000099',
    });
    await setDoc(doc(db, 'employee_private', 'empB1'), {
      userId: 'empB1',
      companyId: 'COMPB',
      grossSalary: 7000,
      ibanNumber: 'SA2222222222222222222222',
      iqamaNumber: '2000000002',
    });

    // Legacy user lacking companyId
    await setDoc(doc(db, 'users', 'legacyNoCompany'), {
      email: 'legacy@old.test',
      name: 'Legacy User',
      role: 'employee',
      disabled: false,
      activationStatus: 'active',
    });

    // Attendance
    await setDoc(doc(db, 'attendance', 'attA_open'), {
      userId: 'empA1',
      userName: 'Alice A',
      companyId: 'ABSAR',
      checkIn: checkInTime,
      checkOut: null,
      projectId: 'projA',
      location: { lat: 24.7136, lng: 46.6753 },
      needsReview: false,
    });
    await setDoc(doc(db, 'attendance', 'attA_closed'), {
      userId: 'empA1',
      userName: 'Alice A',
      companyId: 'ABSAR',
      checkIn: checkInTime,
      checkOut: checkOutTime,
      duration: 480,
      projectId: 'projA',
      needsReview: false,
    });
    await setDoc(doc(db, 'attendance', 'attB_open'), {
      userId: 'empB1',
      userName: 'Bob B',
      companyId: 'COMPB',
      checkIn: checkInTime,
      checkOut: null,
      projectId: 'projB',
      needsReview: false,
    });
    await setDoc(doc(db, 'attendance', 'att_legacy_missing_cid'), {
      userId: 'empA1',
      checkIn: checkInTime,
      checkOut: null,
    });

    // Projects
    await setDoc(doc(db, 'projects', 'projA'), {
      companyId: 'ABSAR',
      name: 'Project Alpha',
      geofence: { lat: 24.7136, lng: 46.6753, radius: 200, enabled: true },
      assignedUserIds: ['empA1'],
    });
    await setDoc(doc(db, 'projects', 'projB'), {
      companyId: 'COMPB',
      name: 'Project Beta',
      geofence: { lat: 21.4858, lng: 39.1925, radius: 200, enabled: true },
      assignedUserIds: ['empB1'],
    });
    await setDoc(doc(db, 'projects', 'proj_legacy_missing_cid'), {
      name: 'Legacy Project',
      geofence: { lat: 0, lng: 0, radius: 100, enabled: false },
      assignedUserIds: [],
    });

    // Shifts, Settings, Holidays, Broadcasts, Payroll Adjustments
    await setDoc(doc(db, 'shifts', 'shiftA'), { companyId: 'ABSAR', name: 'Day Shift', assignedUserIds: ['empA1'] });
    await setDoc(doc(db, 'shifts', 'shiftB'), { companyId: 'COMPB', name: 'Night Shift', assignedUserIds: ['empB1'] });

    await setDoc(doc(db, 'settings', 'config_ABSAR'), { companyId: 'ABSAR', standardHours: 240 });
    await setDoc(doc(db, 'settings', 'config_COMPB'), { companyId: 'COMPB', standardHours: 200 });

    await setDoc(doc(db, 'holidays', 'holA'), { companyId: 'ABSAR', name: 'Founding Day', date: '2026-02-22' });
    await setDoc(doc(db, 'holidays', 'holB'), { companyId: 'COMPB', name: 'Company B Offsite', date: '2026-03-01' });

    await setDoc(doc(db, 'broadcasts', 'bcA'), { companyId: 'ABSAR', title: 'Welcome A', active: true });
    await setDoc(doc(db, 'broadcasts', 'bcB'), { companyId: 'COMPB', title: 'Secret B', active: true });

    await setDoc(doc(db, 'payroll_adjustments', '2026-December-empA1'), {
      companyId: 'ABSAR',
      year: 2026,
      month: 'December',
      userId: 'empA1',
      otherDeductions: 100,
      reimbursements: 50,
      absentDays: 0,
    });
    await setDoc(doc(db, 'payroll_adjustments', '2026-December-empB1'), {
      companyId: 'COMPB',
      year: 2026,
      month: 'December',
      userId: 'empB1',
      otherDeductions: 500,
      reimbursements: 0,
      absentDays: 2,
    });

    // Workflows
    await setDoc(doc(db, 'approval_workflows', 'wfA_emp'), {
      companyId: 'ABSAR',
      name: 'Standard Employee Approval',
      requestCategory: 'employee',
      isDefault: true,
      active: true,
      steps: [{ id: 's1', stepOrder: 1, title: 'HR Approval', requiredRole: 'hr_manager', allowAdminOverride: false }],
      createdAt: checkInTime,
      updatedAt: checkInTime,
    });
    await setDoc(doc(db, 'approval_workflows', 'wfB_emp'), {
      companyId: 'COMPB',
      name: 'Company B Workflow',
      requestCategory: 'employee',
      isDefault: true,
      active: true,
      steps: [{ id: 's1', stepOrder: 1, title: 'Admin Approval', requiredRole: 'admin', allowAdminOverride: true }],
      createdAt: checkInTime,
      updatedAt: checkInTime,
    });

    // Requests
    await setDoc(doc(db, 'employee_requests', 'reqA1'), {
      ...makeBaseRequestPayload({ companyId: 'ABSAR', requesterId: 'empA1' }),
      createdAt: checkInTime,
      updatedAt: checkInTime,
    });
    await setDoc(doc(db, 'employee_requests', 'reqB1'), {
      ...makeBaseRequestPayload({ companyId: 'COMPB', requesterId: 'empB1', viewerUids: ['empB1', 'adminB'] }),
      createdAt: checkInTime,
      updatedAt: checkInTime,
    });
    await setDoc(doc(db, 'material_requests', 'mreqA1'), {
      ...makeBaseRequestPayload({ category: 'material', companyId: 'ABSAR', requesterId: 'empA1', viewerUids: ['empA1', 'procA', 'adminA'] }),
      createdAt: checkInTime,
      updatedAt: checkInTime,
    });
    await setDoc(doc(db, 'material_requests', 'mreqB1'), {
      ...makeBaseRequestPayload({ category: 'material', companyId: 'COMPB', requesterId: 'empB1', viewerUids: ['empB1', 'adminB'] }),
      createdAt: checkInTime,
      updatedAt: checkInTime,
    });

    // Push subscriptions
    await setDoc(doc(db, 'push_subscriptions', 'empA1_sub1'), {
      userId: 'empA1',
      companyId: 'ABSAR',
      endpoint: 'https://fcm.googleapis.com/fcm/send/tokenA',
      p256dh: 'p256dh_key_value_A_123456',
      auth: 'auth_key_A',
      enabled: true,
      createdAt: checkInTime,
      updatedAt: checkInTime,
    });
    await setDoc(doc(db, 'push_subscriptions', 'hrA_sub1'), {
      userId: 'hrA',
      companyId: 'ABSAR',
      endpoint: 'https://fcm.googleapis.com/fcm/send/tokenHR',
      p256dh: 'p256dh_key_value_HR_123456',
      auth: 'auth_key_HR',
      enabled: true,
      createdAt: checkInTime,
      updatedAt: checkInTime,
    });
    await setDoc(doc(db, 'push_subscriptions', 'empB1_sub1'), {
      userId: 'empB1',
      companyId: 'COMPB',
      endpoint: 'https://fcm.googleapis.com/fcm/send/tokenB',
      p256dh: 'p256dh_key_value_B_123456',
      auth: 'auth_key_B',
      enabled: true,
      createdAt: checkInTime,
      updatedAt: checkInTime,
    });

    // Notifications
    await setDoc(doc(db, 'notifications', 'notifA'), {
      companyId: 'ABSAR',
      recipientUid: 'empA1',
      senderUid: 'hrA',
      senderName: 'Hana HR',
      type: 'request_approved',
      title: 'Approved',
      message: 'Your request was approved.',
      requestId: 'reqA1',
      requestCode: 'ER-0001',
      requestCategory: 'employee',
      link: '/requests?tab=employee&id=reqA1',
      read: false,
      createdAt: checkInTime,
    });
    await setDoc(doc(db, 'notifications', 'notifB'), {
      companyId: 'COMPB',
      recipientUid: 'empB1',
      senderUid: 'adminB',
      senderName: 'Admin B',
      type: 'request_approved',
      title: 'Approved B',
      message: 'Company B notification.',
      requestId: 'reqB1',
      requestCode: 'ER-0001',
      requestCategory: 'employee',
      link: '/requests?tab=employee&id=reqB1',
      read: false,
      createdAt: checkInTime,
    });

    // Sequences
    await setDoc(doc(db, 'request_sequences', 'ABSAR_employee'), {
      companyId: 'ABSAR',
      category: 'employee',
      lastNumber: 1,
      updatedAt: checkInTime,
    });
  });
}

describe('TeamFlow Firestore Security & Company Isolation', () => {
  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync(RULES_PATH, 'utf8'),
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await seedFixture();
  });

  after(async () => {
    await testEnv.cleanup();
  });

  // 1. Company A cannot read Company B's employee information
  it('1. Blocks Company A (employee & admin) from reading Company B users', async () => {
    const empA = makeCtx('empA1', { email: 'emp-a1@absar.test' }).firestore();
    const adminA = makeCtx('adminA', { email: 'admin-a@absar.test' }).firestore();

    await assertFails(getDoc(doc(empA, 'users', 'empB1')));
    await assertFails(getDoc(doc(adminA, 'users', 'empB1')));
    await assertFails(getDocs(collection(empA, 'users')));
    await assertFails(getDocs(query(collection(adminA, 'users'), where('companyId', '==', 'COMPB'))));

    // Pending user can only read own profile and own-company admins, not other employees or Company B
    const pendingA = makeCtx('pendingA', { email: 'pending-a@absar.test' }).firestore();
    await assertSucceeds(getDoc(doc(pendingA, 'users', 'pendingA')));
    await assertSucceeds(getDocs(query(collection(pendingA, 'users'), where('companyId', '==', 'ABSAR'), where('role', '==', 'admin'))));
    await assertFails(getDoc(doc(pendingA, 'users', 'empA1')));
    await assertFails(getDocs(query(collection(pendingA, 'users'), where('companyId', '==', 'ABSAR'))));
  });

  // 2. Company A cannot read or modify Company B's attendance records
  it('2. Blocks Company A from reading, creating, updating, or deleting Company B attendance', async () => {
    const empA = makeCtx('empA1', { email: 'emp-a1@absar.test' }).firestore();
    const adminA = makeCtx('adminA', { email: 'admin-a@absar.test' }).firestore();

    await assertFails(getDoc(doc(empA, 'attendance', 'attB_open')));
    await assertFails(getDoc(doc(adminA, 'attendance', 'attB_open')));
    await assertFails(getDocs(collection(empA, 'attendance')));
    await assertFails(getDocs(query(collection(adminA, 'attendance'), where('companyId', '==', 'COMPB'))));

    await assertFails(updateDoc(doc(empA, 'attendance', 'attB_open'), { checkOut: serverTimestamp(), autoClosed: false }));
    await assertFails(updateDoc(doc(adminA, 'attendance', 'attB_open'), { checkOut: serverTimestamp(), needsReview: false }));
    await assertFails(deleteDoc(doc(adminA, 'attendance', 'attB_open')));
  });

  // 3. Employee cannot grant themselves administrator privileges or manipulate protected fields
  it('3. Blocks employee privilege escalation on signup and update', async () => {
    const empA = makeCtx('empA1', { email: 'emp-a1@absar.test' }).firestore();
    const pendingA = makeCtx('pendingA', { email: 'pending-a@absar.test' }).firestore();

    await assertFails(updateDoc(doc(empA, 'users', 'empA1'), { role: 'admin' }));
    await assertFails(updateDoc(doc(empA, 'users', 'empA1'), { workflowRoles: ['ceo'] }));
    await assertFails(updateDoc(doc(empA, 'users', 'empA1'), { disabled: true }));
    await assertFails(updateDoc(doc(empA, 'users', 'empA1'), { activationStatus: 'suspended' }));
    await assertFails(updateDoc(doc(pendingA, 'users', 'pendingA'), { disabled: false }));
    await assertFails(updateDoc(doc(pendingA, 'users', 'pendingA'), { activationStatus: 'active' }));
    await assertFails(updateDoc(doc(empA, 'users', 'empA1'), { companyId: 'COMPB' }));
    await assertFails(updateDoc(doc(empA, 'users', 'empA1'), { allowedCompanies: ['ABSAR', 'COMPB'] }));
    await assertFails(updateDoc(doc(empA, 'users', 'empA1'), { basicSalary: 99999 }));
    await assertFails(updateDoc(doc(empA, 'users', 'empA1'), { grossSalary: 99999 }));
    await assertFails(updateDoc(doc(empA, 'users', 'empA1'), { managerId: 'adminA' }));

    // Sensitive fields blocked on users/{id} self-update
    await assertFails(updateDoc(doc(empA, 'users', 'empA1'), { ibanNumber: 'SA3333333333333333333333' }));

    // Safe self-profile update succeeds on non-sensitive users/{id}
    await assertSucceeds(updateDoc(doc(empA, 'users', 'empA1'), { name: 'Alice Updated' }));

    // Spoofed email, admin role, or sensitive salary on users/{id} signup blocked
    const newUser = makeCtx('newU1', { email: 'new@absar.test' }).firestore();
    await assertFails(setDoc(doc(newUser, 'users', 'newU1'), {
      email: 'new@absar.test',
      name: 'Sneaky Admin',
      role: 'admin',
      disabled: false,
      activationStatus: 'active',
      companyId: 'ABSAR',
    }));
    await assertFails(setDoc(doc(newUser, 'users', 'newU1'), {
      email: 'spoofed@absar.test',
      name: 'Spoofed Email',
      role: 'employee',
      disabled: true,
      activationStatus: 'pending',
      companyId: 'ABSAR',
    }));
    await assertFails(setDoc(doc(newUser, 'users', 'newU1'), {
      email: 'new@absar.test',
      name: 'Legacy Salary On Public Doc',
      role: 'employee',
      disabled: true,
      activationStatus: 'pending',
      companyId: 'ABSAR',
      grossSalary: 0,
    }));
    // Valid pending signup succeeds (public doc + zero-salary employee_private doc)
    await assertSucceeds(setDoc(doc(newUser, 'users', 'newU1'), {
      email: 'new@absar.test',
      name: 'Legit Employee',
      role: 'employee',
      disabled: true,
      activationStatus: 'pending',
      companyId: 'ABSAR',
    }));
    await assertSucceeds(setDoc(doc(newUser, 'employee_private', 'newU1'), {
      userId: 'newU1',
      companyId: 'ABSAR',
      grossSalary: 0,
      standardHours: 8,
      disableOvertime: true,
      disableDeductions: false,
      isOnLeave: false,
      updatedAt: serverTimestamp(),
    }));
  });

  // 4. Employee cannot create attendance for another employee or another company
  it('4. Blocks creating attendance for another user or company', async () => {
    const empA = makeCtx('empA1', { email: 'emp-a1@absar.test' }).firestore();

    await assertFails(setDoc(doc(empA, 'attendance', 'forged1'), {
      userId: 'hrA',
      userName: 'Hana HR',
      companyId: 'ABSAR',
      checkIn: serverTimestamp(),
      checkOut: null,
      needsReview: false,
    }));
    await assertFails(setDoc(doc(empA, 'attendance', 'forged2'), {
      userId: 'empA1',
      userName: 'Alice A',
      companyId: 'COMPB',
      checkIn: serverTimestamp(),
      checkOut: null,
      needsReview: false,
    }));

    // Legitimate own check-in succeeds
    await assertSucceeds(setDoc(doc(empA, 'attendance', 'ownCheckIn1'), {
      userId: 'empA1',
      userName: 'Alice A',
      companyId: 'ABSAR',
      checkIn: serverTimestamp(),
      checkOut: null,
      projectId: 'projA',
      location: { lat: 24.7136, lng: 46.6753 },
      needsReview: false,
    }));
  });

  // 5. Employee cannot modify protected attendance fields
  it('5. Blocks employees from modifying userId, companyId, checkIn, or closed attendance records', async () => {
    const empA = makeCtx('empA1', { email: 'emp-a1@absar.test' }).firestore();

    await assertFails(updateDoc(doc(empA, 'attendance', 'attA_open'), {
      userId: 'hrA',
      checkOut: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(empA, 'attendance', 'attA_open'), {
      companyId: 'COMPB',
      checkOut: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(empA, 'attendance', 'attA_open'), {
      checkIn: Timestamp.fromDate(new Date('2026-12-10T01:00:00.000Z')),
      checkOut: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(empA, 'attendance', 'attA_closed'), {
      checkOut: serverTimestamp(),
      duration: 999,
    }));

    // Legitimate check-out succeeds
    await assertSucceeds(updateDoc(doc(empA, 'attendance', 'attA_open'), {
      checkOut: serverTimestamp(),
      duration: 480,
      needsReview: false,
      autoClosed: false,
    }));
  });

  it('5b. Allows employee stale auto-closure on own open record only', async () => {
    const empA = makeCtx('empA1', { email: 'emp-a1@absar.test' }).firestore();
    await assertSucceeds(updateDoc(doc(empA, 'attendance', 'attA_open'), {
      checkOut: Timestamp.fromDate(new Date('2026-12-10T20:59:59.000Z')),
      duration: 959,
      autoClosed: true,
      needsReview: true,
    }));
  });

  // 6. Company administrators retain legitimate management permissions
  it('6. Allows company admins to manage their own company records and blocks suspended admins', async () => {
    const adminA = makeCtx('adminA', { email: 'admin-a@absar.test' }).firestore();
    const suspendedAdmin = makeCtx('disabledAdminA', { email: 'disabled-admin@absar.test' }).firestore();

    // Own company management succeeds
    await assertSucceeds(getDocs(query(collection(adminA, 'users'), where('companyId', '==', 'ABSAR'))));
    await assertSucceeds(getDocs(query(collection(adminA, 'attendance'), where('companyId', '==', 'ABSAR'))));
    await assertSucceeds(updateDoc(doc(adminA, 'attendance', 'attA_open'), {
      checkIn: Timestamp.fromDate(new Date('2026-12-10T06:00:00.000Z')),
      checkOut: Timestamp.fromDate(new Date('2026-12-10T14:00:00.000Z')),
      duration: 480,
      needsReview: false,
    }));
    await assertSucceeds(setDoc(doc(adminA, 'shifts', 'shiftA2'), { companyId: 'ABSAR', name: 'Evening', assignedUserIds: [] }));
    await assertSucceeds(setDoc(doc(adminA, 'holidays', 'holA2'), { companyId: 'ABSAR', name: 'Eid', date: '2027-03-10' }));
    await assertSucceeds(setDoc(doc(adminA, 'broadcasts', 'bcA2'), { companyId: 'ABSAR', title: 'Notice', active: true }));
    await assertSucceeds(setDoc(doc(adminA, 'settings', 'config_ABSAR'), { companyId: 'ABSAR', standardHours: 220 }));
    await assertSucceeds(setDoc(doc(adminA, 'payroll_adjustments', '2026-December-hrA'), {
      companyId: 'ABSAR',
      year: 2026,
      month: 'December',
      userId: 'hrA',
      otherDeductions: 0,
      reimbursements: 250,
      absentDays: 0,
    }));
    await assertSucceeds(getDocs(query(collection(adminA, 'payroll_adjustments'), where('companyId', '==', 'ABSAR'), where('year', '==', 2026))));
    await assertSucceeds(deleteDoc(doc(adminA, 'attendance', 'attA_closed')));

    // Cross-company admin operations blocked across every collection
    await assertFails(getDoc(doc(adminA, 'shifts', 'shiftB')));
    await assertFails(updateDoc(doc(adminA, 'shifts', 'shiftB'), { name: 'Hacked' }));
    await assertFails(getDoc(doc(adminA, 'settings', 'config_COMPB')));
    await assertFails(setDoc(doc(adminA, 'settings', 'config_COMPB'), { companyId: 'COMPB', standardHours: 1 }));
    await assertFails(getDoc(doc(adminA, 'holidays', 'holB')));
    await assertFails(getDoc(doc(adminA, 'broadcasts', 'bcB')));
    await assertFails(getDoc(doc(adminA, 'payroll_adjustments', '2026-December-empB1')));
    await assertFails(getDocs(query(collection(adminA, 'payroll_adjustments'), where('companyId', '==', 'COMPB'))));
    await assertFails(getDoc(doc(adminA, 'projects', 'projB')));
    await assertFails(deleteDoc(doc(adminA, 'projects', 'projB')));

    // Suspended admin blocked
    await assertFails(getDocs(query(collection(suspendedAdmin, 'users'), where('companyId', '==', 'ABSAR'))));
    await assertFails(updateDoc(doc(suspendedAdmin, 'users', 'empA1'), { disabled: true }));
    await assertFails(deleteDoc(doc(suspendedAdmin, 'attendance', 'attA_open')));
  });

  // 7. Authorized multi-company switching works correctly
  it('7. Allows verified owner admin to link and switch owned company only', async () => {
    const adminA = makeCtx('adminA', { email: 'admin-a@absar.test' }).firestore();

    // Linking a company NOT owned by adminA is blocked
    await assertFails(updateDoc(doc(adminA, 'users', 'adminA'), {
      allowedCompanies: ['ABSAR', 'COMPB'],
      lastLinkedCompanyId: 'COMPB',
    }));

    // Linking an owned company succeeds
    await assertSucceeds(updateDoc(doc(adminA, 'users', 'adminA'), {
      allowedCompanies: ['ABSAR', 'ABSAR2'],
      lastLinkedCompanyId: 'ABSAR2',
    }));

    // Switching to the authorized company succeeds
    await assertSucceeds(updateDoc(doc(adminA, 'users', 'adminA'), {
      companyId: 'ABSAR2',
      company: 'Absar Subsidiary',
    }));

    // Switching directly to Company B (unowned) is blocked
    await assertFails(updateDoc(doc(adminA, 'users', 'adminA'), {
      companyId: 'COMPB',
      company: 'Company B LLC',
    }));
  });

  // 8. Super Admin access remains functional; spoofed unverified email rejected
  it('8. Allows verified Super Admin access and rejects unverified email spoofing', async () => {
    const superAdmin = makeCtx('superUid', { email: 'kinan88m@gmail.com', email_verified: true }).firestore();
    const fakeSuper = makeCtx('fakeUid', { email: 'kinan88m@gmail.com', email_verified: false }).firestore();

    await assertSucceeds(getDocs(collection(superAdmin, 'users')));
    await assertSucceeds(getDocs(collection(superAdmin, 'attendance')));
    await assertSucceeds(getDocs(collection(superAdmin, 'companies')));
    await assertSucceeds(getDoc(doc(superAdmin, 'users', 'legacyNoCompany')));
    await assertSucceeds(getDoc(doc(superAdmin, 'projects', 'proj_legacy_missing_cid')));

    await assertFails(getDocs(collection(fakeSuper, 'users')));
    await assertFails(getDocs(collection(fakeSuper, 'companies')));
    await assertFails(getDoc(doc(fakeSuper, 'attendance', 'attA_open')));
  });

  // 9. Existing employee requests, return-for-correction, resubmission, and approval workflows continue working
  it('9. Preserves employee & material request workflows and blocks cross-company access/notifications', async () => {
    const empA = makeCtx('empA1', { email: 'emp-a1@absar.test' }).firestore();
    const hrA = makeCtx('hrA', { email: 'hr-a@absar.test' }).firestore();
    const procA = makeCtx('procA', { email: 'proc-a@absar.test' }).firestore();
    const pendingA = makeCtx('pendingA', { email: 'pending-a@absar.test' }).firestore();

    // Employee creates own employee request
    await assertSucceeds(setDoc(doc(empA, 'employee_requests', 'reqA_new'), makeBaseRequestPayload()));

    // Employee cannot create request for Company B
    await assertFails(setDoc(doc(empA, 'employee_requests', 'reqB_forged'), makeBaseRequestPayload({ companyId: 'COMPB' })));

    // HR returns request for correction
    await assertSucceeds(updateDoc(doc(hrA, 'employee_requests', 'reqA1'), {
      status: 'returned',
      returnReason: 'Please clarify leave dates.',
      returnedByUid: 'hrA',
      returnedByName: 'Hana HR',
      returnedAt: new Date().toISOString(),
      steps: [{
        id: 'step-1',
        stepOrder: 1,
        title: 'HR Approval',
        requiredRole: 'hr_manager',
        allowAdminOverride: false,
        status: 'returned',
        actorUid: 'hrA',
        actorName: 'Hana HR',
        note: 'Please clarify leave dates.',
      }],
      updatedAt: serverTimestamp(),
    }));

    // Requester corrects and resubmits returned request back to HR
    await assertSucceeds(updateDoc(doc(empA, 'employee_requests', 'reqA1'), {
      title: 'Annual Leave Request (Updated)',
      status: 'pending',
      resubmissionNote: 'Dates confirmed.',
      resubmittedAt: new Date().toISOString(),
      steps: [{
        id: 'step-1',
        stepOrder: 1,
        title: 'HR Approval',
        requiredRole: 'hr_manager',
        allowAdminOverride: false,
        status: 'pending',
        note: 'Dates confirmed.',
      }],
      updatedAt: serverTimestamp(),
    }));

    // HR approves final step
    await assertSucceeds(updateDoc(doc(hrA, 'employee_requests', 'reqA1'), {
      status: 'approved',
      currentStepIndex: -1,
      currentStepTitle: 'Completed',
      currentStepRole: null,
      currentStepSpecificUserId: null,
      currentStepAllowAdminOverride: false,
      steps: [{
        id: 'step-1',
        stepOrder: 1,
        title: 'HR Approval',
        requiredRole: 'hr_manager',
        allowAdminOverride: false,
        status: 'approved',
        actorUid: 'hrA',
        actorName: 'Hana HR',
      }],
      completedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));

    // Purchase rep can read same-company material requests and upload quotations, NOT Company B's
    await assertSucceeds(getDoc(doc(procA, 'material_requests', 'mreqA1')));
    await assertSucceeds(updateDoc(doc(procA, 'material_requests', 'mreqA1'), {
      quotations: [{ supplier: 'Vendor A', amount: 180 }],
      updatedAt: serverTimestamp(),
    }));
    await assertFails(getDoc(doc(procA, 'material_requests', 'mreqB1')));
    await assertFails(updateDoc(doc(procA, 'material_requests', 'mreqB1'), {
      quotations: [{ supplier: 'Sneaky Vendor', amount: 1 }],
      updatedAt: serverTimestamp(),
    }));

    // Cross-company notification spam blocked; same-company notification allowed
    await assertFails(setDoc(doc(empA, 'notifications', 'spamB'), {
      companyId: 'ABSAR',
      recipientUid: 'empB1',
      senderUid: 'empA1',
      senderName: 'Alice A',
      type: 'approval_needed',
      title: 'Spam',
      message: 'Cross company spam',
      requestId: 'reqA1',
      requestCode: 'ER-0001',
      requestCategory: 'employee',
      link: '/requests?tab=employee&id=reqA1',
      read: false,
      createdAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(empA, 'notifications', 'okA'), {
      companyId: 'ABSAR',
      recipientUid: 'hrA',
      senderUid: 'empA1',
      senderName: 'Alice A',
      type: 'approval_needed',
      title: 'Review Needed',
      message: 'Please review ER-0001.',
      requestId: 'reqA1',
      requestCode: 'ER-0001',
      requestCategory: 'employee',
      link: '/requests?tab=employee&id=reqA1',
      read: false,
      createdAt: serverTimestamp(),
    }));

    // Pending user can notify own-company admin for activation, NOT regular employee or Company B
    await assertSucceeds(setDoc(doc(pendingA, 'notifications', 'actA'), {
      companyId: 'ABSAR',
      recipientUid: 'adminA',
      senderUid: 'pendingA',
      senderName: 'Pending User',
      type: 'account_activation_needed',
      title: 'Activation Needed',
      message: 'Please activate my account.',
      requestId: 'pendingA',
      requestCode: 'ACT-001',
      requestCategory: 'employee',
      link: '/admin/users?activate=pendingA',
      read: false,
      createdAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(pendingA, 'notifications', 'actBad'), {
      companyId: 'ABSAR',
      recipientUid: 'empA1',
      senderUid: 'pendingA',
      senderName: 'Pending User',
      type: 'account_activation_needed',
      title: 'Activation Needed',
      message: 'Not an admin.',
      requestId: 'pendingA',
      requestCode: 'ACT-001',
      requestCategory: 'employee',
      link: '/admin/users?activate=pendingA',
      read: false,
      createdAt: serverTimestamp(),
    }));
  });

  // 10. Unauthorized collection queries rejected; legitimate company-scoped queries succeed
  it('10. Rejects unscoped/legacy queries and allows properly company-scoped queries', async () => {
    const unauth = testEnv.unauthenticatedContext().firestore();
    const empA = makeCtx('empA1', { email: 'emp-a1@absar.test' }).firestore();

    // Unauthenticated: can verify single company by ID, CANNOT list all companies or read any other collection
    await assertSucceeds(getDoc(doc(unauth, 'companies', 'ABSAR')));
    await assertFails(getDocs(collection(unauth, 'companies')));
    await assertFails(getDocs(collection(unauth, 'users')));
    await assertFails(getDocs(collection(unauth, 'attendance')));

    // Legacy docs without companyId are NOT readable by non-super-admins
    await assertFails(getDoc(doc(empA, 'projects', 'proj_legacy_missing_cid')));
    await assertFails(getDoc(doc(empA, 'attendance', 'att_legacy_missing_cid')));

    // Unscoped collection queries rejected
    await assertFails(getDocs(collection(empA, 'projects')));
    await assertFails(getDocs(collection(empA, 'shifts')));
    await assertFails(getDocs(collection(empA, 'holidays')));
    await assertFails(getDocs(collection(empA, 'broadcasts')));
    await assertFails(getDocs(collection(empA, 'approval_workflows')));
    await assertFails(getDocs(query(collection(empA, 'attendance'), where('userId', '==', 'empA1'))));
    await assertFails(getDocs(collection(empA, 'push_subscriptions')));

    // Legitimate company-scoped queries succeed
    await assertSucceeds(getDocs(query(collection(empA, 'users'), where('companyId', '==', 'ABSAR'))));
    await assertSucceeds(getDocs(query(collection(empA, 'attendance'), where('companyId', '==', 'ABSAR'), where('userId', '==', 'empA1'))));
    await assertSucceeds(getDocs(query(collection(empA, 'projects'), where('companyId', '==', 'ABSAR'))));
    await assertSucceeds(getDocs(query(collection(empA, 'shifts'), where('companyId', '==', 'ABSAR'))));
    await assertSucceeds(getDocs(query(collection(empA, 'holidays'), where('companyId', '==', 'ABSAR'))));
    await assertSucceeds(getDocs(query(collection(empA, 'broadcasts'), where('companyId', '==', 'ABSAR'), where('active', '==', true))));
    await assertSucceeds(getDocs(query(collection(empA, 'approval_workflows'), where('companyId', '==', 'ABSAR'))));
    await assertSucceeds(getDocs(query(collection(empA, 'employee_requests'), where('companyId', '==', 'ABSAR'), where('requesterId', '==', 'empA1'))));
    await assertSucceeds(getDocs(query(collection(empA, 'employee_requests'), where('companyId', '==', 'ABSAR'), where('viewerUids', 'array-contains', 'empA1'))));
    await assertSucceeds(getDocs(query(collection(empA, 'notifications'), where('companyId', '==', 'ABSAR'), where('recipientUid', '==', 'empA1'))));
    await assertSucceeds(getDocs(query(collection(empA, 'push_subscriptions'), where('userId', '==', 'empA1'))));
    await assertFails(getDocs(query(collection(empA, 'push_subscriptions'), where('companyId', '==', 'ABSAR'))));
    await assertSucceeds(getDoc(doc(empA, 'settings', 'config_ABSAR')));
    await assertSucceeds(getDoc(doc(empA, 'request_sequences', 'ABSAR_employee')));
    await assertFails(getDoc(doc(empA, 'request_sequences', 'COMPB_employee')));
    await assertFails(getDocs(query(collection(empA, 'push_subscriptions'), where('companyId', '==', 'COMPB'))));
  });

  // 11. Sensitive employee fields separated into employee_private
  it('11. Isolates salary, IBAN, Iqama, banking & HR fields inside employee_private', async () => {
    const empA = makeCtx('empA1', { email: 'emp-a1@absar.test' }).firestore();
    const procA = makeCtx('procA', { email: 'proc-a@absar.test' }).firestore();
    const adminA = makeCtx('adminA', { email: 'admin-a@absar.test' }).firestore();
    const suspendedAdmin = makeCtx('disabledAdminA', { email: 'disabled-admin@absar.test' }).firestore();
    const superAdmin = makeCtx('superUid', { email: 'kinan88m@gmail.com', email_verified: true }).firestore();

    // Employee can read own private doc & update ONLY self-service banking fields
    await assertSucceeds(getDoc(doc(empA, 'employee_private', 'empA1')));
    await assertSucceeds(updateDoc(doc(empA, 'employee_private', 'empA1'), {
      iqamaNumber: '2000000011',
      bankCode: 'INMA',
      ibanNumber: 'SA5555555555555555555555',
      updatedAt: serverTimestamp(),
    }));

    // Employee CANNOT read colleague's or another company's private doc
    await assertFails(getDoc(doc(empA, 'employee_private', 'hrA')));
    await assertFails(getDoc(doc(empA, 'employee_private', 'empB1')));

    // Employee CANNOT list employee_private (even scoped to own company or own userId)
    await assertFails(getDocs(collection(empA, 'employee_private')));
    await assertFails(getDocs(query(collection(empA, 'employee_private'), where('companyId', '==', 'ABSAR'))));
    await assertFails(getDocs(query(collection(empA, 'employee_private'), where('userId', '==', 'empA1'))));

    // Employee CANNOT modify salary, allowances, hours, overtime, deductions, mobile, joiningDate, leave, or companyId
    await assertFails(updateDoc(doc(empA, 'employee_private', 'empA1'), { grossSalary: 99999 }));
    await assertFails(updateDoc(doc(empA, 'employee_private', 'empA1'), { basicSalary: 99999 }));
    await assertFails(updateDoc(doc(empA, 'employee_private', 'empA1'), { housingAllowance: 5000 }));
    await assertFails(updateDoc(doc(empA, 'employee_private', 'empA1'), { fixedDeductions: 0 }));
    await assertFails(updateDoc(doc(empA, 'employee_private', 'empA1'), { standardHours: 10 }));
    await assertFails(updateDoc(doc(empA, 'employee_private', 'empA1'), { disableOvertime: true }));
    await assertFails(updateDoc(doc(empA, 'employee_private', 'empA1'), { disableDeductions: true }));
    await assertFails(updateDoc(doc(empA, 'employee_private', 'empA1'), { mobileNumber: '+966599999999' }));
    await assertFails(updateDoc(doc(empA, 'employee_private', 'empA1'), { joiningDate: '2020-01-01' }));
    await assertFails(updateDoc(doc(empA, 'employee_private', 'empA1'), { isOnLeave: true }));
    await assertFails(updateDoc(doc(empA, 'employee_private', 'empA1'), { companyId: 'COMPB' }));

    // Active employee without existing private doc may self-create banking-only doc (NO salary fields)
    await assertSucceeds(getDoc(doc(procA, 'employee_private', 'procA')));
    await assertFails(setDoc(doc(procA, 'employee_private', 'procA'), {
      userId: 'procA',
      companyId: 'ABSAR',
      grossSalary: 50000,
      ibanNumber: 'SA4444444444444444444444',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(procA, 'employee_private', 'procA'), {
      userId: 'procA',
      companyId: 'ABSAR',
      ibanNumber: 'SA4444444444444444444444',
      bankCode: 'RJHI',
      iqamaNumber: '2000000077',
      updatedAt: serverTimestamp(),
    }));

    // Admin A manages Company A employee_private, CANNOT access Company B employee_private
    await assertSucceeds(getDocs(query(collection(adminA, 'employee_private'), where('companyId', '==', 'ABSAR'))));
    await assertSucceeds(updateDoc(doc(adminA, 'employee_private', 'empA1'), {
      grossSalary: 6500,
      basicSalary: 4500,
      overtimeEligible: true,
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(adminA, 'employee_private', 'empA1'), {
      overtimeEligible: false,
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(adminA, 'employee_private', 'empA1'), {
      overtimeEligible: null,
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(adminA, 'employee_private', 'empA1'), {
      overtimeEligible: 'yes',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(empA, 'employee_private', 'empA1'), {
      overtimeEligible: true,
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(adminA, 'users', 'empA1'), {
      overtimeEligible: true,
    }));
    await assertFails(getDoc(doc(adminA, 'employee_private', 'empB1')));
    await assertFails(getDocs(query(collection(adminA, 'employee_private'), where('companyId', '==', 'COMPB'))));
    await assertFails(updateDoc(doc(adminA, 'employee_private', 'empB1'), { grossSalary: 1 }));
    await assertFails(deleteDoc(doc(adminA, 'employee_private', 'empB1')));

    // Admin A CANNOT create employee_private under a Company B UID or an arbitrary nonexistent UID
    await assertFails(setDoc(doc(adminA, 'employee_private', 'empB1'), {
      userId: 'empB1',
      companyId: 'ABSAR',
      grossSalary: 1000,
      updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(adminA, 'employee_private', 'arbitraryGhostUid'), {
      userId: 'arbitraryGhostUid',
      companyId: 'ABSAR',
      grossSalary: 1000,
      updatedAt: serverTimestamp(),
    }));

    // Admin A CAN create employee_private for a new employee AFTER users/{uid} exists with companyId ABSAR
    await assertSucceeds(setDoc(doc(adminA, 'users', 'newEmpA9'), {
      name: 'New Absar Hire',
      email: 'new-emp-a9@absar.test',
      employeeId: 'A999',
      department: 'Field',
      role: 'employee',
      disabled: false,
      activationStatus: 'active',
      companyId: 'ABSAR',
    }));
    await assertSucceeds(setDoc(doc(adminA, 'employee_private', 'newEmpA9'), {
      userId: 'newEmpA9',
      companyId: 'ABSAR',
      grossSalary: 5000,
      updatedAt: serverTimestamp(),
    }));

    // Admin CANNOT add/modify sensitive fields on users/{id}, but CAN delete legacy sensitive fields
    await assertFails(updateDoc(doc(adminA, 'users', 'empA1'), { grossSalary: 9999 }));
    await assertFails(updateDoc(doc(adminA, 'users', 'hrA'), { ibanNumber: 'SA0000000000000000000000' }));
    await assertSucceeds(updateDoc(doc(adminA, 'users', 'empA1'), { grossSalary: deleteField() }));

    // Suspended admin blocked; verified Super Admin allowed
    await assertFails(getDoc(doc(suspendedAdmin, 'employee_private', 'empA1')));
    await assertFails(getDocs(query(collection(suspendedAdmin, 'employee_private'), where('companyId', '==', 'ABSAR'))));
    await assertSucceeds(getDocs(collection(superAdmin, 'employee_private')));
  });

  // 12. Push subscriptions restricted strictly to owner (+ Super Admin)
  it('12. Blocks employees and other users from reading colleagues push_subscriptions keys', async () => {
    const empA = makeCtx('empA1', { email: 'emp-a1@absar.test' }).firestore();
    const adminA = makeCtx('adminA', { email: 'admin-a@absar.test' }).firestore();
    const superAdmin = makeCtx('superUid', { email: 'kinan88m@gmail.com', email_verified: true }).firestore();

    // Owner can read own subscription doc and list own subscriptions
    await assertSucceeds(getDoc(doc(empA, 'push_subscriptions', 'empA1_sub1')));
    await assertSucceeds(getDocs(query(collection(empA, 'push_subscriptions'), where('userId', '==', 'empA1'))));

    // Employee CANNOT read colleague's subscription keys (even in same company) or list by companyId
    await assertFails(getDoc(doc(empA, 'push_subscriptions', 'hrA_sub1')));
    await assertFails(getDoc(doc(empA, 'push_subscriptions', 'empB1_sub1')));
    await assertFails(getDocs(query(collection(empA, 'push_subscriptions'), where('userId', '==', 'hrA'))));
    await assertFails(getDocs(query(collection(empA, 'push_subscriptions'), where('companyId', '==', 'ABSAR'))));

    // Even company admin cannot read another employee's push keys directly from client SDK
    await assertFails(getDoc(doc(adminA, 'push_subscriptions', 'empA1_sub1')));
    await assertFails(getDoc(doc(adminA, 'push_subscriptions', 'hrA_sub1')));
    await assertFails(getDocs(query(collection(adminA, 'push_subscriptions'), where('companyId', '==', 'ABSAR'))));

    // Verified Super Admin allowed
    await assertSucceeds(getDocs(collection(superAdmin, 'push_subscriptions')));
  });

  // 13. Commercial SaaS billing collections & company creation lockdown
  it('13. Protects SaaS billing collections and blocks client-side commercial company creation', async () => {
    const empA = makeCtx('empA1', { email: 'emp-a1@absar.test' }).firestore();
    const adminA = makeCtx('adminA', { email: 'admin-a@absar.test' }).firestore();
    const superAdmin = makeCtx('superUid', { email: 'kinan88m@gmail.com', email_verified: true }).firestore();

    // Direct commercial company creation via client SDK MUST fail for regular users and admins
    await assertFails(setDoc(doc(empA, 'companies', 'ROGUECO'), { id: 'ROGUECO', name: 'Rogue Co', ownerId: 'empA1' }));
    await assertFails(setDoc(doc(adminA, 'companies', 'ROGUECO'), { id: 'ROGUECO', name: 'Rogue Co', ownerId: 'adminA' }));
    await assertSucceeds(setDoc(doc(superAdmin, 'companies', 'PLATFORMCO'), { id: 'PLATFORMCO', name: 'Platform Co', ownerId: 'superUid' }));

    // Company admins cannot tamper with billing metadata on companies/{id}
    await assertFails(updateDoc(doc(adminA, 'companies', 'ABSAR'), { maxActiveUsers: 999999 }));
    await assertFails(updateDoc(doc(adminA, 'companies', 'ABSAR'), { subscriptionStatus: 'active' }));
    await assertFails(updateDoc(doc(adminA, 'companies', 'ABSAR'), { isInternal: true }));

    // Zero client reads/writes on server-only SaaS collections
    await assertFails(getDoc(doc(adminA, 'checkout_intents', 'ci_123')));
    await assertFails(setDoc(doc(adminA, 'checkout_intents', 'ci_123'), { status: 'paid_verified' }));
    await assertFails(getDoc(doc(adminA, 'paypal_webhook_events', 'evt_1')));
    await assertFails(setDoc(doc(adminA, 'paypal_webhook_events', 'evt_1'), { processingStatus: 'processed' }));
    await assertFails(getDoc(doc(adminA, 'billing_audit_logs', 'log_1')));
    await assertFails(setDoc(doc(adminA, 'billing_audit_logs', 'log_1'), { action: 'spoofed' }));

    // Zero client writes on subscriptions and billing_transactions
    await assertFails(setDoc(doc(adminA, 'subscriptions', 'ABSAR'), { companyId: 'ABSAR', status: 'internal', maxActiveUsers: 999999 }));
    await assertFails(setDoc(doc(adminA, 'billing_transactions', 'tx_1'), { companyId: 'ABSAR', amountUsd: 0 }));

    // Cross-company admin cannot read another company's subscription or billing transactions
    await assertFails(getDoc(doc(adminA, 'subscriptions', 'COMPB')));
    await assertFails(getDocs(query(collection(adminA, 'billing_transactions'), where('companyId', '==', 'COMPB'))));
  });

  // 14. Subscription expiration enforcement & direct client seat-bypass lockdown
  it('14. Enforces server-controlled subscription expiration timestamps and blocks commercial direct active-user writes', async () => {
    const adminB = makeCtx('adminB', { email: 'admin-b@compb.test' }).firestore();
    const empB = makeCtx('empB1', { email: 'emp-b1@compb.test' }).firestore();
    const adminA = makeCtx('adminA', { email: 'admin-a@absar.test' }).firestore();
    const pastTs = Timestamp.fromDate(new Date('2020-01-01T00:00:00.000Z'));
    const futureTs = Timestamp.fromDate(new Date('2035-01-01T00:00:00.000Z'));

    // Missing subscription doc for commercial COMPB -> operational write DENIED
    await assertFails(setDoc(doc(adminB, 'shifts', 'shiftB_nosub'), { companyId: 'COMPB', name: 'Blocked Shift' }));

    // Expired grace_period -> DENIED
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'subscriptions', 'COMPB'), {
        companyId: 'COMPB',
        status: 'grace_period',
        isInternal: false,
        gracePeriodEndTs: pastTs,
      });
    });
    await assertFails(setDoc(doc(adminB, 'shifts', 'shiftB_exp_grace'), { companyId: 'COMPB', name: 'Expired Grace' }));

    // Active grace_period -> ALLOWED
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'subscriptions', 'COMPB'), {
        companyId: 'COMPB',
        status: 'grace_period',
        isInternal: false,
        gracePeriodEndTs: futureTs,
      });
    });
    await assertSucceeds(setDoc(doc(adminB, 'shifts', 'shiftB_ok_grace'), { companyId: 'COMPB', name: 'Valid Grace' }));

    // Expired cancelled -> DENIED; future cancelled paidThroughTs -> ALLOWED
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'subscriptions', 'COMPB'), {
        companyId: 'COMPB',
        status: 'cancelled',
        isInternal: false,
        paidThroughTs: pastTs,
      });
    });
    await assertFails(setDoc(doc(empB, 'attendance', 'attB_blocked'), {
      userId: 'empB1',
      companyId: 'COMPB',
      checkIn: serverTimestamp(),
      checkOut: null,
    }));

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'subscriptions', 'COMPB'), {
        companyId: 'COMPB',
        status: 'cancelled',
        isInternal: false,
        paidThroughTs: futureTs,
      });
    });
    await assertSucceeds(setDoc(doc(empB, 'attendance', 'attB_allowed'), {
      userId: 'empB1',
      companyId: 'COMPB',
      checkIn: serverTimestamp(),
      checkOut: null,
    }));

    // Commercial adminB CANNOT directly create an active user or activate a pending user via client SDK
    await assertFails(setDoc(doc(adminB, 'users', 'directActiveB'), {
      name: 'Bypass Seat',
      email: 'bypass@compb.test',
      employeeId: 'B99',
      department: 'Ops',
      role: 'employee',
      disabled: false,
      activationStatus: 'active',
      companyId: 'COMPB',
    }));
    await assertSucceeds(setDoc(doc(adminB, 'users', 'pendingByAdminB'), {
      name: 'Pending Hire',
      email: 'pending-b@compb.test',
      employeeId: 'B100',
      department: 'Ops',
      role: 'employee',
      disabled: true,
      activationStatus: 'pending',
      companyId: 'COMPB',
    }));
    await assertFails(updateDoc(doc(adminB, 'users', 'pendingByAdminB'), {
      disabled: false,
      activationStatus: 'active',
    }));

    // Read-only access & internal ABSAR writes remain unaffected
    await assertSucceeds(getDoc(doc(adminB, 'subscriptions', 'COMPB')));
    await assertSucceeds(setDoc(doc(adminA, 'shifts', 'shiftA_internal_ok'), { companyId: 'ABSAR', name: 'ABSAR Shift' }));
  });

  // 15. Newly provisioned SaaS workspace (TFCO-DH06UW), company_memberships & multi-company isolation
  it('15. Authorizes multi-company owner on TFCO-DH06UW without escalating role in Company A', async () => {
    const futureTs = Timestamp.fromMillis(Date.now() + 30 * 86_400_000);
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      // Owner is a regular employee in Company A (ABSAR) who purchased TFCO-DH06UW
      await setDoc(doc(db, 'companies', 'TFCO-DH06UW'), {
        id: 'TFCO-DH06UW',
        name: 'TFCO Sandbox Co',
        ownerId: 'empA1',
        subscriptionStatus: 'active',
        planId: 'starter',
      });
      await setDoc(doc(db, 'subscriptions', 'TFCO-DH06UW'), {
        companyId: 'TFCO-DH06UW',
        status: 'active',
        isInternal: false,
        paidThroughTs: futureTs,
      });
      await setDoc(doc(db, 'company_memberships', 'TFCO-DH06UW_empA1'), {
        id: 'TFCO-DH06UW_empA1',
        companyId: 'TFCO-DH06UW',
        userId: 'empA1',
        role: 'admin',
        status: 'active',
        isOwner: true,
        workflowRoles: ['admin', 'hr_manager', 'finance_manager', 'ceo'],
      });
    });

    const ownerCtx = makeCtx('empA1', { email: 'emp-a1@absar.test' }).firestore();
    const otherAdmin = makeCtx('adminB', { email: 'admin-b@compb.test' }).firestore();

    // Membership reads/writes: self allowed, cross-company denied, client write denied
    await assertSucceeds(getDoc(doc(ownerCtx, 'company_memberships', 'TFCO-DH06UW_empA1')));
    await assertSucceeds(getDocs(query(collection(ownerCtx, 'company_memberships'), where('userId', '==', 'empA1'))));
    await assertFails(getDoc(doc(otherAdmin, 'company_memberships', 'TFCO-DH06UW_empA1')));
    await assertFails(setDoc(doc(ownerCtx, 'company_memberships', 'ABSAR_empA1'), {
      id: 'ABSAR_empA1',
      companyId: 'ABSAR',
      userId: 'empA1',
      role: 'admin',
      status: 'active',
    }));

    // Owner can read empty operational collections in TFCO-DH06UW
    await assertSucceeds(getDocs(query(collection(ownerCtx, 'users'), where('companyId', '==', 'TFCO-DH06UW'))));
    await assertSucceeds(getDocs(query(collection(ownerCtx, 'attendance'), where('companyId', '==', 'TFCO-DH06UW'))));
    await assertSucceeds(getDocs(query(collection(ownerCtx, 'approval_workflows'), where('companyId', '==', 'TFCO-DH06UW'))));
    await assertSucceeds(getDocs(query(collection(ownerCtx, 'employee_requests'), where('companyId', '==', 'TFCO-DH06UW'))));
    await assertSucceeds(getDocs(query(collection(ownerCtx, 'material_requests'), where('companyId', '==', 'TFCO-DH06UW'))));
    await assertSucceeds(getDoc(doc(ownerCtx, 'settings', 'config_TFCO-DH06UW')));
    await assertSucceeds(getDoc(doc(ownerCtx, 'request_sequences', 'TFCO-DH06UW_employee')));

    // Owner can save settings and initialize/edit workflows in TFCO-DH06UW
    await assertSucceeds(setDoc(doc(ownerCtx, 'settings', 'config_TFCO-DH06UW'), {
      companyId: 'TFCO-DH06UW',
      standardHours: 240,
      reportFromDate: '',
      reportToDate: '',
    }));
    await assertSucceeds(setDoc(doc(ownerCtx, 'approval_workflows', 'wf_tfco_1'), {
      companyId: 'TFCO-DH06UW',
      name: 'Standard Approval',
      requestCategory: 'employee',
      isDefault: true,
      active: true,
      steps: [{ id: 's1', stepOrder: 1, title: 'Admin Approval', requiredRole: 'admin', allowAdminOverride: true }],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));

    // Owner MUST still be strictly an ordinary employee in ABSAR (Company A)!
    await assertFails(getDoc(doc(ownerCtx, 'employee_private', 'empA2')));
    await assertFails(getDocs(collection(ownerCtx, 'employee_private')));
    await assertFails(setDoc(doc(ownerCtx, 'settings', 'config_ABSAR'), { companyId: 'ABSAR', standardHours: 100 }));
    await assertFails(setDoc(doc(ownerCtx, 'shifts', 'shift_hijack_absar'), { companyId: 'ABSAR', name: 'Hijack' }));
  });

  // 16. Newly purchased, first-company owner: every admin page's empty query must
  // work, while an unrelated company must stay entirely inaccessible.
  it('16. Lets a first-time paid SaaS owner read their own empty company and manage workflows', async () => {
    const cid = 'TFCO-NEWOWNER';
    const uid = 'firstTimeOwner';
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'companies', cid), {
        id: cid,
        name: 'Paid Test Company',
        ownerId: uid,
        employeeCount: 1,
      });
      await setDoc(doc(db, 'subscriptions', cid), {
        companyId: cid,
        planId: 'growth',
        status: 'active',
        isInternal: false,
        paidThroughTs: Timestamp.fromDate(new Date('2035-01-01T00:00:00.000Z')),
      });
      await setDoc(doc(db, 'users', uid), {
        email: 'paid-owner@example.test',
        name: 'First-time Owner',
        role: 'admin',
        workflowRoles: ['admin', 'hr_manager', 'finance_manager', 'ceo'],
        disabled: false,
        activationStatus: 'active',
        companyId: cid,
        allowedCompanies: [cid],
      });
      await setDoc(doc(db, 'company_memberships', `${cid}_${uid}`), {
        id: `${cid}_${uid}`,
        companyId: cid,
        userId: uid,
        role: 'admin',
        status: 'active',
        isOwner: true,
      });
    });

    const ownDb = makeCtx(uid, { email: 'paid-owner@example.test' }).firestore();
    const otherDb = makeCtx('adminB', { email: 'admin-b@compb.test' }).firestore();
    for (const name of [
      'users', 'attendance', 'projects', 'shifts', 'holidays',
      'approval_workflows', 'employee_requests', 'material_requests',
      'payroll_adjustments', 'broadcasts',
    ]) {
      await assertSucceeds(getDocs(query(collection(ownDb, name), where('companyId', '==', cid))));
      await assertFails(getDocs(query(collection(otherDb, name), where('companyId', '==', cid))));
    }
    // Notifications intentionally require recipientUid filtering, even for admins.
    await assertSucceeds(getDocs(query(
      collection(ownDb, 'notifications'),
      where('companyId', '==', cid),
      where('recipientUid', '==', uid),
    )));
    await assertFails(getDocs(query(collection(otherDb, 'notifications'), where('companyId', '==', cid))));
    await assertSucceeds(getDoc(doc(ownDb, 'subscriptions', cid)));
    await assertSucceeds(getDoc(doc(ownDb, 'settings', `config_${cid}`)));
    await assertSucceeds(setDoc(doc(ownDb, 'settings', `config_${cid}`), {
      companyId: cid,
      standardHours: 240,
      reportFromDate: '',
      reportToDate: '',
    }));
    await assertSucceeds(setDoc(doc(ownDb, 'approval_workflows', 'paid_workflow'), {
      companyId: cid,
      name: 'Owner Approval',
      requestCategory: 'both',
      isDefault: true,
      active: true,
      steps: [{ id: 'step1', stepOrder: 1, title: 'Manager Review', requiredRole: 'admin', allowAdminOverride: true }],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    await assertFails(getDoc(doc(otherDb, 'users', uid)));
    await assertFails(getDoc(doc(otherDb, 'subscriptions', cid)));
  });

  // 17. Payroll period locks on adjustments, server-only period snapshots, and restricted audit logs
  it('17. Locks payroll_adjustments on finalized periods (canonical + legacy) and blocks direct client payroll_periods writes', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'payroll_periods', 'COMPA_2026-06'), {
        id: 'COMPA_2026-06',
        companyId: 'COMPA',
        periodKey: '2026-06',
        period: { periodKey: '2026-06', startDate: '2026-06-01', endDate: '2026-06-30' },
        status: 'finalized',
        policyVersion: 1,
        policySnapshot: { currency: 'USD' },
        totals: { totalNetPayable: 1000 },
        employees: [],
      });
      await setDoc(doc(db, 'payroll_periods', 'COMPA_2026-05'), {
        id: 'COMPA_2026-05',
        companyId: 'COMPA',
        periodKey: '2026-05',
        period: { periodKey: '2026-05', startDate: '2026-05-01', endDate: '2026-05-31' },
        status: 'reopened',
        policyVersion: 1,
        policySnapshot: { currency: 'USD' },
        totals: { totalNetPayable: 1000 },
        employees: [],
      });
      await setDoc(doc(db, 'payroll_adjustments', 'COMPA_2026-06_empA1'), {
        companyId: 'COMPA',
        periodKey: '2026-06',
        year: 2026,
        month: 'June',
        userId: 'empA1',
        otherDeductions: 0,
      });
      await setDoc(doc(db, 'payroll_adjustments', 'legacy_2026_June_empA2'), {
        companyId: 'COMPA',
        year: 2026,
        month: 'June',
        userId: 'empA2',
        otherDeductions: 0,
      });
    });

    const adminADb = makeCtx('adminA', { email: 'admin-a@compa.test' }).firestore();
    const adminBDb = makeCtx('adminB', { email: 'admin-b@compb.test' }).firestore();
    const empADb = makeCtx('empA1', { email: 'emp-a1@compa.test' }).firestore();

    // Direct client writes on payroll_periods MUST fail even for own company admin
    await assertFails(setDoc(doc(adminADb, 'payroll_periods', 'COMPA_2026-07'), {
      companyId: 'COMPA',
      periodKey: '2026-07',
      period: {},
      status: 'finalized',
      policyVersion: 1,
      policySnapshot: {},
      totals: { totalNetPayable: 999999 },
      employees: [],
    }));
    await assertFails(updateDoc(doc(adminADb, 'payroll_periods', 'COMPA_2026-06'), { status: 'reopened' }));
    await assertFails(deleteDoc(doc(adminADb, 'payroll_periods', 'COMPA_2026-06')));

    // Finalized canonical adjustment cannot be created, updated, or deleted
    await assertFails(setDoc(doc(adminADb, 'payroll_adjustments', 'COMPA_2026-06_empA3'), {
      companyId: 'COMPA',
      periodKey: '2026-06',
      year: 2026,
      month: 'June',
      userId: 'empA3',
    }));
    await assertFails(updateDoc(doc(adminADb, 'payroll_adjustments', 'COMPA_2026-06_empA1'), { otherDeductions: 500 }));
    await assertFails(deleteDoc(doc(adminADb, 'payroll_adjustments', 'COMPA_2026-06_empA1')));

    // Finalized legacy adjustment (no periodKey, year+month only) is also blocked!
    await assertFails(updateDoc(doc(adminADb, 'payroll_adjustments', 'legacy_2026_June_empA2'), { otherDeductions: 250 }));
    await assertFails(deleteDoc(doc(adminADb, 'payroll_adjustments', 'legacy_2026_June_empA2')));

    // Reopened/unfinalized adjustment allowed for own company admin, blocked for cross-company & employee
    await assertSucceeds(setDoc(doc(adminADb, 'payroll_adjustments', 'COMPA_2026-05_empA1'), {
      companyId: 'COMPA',
      periodKey: '2026-05',
      year: 2026,
      month: 'May',
      userId: 'empA1',
      otherDeductions: 50,
    }));
    await assertFails(setDoc(doc(adminBDb, 'payroll_adjustments', 'COMPA_2026-05_empA9'), {
      companyId: 'COMPA',
      periodKey: '2026-05',
      year: 2026,
      month: 'May',
      userId: 'empA9',
    }));
    await assertFails(setDoc(doc(empADb, 'payroll_adjustments', 'COMPA_2026-05_empA1'), {
      companyId: 'COMPA',
      periodKey: '2026-05',
      year: 2026,
      month: 'May',
      userId: 'empA1',
    }));

    // Client cannot move a reopened adjustment into a finalized period
    await assertFails(updateDoc(doc(adminADb, 'payroll_adjustments', 'COMPA_2026-05_empA1'), {
      periodKey: '2026-06',
      month: 'June',
    }));

    // Audit logs: client cannot forge period_finalized/period_reopened, can create adjustment_saved
    await assertFails(setDoc(doc(adminADb, 'payroll_audit_logs', 'fake_fin'), {
      companyId: 'COMPA',
      action: 'period_finalized',
      actorUid: 'adminA',
      actorName: 'Admin A',
      summary: 'Forged',
      details: {},
      createdAt: new Date().toISOString(),
    }));
    await assertFails(setDoc(doc(adminADb, 'payroll_audit_logs', 'fake_reopen'), {
      companyId: 'COMPA',
      action: 'period_reopened',
      actorUid: 'adminA',
      actorName: 'Admin A',
      summary: 'Forged',
      details: {},
      createdAt: new Date().toISOString(),
    }));
    await assertSucceeds(setDoc(doc(adminADb, 'payroll_audit_logs', 'valid_adj'), {
      companyId: 'COMPA',
      action: 'adjustment_saved',
      actorUid: 'adminA',
      actorName: 'Admin A',
      summary: 'Updated adjustment',
      details: {},
      createdAt: new Date().toISOString(),
    }));
  });

});
