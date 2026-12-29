import type { AppNotification, CompanyLetterhead, EmployeeRequest, MaterialRequest, Project, StaffLetter, User } from '../types';
import { dataService } from '../services/dataService';
import { saasApi } from '../services/saasApi';
import { teamService } from '../services/teamService';
import { getFallbackPayrollPolicyForCompany } from '../utils/payrollPeriod';
import { buildDecisionNotifications, buildNewRequestNotifications, buildReturnForCorrectionNotifications, type NotificationDispatchPlan } from '../utils/notificationEngine';
import { splitUserFields } from '../utils/employeePrivateSync';
import { addDays, toYmd, weekStartOf } from '../utils/workday';
import { isYmd } from '../utils/staffPapers';
import {
  applyRequesterCorrectionResubmit, applyStepDecision, applyStepReturnForCorrection, calculateMaterialTotalCost, canUserActOnRequest, computeViewerUids, initializeRequestStepsFromWorkflow, purchasingHandlersOf,
} from '../utils/workflowEngine';
import { CID, makeDemo } from './data';

export type DemoRole = 'owner' | 'staff';
type AnyRequest = EmployeeRequest | MaterialRequest;

/** Replaces every function of a service. One that the demo does not cover says so, and never reaches the real one. */
function replaceAll<T extends object>(service: T, demo: Partial<T>, refuse: () => never) {
  const names = new Set<string>();
  for (let p = Object.getPrototypeOf(service); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) Object.getOwnPropertyNames(p).forEach((n) => names.add(n));
  names.delete('constructor');
  for (const n of names) Object.defineProperty(service, n, { value: async () => refuse(), configurable: true, writable: true });
  for (const [n, value] of Object.entries(demo)) Object.defineProperty(service, n, { value, configurable: true, writable: true });
}

export function installDemo(ar: boolean, role: DemoRole) {
  const L = (en: string, a: string) => (ar ? a : en);
  const d = makeDemo(ar);
  let me: User = d.users[role === 'owner' ? 0 : 1];
  let letterhead: CompanyLetterhead = {
    nameEn: 'Palm Street (demo)', nameAr: 'شارع النخيل (تجريبية)', details: L('12 Palm Street, Riyadh', '12 شارع النخيل، الرياض'), signerName: d.users[0].name, signerTitle: d.users[0].jobTitle || '',
    logo: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#0f766e"/><path d="M32 54V30M32 30c-4-10-13-12-19-8 7 0 13 3 19 8Zm0 0c4-10 13-12 19-8-7 0-13 3-19 8Zm0 0c-3-9 0-16 0-20 0 4 3 11 0 20Z" stroke="#ffd0a6" stroke-width="4" fill="#ffd0a6" stroke-linejoin="round"/></svg>')}`,
  };
  const letters: StaffLetter[] = [];
  const notices: AppNotification[] = [];
  let count = 100;
  const id = (p: string) => `${p}${++count}`;
  const copy = <T,>(list: T[]) => list.map((x) => ({ ...x }));
  const refuse = (): never => { throw new Error(L('This part is switched off in the demo. It works in your own company.', 'هذا الجزء متوقف في النسخة التجريبية، ويعمل في شركتك.')); };

  // ── People who watch for changes ──
  const watching = new Set<() => void>();
  const changed = () => setTimeout(() => watching.forEach((f) => f()), 0);
  const watch = (f: () => void) => { watching.add(f); setTimeout(() => { if (watching.has(f)) f(); }, 0); return () => { watching.delete(f); }; };
  const tell = (plans: NotificationDispatchPlan[]) => {
    for (const p of plans) for (const r of p.recipients) {
      if (r.uid === me.id) continue;
      notices.unshift({ id: id('note'), companyId: CID, recipientUid: r.uid, senderUid: me.id, senderName: me.name, type: p.type, title: p.title, message: p.message, requestId: p.requestId, requestCode: p.requestCode, requestCategory: p.requestCategory, link: p.link, read: false, createdAt: new Date() });
    }
    changed();
  };
  const listOf = (category: string) => (category === 'employee' ? d.employeeRequests : d.materialRequests) as AnyRequest[];
  const requestIn = (category: string, rid: string) => {
    const list = listOf(category), at = list.findIndex((r) => r.id === rid);
    if (at < 0) throw new Error('Request record was not found.');
    return { list, at, now: list[at] };
  };
  const visible = <T extends AnyRequest>(list: T[]) => copy(me.role === 'admin' ? list : list.filter((r) => r.requesterId === me.id || r.viewerUids.includes(me.id)));
  const start = (category: 'employee' | 'material', workflowId: string, projectId?: string) => {
    const wf = d.workflows.find((w) => w.id === workflowId) || d.workflows.find((w) => w.requestCategory === category)!;
    const steps = initializeRequestStepsFromWorkflow(wf, { requesterManagerId: me.managerId, requesterManagerName: me.managerName });
    return {
      id: id('demoreq'), companyId: CID, requestCode: `REQ-${category === 'employee' ? 'E' : 'M'}-${String(count).padStart(4, '0')}`, requesterId: me.id, requesterName: me.name, requesterEmployeeId: me.employeeId, requesterDepartment: me.department,
      workflowId: wf.id, workflowName: wf.name, projectId, projectName: d.projects.find((p) => p.id === projectId)?.name, status: 'pending' as const, ...steps,
      viewerUids: computeViewerUids(me.id, steps.steps, d.users, category), ...(category === 'material' ? { purchasing: purchasingHandlersOf(wf.steps) } : {}), createdAt: new Date(),
    };
  };
  const put = <T extends { id: string }>(list: T[], item: T) => { const at = list.findIndex((x) => x.id === item.id); if (at < 0) list.unshift(item); else list[at] = { ...list[at], ...item }; changed(); };
  const drop = (list: { id: string }[], rid: string) => { const at = list.findIndex((x) => x.id === rid); if (at >= 0) list.splice(at, 1); changed(); };
  const policy = { ...getFallbackPayrollPolicyForCompany(CID), isConfigured: true, currency: 'SAR' };
  const done = async () => {};

  replaceAll(dataService as any, {
    initAuth: (cb: (u: User | null) => void) => { const t = setTimeout(() => cb({ ...me }), 0); return () => { clearTimeout(t); }; },
    getCurrentUser: () => me,
    getCurrentUserDoc: async () => ({ ...me }),
    logout: async () => { window.location.href = '/'; await new Promise(() => {}); },
    switchActiveCompany: done,
    getUsers: async () => copy(d.users),
    getCompanyStaffDirectory: async () => d.users.map((u) => ({ ...splitUserFields(u).publicData }) as User),
    saveUser: async (u: User) => { put(d.users, { ...u }); if (u.id === me.id) me = d.users.find((x) => x.id === me.id)!; },
    deleteUser: async (uid: string) => { if (uid === 'demo0' || uid === 'demo1') refuse(); drop(d.users, uid); },
    activateUser: async (uid: string) => { const u = d.users.find((x) => x.id === uid); if (u) put(d.users, { ...u, disabled: false, activationStatus: 'active' }); },
    adminCreateUser: async (u: User) => { const uid = id('demo'); d.users.push({ ...u, id: uid, companyId: CID, company: d.company, activationStatus: 'active', disabled: false }); return uid; },
    updateOwnProfile: async (_: string, patch: Partial<User>) => { put(d.users, { ...me, ...patch }); me = d.users.find((x) => x.id === me.id)!; },
    syncUserProjects: async (uid: string, ids: string[]) => { d.projects.forEach((p) => { p.assignedUserIds = [...p.assignedUserIds.filter((x) => x !== uid), ...(ids.includes(p.id) ? [uid] : [])]; }); },
    getProjects: async (uid?: string) => copy(uid ? d.projects.filter((p) => p.assignedUserIds.includes(uid)) : d.projects),
    saveProject: async (p: Project) => put(d.projects, { ...p, id: p.id || id('place'), companyId: CID }),
    deleteProject: async (pid: string) => drop(d.projects, pid),
    getShiftSchedules: async () => copy(d.shifts),
    saveShiftSchedule: async (s: any) => put(d.shifts, { ...s, id: s.id || id('shift') }),
    deleteShiftSchedule: async (sid: string) => drop(d.shifts, sid),
    getHolidays: async () => copy(d.holidays),
    saveHoliday: async (h: any) => put(d.holidays, { ...h, id: h.id || id('hol') }),
    deleteHoliday: async (hid: string) => drop(d.holidays, hid),
    getAllBroadcasts: async () => copy(d.broadcasts),
    getActiveBroadcasts: async () => copy(d.broadcasts.filter((b) => b.active)),
    saveBroadcast: async (b: any) => put(d.broadcasts, { createdAt: new Date(), ...b, id: b.id || id('news') }),
    deleteBroadcast: async (bid: string) => drop(d.broadcasts, bid),

    // Clocking in and out
    getAllAttendance: async () => copy(d.attendance),
    getAttendanceHistory: async (uid: string) => copy(d.attendance.filter((r) => r.userId === uid)).sort((a, b) => b.checkIn.getTime() - a.checkIn.getTime()),
    getAttendanceForToday: async (ids?: string[]) => copy(d.attendance.filter((r) => (r.day === toYmd(new Date()) || !r.checkOut) && (!ids || ids.includes(r.userId)))),
    subscribeToOpenAttendance: (cb: (r: any[]) => void) => watch(() => cb(copy(d.attendance.filter((r) => !r.checkOut)))),
    checkIn: async (u: User, location: any, projectId?: string) => { put(d.attendance, { id: id('att'), userId: u.id, userName: u.name, day: toYmd(new Date()), checkIn: new Date(), location: location || undefined, projectId, mobilityLogs: [] }); },
    checkOut: async (rid: string) => { const r = d.attendance.find((x) => x.id === rid); if (r) put(d.attendance, { ...r, checkOut: new Date(), duration: (Date.now() - r.checkIn.getTime()) / 60000 }); },
    updateAttendanceRecord: async (rid: string, patch: any) => {
      const r = d.attendance.find((x) => x.id === rid);
      if (r) { const n = { ...r, ...patch, needsReview: false, autoClosed: false }; put(d.attendance, { ...n, duration: n.checkOut ? (n.checkOut.getTime() - n.checkIn.getTime()) / 60000 : undefined }); }
    },
    processAutoClosures: async () => false,
    processAllAutoClosures: async () => false,
    getRotaForDays: async (days: string[]) => copy(d.rota.filter((s) => s.status === 'published' && days.includes(s.day))),

    // Requests, decided by the same rules as in the real app
    getApprovalWorkflows: async (category?: string) => copy(d.workflows.filter((w) => !category || w.requestCategory === category || w.requestCategory === 'both')),
    saveApprovalWorkflow: async (w: any) => { const wid = w.id || id('wf'); put(d.workflows, { createdAt: new Date(), ...w, id: wid, companyId: CID }); return wid; },
    deleteApprovalWorkflow: async (wid: string) => drop(d.workflows, wid),
    assignWorkflowToProjects: done,
    getEmployeeRequests: async () => visible(d.employeeRequests),
    getMaterialRequests: async () => visible(d.materialRequests),
    getApprovedLeaveRequestsForCompany: async () => d.employeeRequests.filter((r) => r.requestType === 'leave' && r.status === 'approved' && r.startDate && r.endDate)
      .map((r) => ({ id: r.id, requestId: r.id, requesterId: r.requesterId, userId: r.requesterId, startDate: r.startDate!, endDate: r.endDate!, leaveCategory: r.leaveCategory, category: r.leaveCategory })),
    createEmployeeRequest: async (x: any) => {
      const { workflowId, projectId, projectName, ...rest } = x;
      const made = { ...start('employee', workflowId, projectId), ...rest, category: 'employee' } as EmployeeRequest;
      d.employeeRequests.unshift(made);
      tell(buildNewRequestNotifications(made, d.users));
      return { ...made };
    },
    createMaterialRequest: async (x: any) => {
      const { workflowId, projectId, projectName, ...rest } = x;
      const made = { ...start('material', workflowId, projectId), ...rest, category: 'material', totalEstimatedCost: calculateMaterialTotalCost(x.items || []) } as MaterialRequest;
      d.materialRequests.unshift(made);
      tell(buildNewRequestNotifications(made, d.users));
      return { ...made };
    },
    decideRequest: async (category: string, rid: string, decision: 'approve' | 'reject', note?: string) => {
      const { list, at, now } = requestIn(category, rid);
      const { completedNow, ...next } = applyStepDecision(now, me, decision, note);
      list[at] = { ...now, ...next, ...(completedNow ? { completedAt: new Date() } : {}) } as AnyRequest;
      tell(buildDecisionNotifications(now, next, me, d.users));
    },
    returnRequestForCorrection: async (category: string, rid: string, note: string) => {
      const { list, at, now } = requestIn(category, rid);
      const next = applyStepReturnForCorrection(now, me, note);
      list[at] = { ...now, ...next } as AnyRequest;
      tell(buildReturnForCorrectionNotifications(now, next, me, d.users));
    },
    resubmitCorrectedRequest: async (category: string, rid: string, x: any) => {
      const { list, at, now } = requestIn(category, rid);
      list[at] = { ...now, ...x, ...applyRequesterCorrectionResubmit(now, me, x.resubmissionNote) } as AnyRequest;
      changed();
      return { ...list[at] };
    },
    subscribeToPendingApprovalsCount: (u: User, cb: (n: number) => void) => watch(() => cb([...d.employeeRequests, ...d.materialRequests].filter((r) => canUserActOnRequest(r, u)).length)),
    subscribeToNotifications: (uid: string, cb: (n: AppNotification[]) => void) => watch(() => cb(copy(notices.filter((n) => n.recipientUid === uid)))),
    markNotificationRead: async (nid: string) => { const n = notices.find((x) => x.id === nid); if (n) n.read = true; changed(); },
    markAllNotificationsRead: async () => { notices.forEach((n) => { if (n.recipientUid === me.id) n.read = true; }); changed(); },
    getNotificationCapabilities: async () => ({ emailConfigured: true, emailProvider: 'smtp', pushConfigured: false, vapidPublicKey: null }),

    // Pay
    getCompanyPayrollPolicy: async () => ({ ...policy }),
    getPayrollPolicyVersions: async () => [],
    getPayrollAuditLogs: async () => [],
    getPayrollAdjustmentsForPeriod: async () => ({}),
    getPayrollPeriodSnapshot: async () => null,
    getCompanySubscription: async () => ({ ...d.subscription }),
    getRecommendedRules: () => '',
    computeMonthlyReports: (dataService as any).computeMonthlyReports,
    toLocalDateString: (dataService as any).toLocalDateString,
  }, refuse);

  replaceAll(teamService as any, {
    addTablet: async (t: any) => { const uid = id('demo'); d.users.push({ name: t.name, email: t.email, employeeId: `TABLET-${d.users.filter((u) => u.isKiosk).length + 1}`, department: 'Operations', role: 'employee', workflowRoles: [], isKiosk: true, id: uid, companyId: CID, company: d.company, activationStatus: 'active', disabled: false } as User); return { uid }; },
    getSettings: async () => ({ ...d.settings }),
    saveSettings: async (patch: any) => { Object.assign(d.settings, patch); },
    setReminders: async (on: boolean) => { me.remindersOn = on; },
    finishTour: async () => { me.tourDone = true; },
    getRotaWeek: async (week: string) => copy(d.rota.filter((s) => s.week === week && (me.role === 'admin' || s.status === 'published'))).sort((a, b) => (a.day + a.startTime).localeCompare(b.day + b.startTime)),
    getUpcomingRota: async (uid: string) => copy(d.rota.filter((s) => s.userId === uid && s.status === 'published')),
    saveRotaShift: async (s: any) => put(d.rota, { ...s, id: s.id || id('rota'), companyId: CID, week: weekStartOf(s.day) }),
    deleteRotaShift: async (rid: string) => drop(d.rota, rid),
    publishWeek: async (week: string) => { const drafts = d.rota.filter((s) => s.week === week && s.status === 'draft'); drafts.forEach((s) => { s.status = 'published'; }); return drafts.length; },
    copyWeek: async (a: string, b: string) => {
      const days = Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
      const fresh = d.rota.filter((s) => s.week === a).map((s) => ({ ...s, id: id('rota'), day: addDays(s.day, days), week: b, status: 'draft' as const, offered: false, takenFrom: null }))
        .filter((s) => !d.rota.some((x) => x.day === s.day && x.startTime === s.startTime && x.userId === s.userId));
      d.rota.push(...fresh);
      return fresh.length;
    },
    offerShift: async (rid: string, offered: boolean) => { const s = d.rota.find((x) => x.id === rid); if (s) s.offered = offered; },
    takeShift: async (s: any) => { const own = d.rota.find((x) => x.id === s.id); if (own) Object.assign(own, { takenFrom: own.userName, userId: me.id, userName: me.name, offered: false }); },
    hasPin: async () => false,
    setPin: done,
    askForFix: async (x: any) => { d.fixes.unshift({ ...x, id: id('fix'), companyId: CID, userId: me.id, userName: me.name, status: 'pending', createdAt: new Date() }); },
    getFixes: async (scope: string) => copy(d.fixes.filter((f) => (scope === 'mine' ? f.userId === me.id : f.status === 'pending'))),
    decideFix: async (fix: any, yes: boolean, note = '') => {
      const f = d.fixes.find((x) => x.id === fix.id);
      if (!f) return;
      Object.assign(f, { status: yes ? 'approved' : 'rejected', note, decidedBy: me.name });
      if (!yes) return;
      const times = { checkIn: fix.checkIn, checkOut: fix.checkOut, day: fix.day, duration: (fix.checkOut - fix.checkIn) / 60000, needsReview: false, autoClosed: false };
      const r = d.attendance.find((x) => x.id === fix.attendanceId);
      put(d.attendance, r ? { ...r, ...times } : { id: id('att'), userId: fix.userId, userName: fix.userName, projectId: fix.projectId || undefined, mobilityLogs: [], ...times });
    },
    getShiftsToReview: async () => copy(d.attendance.filter((r) => r.needsReview && r.checkOut)),
    getMyPayslips: async () => copy(d.payslips.filter((p) => p.userId === me.id)),
    countPayslips: async () => 0,
    getAllPapers: async () => copy(d.papers),
    getPapers: async (uid: string) => d.papers.find((p) => p.userId === uid) || null,
    savePapers: async (uid: string, dates: any) => put(d.papers, { id: `${CID}_${uid}`, companyId: CID, userId: uid, dates: Object.fromEntries(Object.entries(dates).filter(([, x]) => isYmd(x))) }),
    getLetterhead: async () => ({ ...letterhead }),
    saveLetterhead: async (h: CompanyLetterhead) => { letterhead = { ...h }; },
    getMyLetters: async () => copy(letters.filter((x) => x.userId === me.id)),
    getLetterFor: async (r: any) => letters.find((x) => x.requestId === r.id) || null,
    giveLetter: async (x: any, notice: any) => {
      const made: StaffLetter = { ...x, id: `${CID}_${x.requestId}`, companyId: CID };
      letters.unshift(made);
      tell([{ type: 'request_approved', ...notice, requestId: x.requestId, requestCode: x.requestCode, requestCategory: 'employee', requestTitle: '', link: `/requests?id=${x.requestId}&category=employee`, recipients: [{ uid: x.userId }] } as any]);
      return made;
    },
    getChecklists: async () => copy(d.checklists),
    saveChecklist: async (c: any) => put(d.checklists, { ...c, id: c.id || id('list'), companyId: CID }),
    deleteChecklist: async (cid: string) => drop(d.checklists, cid),
    getChecklistRuns: async (day: string) => copy(d.runs.filter((r) => r.day === day)),
    tick: async (list: any, _: any, item: number, on: boolean) => {
      const day = toYmd(new Date());
      let run = d.runs.find((r) => r.checklistId === list.id && r.day === day);
      if (!run) d.runs.push((run = { id: `${list.id}_${day}`, checklistId: list.id, day, done: {} }));
      run.done = { ...run.done };
      if (on) run.done[item] = { uid: me.id, name: me.name, at: new Date().toISOString() }; else delete run.done[item];
      return { ...run };
    },
    hasTeam: async () => d.users.some((u) => u.managerId === me.id),
    getMyTeam: async () => copy(d.users.filter((u) => u.managerId === me.id && !u.disabled)),
    getApprovedLeaves: async (ids: string[]) => d.employeeRequests.filter((r) => ids.includes(r.requesterId) && r.requestType === 'leave' && r.status === 'approved').map((r) => ({ userId: r.requesterId, startDate: r.startDate!, endDate: r.endDate! })),
  }, refuse);

  replaceAll(saasApi as any, { checkPlatformOwnerStatus: async () => ({ authorized: false }) }, refuse);

  // A second lock: even something forgotten above cannot call our server from here
  const realFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    return url.origin === window.location.origin && url.pathname.startsWith('/api/') ? Promise.reject(new Error('demo')) : realFetch(input, init);
  };
  // The visitor stands at the cafe door, and is never asked for their real place or for alerts
  const spot = { coords: { latitude: d.site.lat, longitude: d.site.lng, accuracy: 8 }, timestamp: Date.now() } as GeolocationPosition;
  try {
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition: (ok: PositionCallback) => { setTimeout(() => ok(spot), 50); return 1; }, getCurrentPosition: (ok: PositionCallback) => { setTimeout(() => ok(spot), 50); }, clearWatch() {} } });
    delete (window as any).Notification;
  } catch (err) { console.warn('Demo:', err); }

  return {
    /** Look around as someone else. The app then starts again on Home, and everything done so far stays. */
    viewAs(next: DemoRole) {
      me = d.users.find((u) => u.id === (next === 'owner' ? 'demo0' : 'demo1'))!;
      window.history.replaceState(null, '', `/?demo${next === 'staff' ? '=staff' : ''}#/`);
    },
    names: { owner: d.users[0].name, staff: d.users[1].name },
  };
}
