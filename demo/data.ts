import type {
  ApprovalWorkflow, AttendanceCorrection, AttendanceRecord, Broadcast, Checklist, ChecklistRun, EmployeeRequest, Holiday, MaterialRequest, Payslip, Project,
  RotaShift, ShiftSchedule, StaffPapers, SubscriptionRecord, User, WorkflowStep, WorkplaceSettings,
} from '../types';
import { initializeRequestStepsFromWorkflow } from '../utils/workflowEngine';
import { addDays, atTime, toYmd, weekStartOf } from '../utils/workday';

export const CID = 'DEMO';
const HOUR = 3600000;
const pad = (n: number) => String(n).padStart(2, '0');

/** A made-up group with a cafe, a shop and a warehouse. Its day always started three hours ago, so there is something to see at any time. */
export function makeDemo(ar: boolean) {
  const L = (en: string, a: string) => (ar ? a : en);
  const now = new Date();
  const today = toYmd(now);
  const company = L('Palm Street (demo)', 'شارع النخيل (تجريبية)');
  const startHour = Math.max(0, now.getHours() - 3);
  const from = `${pad(startHour)}:00`, to = `${pad((startHour + 9) % 24)}:00`;
  // Two days off a week, never today or tomorrow
  const off = [(now.getDay() + 2) % 7, (now.getDay() + 3) % 7];
  const ago = (hours: number) => new Date(now.getTime() - hours * HOUR);
  const later = (days: number) => addDays(today, days);

  const face = (name: string, i: number) => {
    const letters = name.split(' ').map((w) => [...w][0]).slice(0, 2).join(ar ? '\u200c' : '');
    const c = [['#0d213b', '#fff'], ['#ffb52e', '#0d213b'], ['#14b8a6', '#0d213b'], ['#ff8265', '#0d213b'], ['#ccf3ed', '#0d213b'], ['#ffd0a6', '#0d213b']][i % 6];
    return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="${c[0]}"/><text x="40" y="50" font-family="sans-serif" font-size="28" font-weight="600" text-anchor="middle" fill="${c[1]}">${letters}</text></svg>`)}`;
  };
  const people: [string, string, string, number][] = [
    [L('Sara Haddad', 'سارة حداد'), L('Owner', 'المالكة'), L('Office', 'المكتب'), 14000],
    [L('Omar Saleh', 'عمر صالح'), L('Cafe supervisor', 'مشرف المقهى'), L('Cafe', 'المقهى'), 6500],
    [L('Lina Nasser', 'لينا ناصر'), L('Barista', 'باريستا'), L('Cafe', 'المقهى'), 4200],
    [L('Yousef Aziz', 'يوسف عزيز'), L('Barista', 'باريستا'), L('Cafe', 'المقهى'), 4200],
    [L('Maya Khalil', 'مايا خليل'), L('Accountant', 'محاسبة'), L('Office', 'المكتب'), 8000],
    [L('Tariq Fares', 'طارق فارس'), L('Shop assistant', 'بائع'), L('Shop', 'المتجر'), 4500],
    [L('Rana Qasim', 'رنا قاسم'), L('Shop assistant', 'بائعة'), L('Shop', 'المتجر'), 4500],
    [L('Bilal Omari', 'بلال العمري'), L('Driver', 'سائق'), L('Warehouse', 'المستودع'), 4800],
  ];
  const users: User[] = people.map(([name, jobTitle, department, gross], i) => ({
    id: `demo${i}`, email: `person${i + 1}@demo.example`, name, jobTitle, department, employeeId: `EMP-${101 + i}`,
    role: i ? 'employee' : 'admin', workflowRoles: [], activationStatus: 'active', disabled: false, company, companyId: CID, allowedCompanies: [CID],
    grossSalary: gross, basicSalary: Math.round(gross * 0.7), housingAllowance: Math.round(gross * 0.2), otherAllowances: gross - Math.round(gross * 0.7) - Math.round(gross * 0.2),
    standardHours: 0, joiningDate: `${now.getFullYear() - 1 - (i % 3)}-0${1 + i}-01`, avatar: face(name, i), tourDone: true, language: ar ? 'ar' : 'en',
    ...(i === 2 || i === 3 ? { managerId: 'demo1', managerName: people[1][0] } : i ? { managerId: 'demo0', managerName: people[0][0] } : {}),
  }));
  const nameOf = (i: number) => users[i].name;

  const site = { lat: 24.7136, lng: 46.6753 };
  const projects: Project[] = [
    [L('Palm Cafe', 'مقهى النخيل'), [0, 1, 2, 3, 4]], [L('Corner Shop', 'متجر الزاوية'), [5, 6]], [L('Main Warehouse', 'المستودع الرئيسي'), [7]],
  ].map(([name, who], i) => ({
    id: `place${i}`, companyId: CID, name: name as string, geofence: { lat: site.lat + i * 0.02, lng: site.lng, radius: 150, enabled: true },
    assignedUserIds: (who as number[]).map((n) => `demo${n}`),
  }));
  const placeOf = (i: number) => projects.find((p) => p.assignedUserIds.includes(`demo${i}`))!;

  const attendance: AttendanceRecord[] = [];
  const record = (i: number, day: string, minutesLate: number, hours?: number, extra: Partial<AttendanceRecord> = {}) => {
    const checkIn = new Date(atTime(day, from).getTime() + minutesLate * 60000);
    const checkOut = hours ? new Date(checkIn.getTime() + hours * HOUR) : undefined;
    attendance.push({
      id: `att_${day}_${i}`, userId: `demo${i}`, userName: nameOf(i), day, checkIn, checkOut, duration: hours ? hours * 60 : undefined,
      projectId: placeOf(i).id, location: { ...placeOf(i).geofence, accuracy: 8 } as AttendanceRecord['location'], mobilityLogs: [], ...extra,
    });
  };
  for (let d = 1; d <= 62; d++) {
    const day = later(-d);
    if (off.includes(new Date(`${day}T12:00:00`).getDay())) continue;
    for (let i = 1; i < 8; i++) {
      if ((d * 3 + i * 5) % 41 === 7) continue; // now and then someone is away
      const forgot = d === 1 && i === 5;
      record(i, day, (i * 7 + d * 3) % 9, 9 + ((d + i) % 6 === 0 ? 1.5 : 0), forgot ? { autoClosed: true, needsReview: true } : {});
    }
  }
  // Today: three people are in, one of them late. One has not come yet, one is on leave.
  record(2, today, 0); record(5, today, 24); record(7, today, 2);

  const shifts: ShiftSchedule[] = [{
    id: 'day', name: L('Day shift', 'وردية النهار'), startTime: from, endTime: to, unpaidBreakMinutes: 60, crossesMidnight: startHour + 9 >= 24,
    workingDays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].filter((_, i) => !off.includes(i)),
    assignedUserIds: [2, 3, 4, 5, 6, 7].map((n) => `demo${n}`),
  }];

  const rota: RotaShift[] = [];
  const shift = (day: string, start: number, i: number | null, extra: Partial<RotaShift> = {}) => rota.push({
    id: `rota${rota.length}`, companyId: CID, week: weekStartOf(day), day, startTime: `${pad(start)}:00`, endTime: `${pad((start + 8) % 24)}:00`,
    userId: i === null ? null : `demo${i}`, userName: i === null ? null : nameOf(i), projectId: placeOf(i ?? 1).id, projectName: placeOf(i ?? 1).name,
    note: '', status: 'published', offered: false, takenFrom: null, ...extra,
  });
  // Omar starts at the next full hour, so whoever looks around as him can clock in
  const next = new Date(now.getTime() + HOUR);
  shift(toYmd(next), next.getHours(), 1);
  shift(later(1), 7, 1); shift(later(2), 15, 1, { note: L('Stock count', 'جرد المخزون') }); shift(later(4), 7, 1);
  shift(later(1), 15, null, { note: L('Till 2', 'الصندوق 2') }); shift(later(2), 7, 2); shift(later(3), 12, 6, { offered: true });
  shift(later(-1), 7, 2); shift(later(-1), 12, 6); shift(later(3), 7, 3, { status: 'draft' }); shift(later(4), 12, 5, { status: 'draft' });

  const step = (id: string, title: string, requiredRole: WorkflowStep['requiredRole'], n: number): WorkflowStep => ({ id, title, requiredRole, stepOrder: n, allowAdminOverride: true, slaHours: 24 });
  const workflows: ApprovalWorkflow[] = [
    { id: 'wf-people', companyId: CID, name: L('Staff requests', 'طلبات الموظفين'), description: '', requestCategory: 'employee', isDefault: true, active: true, createdAt: ago(9000), steps: [step('a', L('Their manager', 'المدير المباشر'), 'employee_manager', 1), step('b', L('Owner', 'المالكة'), 'admin', 2)] },
    { id: 'wf-items', companyId: CID, name: L('Buying supplies', 'شراء المستلزمات'), description: '', requestCategory: 'material', isDefault: true, active: true, createdAt: ago(9000), steps: [step('a', L('Supervisor', 'المشرف'), 'supervisor', 1), step('b', L('Owner', 'المالكة'), 'admin', 2)] },
  ];
  const base = (n: number, i: number, wf: ApprovalWorkflow, status: 'pending' | 'approved', title: string, hours: number) => {
    const start = initializeRequestStepsFromWorkflow(wf, { requesterManagerId: users[i].managerId, requesterManagerName: users[i].managerName });
    const steps = start.steps.map((s, at) => ({
      ...s, status: status === 'approved' || at === 0 ? ('approved' as const) : ('pending' as const),
      ...(status === 'approved' || at === 0 ? { actorName: at === 0 ? users[i].managerName : nameOf(0), actedAt: ago(hours - 1).toISOString() } : {}),
    }));
    const last = steps[1];
    return {
      id: `demoreq${n}`, companyId: CID, requesterId: users[i].id, requesterName: nameOf(i), requesterEmployeeId: users[i].employeeId, requesterDepartment: users[i].department,
      workflowId: wf.id, workflowName: wf.name, title, description: '', priority: 'normal' as const, projectId: placeOf(i).id, projectName: placeOf(i).name, status, steps, viewerUids: [users[i].id, 'demo0', 'demo1'],
      currentStepIndex: status === 'pending' ? 1 : -1, currentStepTitle: status === 'pending' ? last.title : 'Completed', currentStepRole: status === 'pending' ? last.requiredRole : null,
      currentStepSpecificUserId: null, currentStepAllowAdminOverride: status === 'pending', requestDate: toYmd(ago(hours)), createdAt: ago(hours), completedAt: status === 'approved' ? ago(hours - 1) : undefined,
    };
  };
  const employeeRequests: EmployeeRequest[] = [
    { ...base(1, 4, workflows[0], 'pending', L('Salary letter', 'خطاب تعريف بالراتب'), 3), requestCode: 'REQ-E-0012', category: 'employee', requestType: 'letter_request', leaveCategory: 'salary', description: L('For my bank, please.', 'للبنك من فضلك.') },
    { ...base(2, 5, workflows[0], 'pending', L('Family trip', 'سفر عائلي'), 20), requestCode: 'REQ-E-0011', category: 'employee', requestType: 'leave', leaveCategory: 'annual', startDate: later(9), endDate: later(13) },
    { ...base(3, 6, workflows[0], 'approved', L('Two days off', 'إجازة يومين'), 70), requestCode: 'REQ-E-0010', category: 'employee', requestType: 'leave', leaveCategory: 'annual', startDate: today, endDate: later(1) },
    { ...base(4, 1, workflows[0], 'approved', L('Family visit', 'زيارة عائلية'), 1600), requestCode: 'REQ-E-0004', category: 'employee', requestType: 'leave', leaveCategory: 'annual', startDate: later(-60), endDate: later(-56) },
  ];
  const materialRequests: MaterialRequest[] = [
    {
      ...base(5, 1, workflows[1], 'pending', L('Coffee and cups', 'قهوة وأكواب'), 6), requestCode: 'REQ-M-0007', category: 'material', requestType: 'general', neededByDate: later(5), currency: 'SAR', totalEstimatedCost: 1420,
      items: [{ id: 'i1', name: L('Coffee beans', 'حبوب قهوة'), quantity: 12, unit: 'bag', estimatedUnitCost: 85 }, { id: 'i2', name: L('Paper cups', 'أكواب ورقية'), quantity: 20, unit: 'pack', estimatedUnitCost: 20 }],
    },
  ];

  const papers: StaffPapers[] = [
    [2, { id: later(5), health: later(41) }], [7, { licence: later(24), id: later(190) }], [1, { id: later(52), contract: later(320) }], [5, { passport: later(400), id: later(230) }], [4, { id: later(-2), contract: later(145) }],
  ].map(([i, dates]) => ({ id: `${CID}_demo${i}`, companyId: CID, userId: `demo${i}`, dates: dates as StaffPapers['dates'] }));

  const checklists: Checklist[] = [
    { id: 'open', companyId: CID, title: L('Opening the cafe', 'افتتاح المقهى'), kind: 'opening', projectId: 'place0', projectName: projects[0].name, items: ar ? ['تشغيل الإضاءة والتكييف', 'فحص حرارة الثلاجة', 'عدّ الصندوق', 'فتح الأبواب'] : ['Lights and air conditioning on', 'Check the fridge temperature', 'Count the till', 'Open the doors'] },
    { id: 'close', companyId: CID, title: L('Closing the cafe', 'إغلاق المقهى'), kind: 'closing', projectId: 'place0', projectName: projects[0].name, items: ar ? ['عدّ الصندوق', 'تنظيف الأسطح', 'تشغيل الإنذار وإغلاق الباب'] : ['Count the till', 'Clean the counters', 'Set the alarm and lock up'] },
  ];
  const tick = (i: number, hours: number) => ({ uid: `demo${i}`, name: nameOf(i), at: ago(hours).toISOString() });
  const runs: ChecklistRun[] = [{ id: `open_${today}`, checklistId: 'open', day: today, done: { 0: tick(2, 2.9), 1: tick(2, 2.8), 2: tick(2, 2.5) } }];

  const payslips: Payslip[] = [1, 2, 3].map((back) => {
    const first = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const key = `${first.getFullYear()}-${pad(first.getMonth() + 1)}`;
    const u = users[1], overtime = back === 2 ? 210 : 95;
    return {
      id: `${CID}_${key}_demo1`, companyId: CID, companyName: company, userId: u.id, name: u.name, employeeId: u.employeeId, department: u.department, periodKey: key,
      startDate: `${key}-01`, endDate: toYmd(new Date(first.getFullYear(), first.getMonth() + 1, 0)), currency: 'SAR', basicSalary: u.basicSalary!, housingAllowance: u.housingAllowance!, otherAllowances: u.otherAllowances!,
      grossSalary: u.grossSalary!, prorationAdjustment: 0, overtimePay: overtime, additionalEarnings: 0, reimbursements: 0, attendanceDeduction: 0, fixedDeductions: 0, otherDeductions: 0, netPayable: u.grossSalary! + overtime,
      daysWorked: 22, absentDays: 0, paidLeaveDays: 0, unpaidLeaveDays: 0, workedHours: 176, overtimeHours: back === 2 ? 6 : 3,
    };
  });
  const fixDay = later(-3);
  const fixes: AttendanceCorrection[] = [{
    id: 'fix1', companyId: CID, userId: 'demo3', userName: nameOf(3), attendanceId: null, projectId: 'place0', day: fixDay, checkIn: atTime(fixDay, '08:00'), checkOut: atTime(fixDay, '16:30'),
    reason: L('My phone ran out of battery', 'نفدت بطارية هاتفي'), status: 'pending', createdAt: ago(18),
  }];
  const broadcasts: Broadcast[] = [{ id: 'news', title: L('New menu on Sunday', 'قائمة جديدة يوم الأحد'), message: L('Please taste the new drinks before your shift.', 'يرجى تذوق المشروبات الجديدة قبل دوامكم.'), type: 'info', active: true, createdAt: ago(26) }];
  const holidays: Holiday[] = [{ id: 'hol', date: later(24), name: L('Public holiday', 'عطلة رسمية') }];
  const settings: WorkplaceSettings = { companyId: CID, requireWorkplace: true, annualLeaveDays: 21, summaryHour: 9, summaryTo: { demo0: { email: true, push: false, lang: ar ? 'ar' : 'en' } }, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Riyadh' };
  const subscription = {
    companyId: CID, companyName: company, ownerUid: 'demo0', ownerEmail: users[0].email, planId: 'starter', billingInterval: 'monthly', status: 'active', isInternal: false, maxActiveUsers: 20,
    priceUsd: 0, currency: 'USD', activeUserCount: users.length, createdAt: ago(9000).toISOString(), updatedAt: ago(9).toISOString(),
  } as SubscriptionRecord;
  return { company, site, users, projects, attendance, shifts, rota, workflows, employeeRequests, materialRequests, papers, checklists, runs, payslips, fixes, broadcasts, holidays, settings, subscription };
}
