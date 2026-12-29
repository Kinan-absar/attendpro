/**
 * Workplace features: rota, shared tablet, checklists, attendance fixes, payslips and settings.
 * Sign-in, staff, attendance and payroll stay in dataService.
 */
import {
  addDoc, collection, deleteDoc, deleteField, doc, getCountFromServer, getDoc, getDocs, query, serverTimestamp, setDoc,
  Timestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import type {
  AttendanceCorrection, AttendanceRecord, Checklist, ChecklistRun, CompanyLetterhead, EmployeeRequest, Payslip, PayrollPeriodSnapshot,
  Project, RotaShift, StaffLetter, StaffPapers, User, WorkplaceSettings,
} from '../types';
import { addDays, DEFAULT_ANNUAL_LEAVE_DAYS, toYmd, weekStartOf } from '../utils/workday';
import { payslipFrom } from '../utils/payslip';
import { newDeviceKey } from '../utils/deviceCode';
import { isYmd } from '../utils/staffPapers';
import type { LetterDraft } from '../utils/letters';
import { dataService } from './dataService';

const ROTA = 'rota_shifts';
const PINS = 'employee_pins';
const PUNCHES = 'kiosk_punches';
const CORRECTIONS = 'attendance_corrections';
const PAYSLIPS = 'payslips';
const CHECKLISTS = 'checklists';
const RUNS = 'checklist_runs';
const SETTINGS = 'workplace_settings';
const ATTENDANCE = 'attendance';
const PAPERS = 'staff_papers';
const LETTERS = 'staff_letters';
const LETTERHEADS = 'letterheads';

function me(): User {
  const user = dataService.getCurrentUser();
  if (!user) throw new Error('Please sign in again.');
  return user;
}
function cid(): string {
  const id = (me().companyId || '').trim().toUpperCase();
  if (!id) throw new Error('No active company.');
  return id;
}
const isAdmin = () => me().role === 'admin';
const mine = (name: string, ...filters: any[]) =>
  query(collection(db, name), where('companyId', '==', cid()), ...filters);
const rows = <T>(snap: { docs: { id: string; data: () => any }[] }) =>
  snap.docs.map((d) => ({ ...d.data(), id: d.id }) as T);
const toDate = (v: any): Date => (v?.toDate ? v.toDate() : v instanceof Date ? v : new Date());
const minutesBetween = (a: Date, b: Date) => Math.max(0, (b.getTime() - a.getTime()) / 60000);

export async function hashPin(companyId: string, userId: string, pin: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${companyId}:${userId}:${pin}`));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function defaultSettings(companyId: string): WorkplaceSettings {
  return {
    companyId,
    requireWorkplace: true,
    annualLeaveDays: DEFAULT_ANNUAL_LEAVE_DAYS,
    summaryHour: 9,
    summaryTo: {},
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Riyadh',
  };
}

/** Calls api/team. A refusal carries a short code that the screens turn into words. */
async function callTeam<T>(action: string, body: object, signedIn = false): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (signedIn) headers.Authorization = `Bearer ${await auth.currentUser?.getIdToken()}`;
  const resp = await fetch(`/api/team/${action}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data) throw Object.assign(new Error(`team/${action} ${resp.status}`), { code: data?.code || 'FAILED' });
  return data as T;
}

class TeamService {
  // ── Invites ────────────────────────────────────────────────────────────────
  /** Adds the person, which uses a place in the plan, then emails them. The server refuses when the plan is full. */
  async inviteByEmail(person: Partial<User>, lang: 'en' | 'ar'): Promise<{ sent: boolean; uid: string }> {
    const unguessable = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
    const uid = await dataService.adminCreateUser({ ...person, disabled: false, activationStatus: 'active' }, unguessable);
    try {
      return { ...(await this.sendInvite(uid, lang)), uid };
    } catch (err) {
      // They are added either way, so the list must offer to send it again
      console.error('Invite email failed:', err);
      await updateDoc(doc(db, 'users', uid), { invitedAt: new Date().toISOString(), inviteSent: false }).catch(() => {});
      return { sent: false, uid };
    }
  }

  /** Adds a shared tablet. It is a device, so it works even when every place in the plan is taken. */
  addTablet(tablet: { name: string; email: string; password: string }) {
    return callTeam<{ uid: string }>('tablet', tablet, true);
  }

  sendInvite(userId: string, lang: 'en' | 'ar') {
    return callTeam<{ sent: boolean }>('invite', { userId, lang }, true);
  }

  readInvite(token: string) {
    return callTeam<{ email: string; name: string; companyId: string; company: string }>('invite-info', { token });
  }

  acceptInvite(token: string, password: string) {
    return callTeam<{ email: string; companyId: string }>('accept', { token, password });
  }

  // ── Sign in on a computer with a phone ─────────────────────────────────────
  startDevice(id: string) {
    return callTeam<{ code: string; seconds: number }>('device-start', { id });
  }

  approveDevice(code: string) {
    return callTeam<{ ok: true }>('device-approve', { code, companyId: cid() }, true);
  }

  collectDevice(key: string, code: string) {
    return callTeam<{ ready: false } | { ready: true; token: string; companyId: string }>('device-collect', { key, code });
  }

  // ── The home screen icon on an iPhone ──────────────────────────────────────
  /** A pass that signs this person in once, from their own new icon. */
  async makeIconPass(): Promise<string> {
    const { key, id } = await newDeviceKey();
    await callTeam('icon-pass', { id, companyId: cid() }, true);
    return key;
  }

  async openIconPass(key: string): Promise<User> {
    const { companyId, token } = await callTeam<{ token: string; companyId: string }>('icon-open', { key });
    return dataService.loginWithToken(companyId, token);
  }

  // ── Settings ───────────────────────────────────────────────────────────────
  async getSettings(): Promise<WorkplaceSettings> {
    const base = defaultSettings(cid());
    const snap = await getDoc(doc(db, SETTINGS, cid()));
    if (snap.exists()) return { ...base, ...(snap.data() as any) };
    // First admin visit: store the defaults, which also switches on the workplace check
    if (isAdmin()) await setDoc(doc(db, SETTINGS, cid()), { ...base, updatedAt: serverTimestamp() });
    return base;
  }

  async saveSettings(patch: Partial<WorkplaceSettings>): Promise<void> {
    const { updatedAt, ...current } = (await this.getSettings()) as any;
    await setDoc(doc(db, SETTINGS, cid()), { ...current, ...patch, companyId: cid(), updatedAt: serverTimestamp() });
  }

  async setReminders(on: boolean, language: 'en' | 'ar'): Promise<void> {
    await updateDoc(doc(db, 'users', me().id), { remindersOn: on, language });
  }

  async finishTour(): Promise<void> {
    await updateDoc(doc(db, 'users', me().id), { tourDone: true });
  }

  // ── Rota ───────────────────────────────────────────────────────────────────
  async getRotaWeek(week: string): Promise<RotaShift[]> {
    const filters = [where('week', '==', week)];
    if (!isAdmin()) filters.push(where('status', '==', 'published'));
    const list = rows<RotaShift>(await getDocs(mine(ROTA, ...filters)));
    return list.sort((a, b) => (a.day + a.startTime).localeCompare(b.day + b.startTime));
  }

  /** Published shifts for this week and the next two, for one person. */
  async getUpcomingRota(userId: string): Promise<RotaShift[]> {
    const week = weekStartOf(toYmd(new Date()));
    const weeks = [week, addDays(week, 7), addDays(week, 14)];
    const snaps = await Promise.all(
      weeks.map((w) => getDocs(mine(ROTA, where('status', '==', 'published'), where('week', '==', w), where('userId', '==', userId))))
    );
    return snaps.flatMap((s) => rows<RotaShift>(s));
  }

  async saveRotaShift(shift: Omit<RotaShift, 'id' | 'companyId' | 'week'> & { id?: string }): Promise<void> {
    const { id, ...rest } = shift;
    const data = { ...rest, companyId: cid(), week: weekStartOf(shift.day), updatedAt: serverTimestamp() };
    if (id) await setDoc(doc(db, ROTA, id), data);
    else await addDoc(collection(db, ROTA), data);
  }

  async deleteRotaShift(id: string): Promise<void> {
    await deleteDoc(doc(db, ROTA, id));
  }

  async publishWeek(week: string): Promise<number> {
    const drafts = (await this.getRotaWeek(week)).filter((s) => s.status === 'draft');
    const batch = writeBatch(db);
    drafts.forEach((s) => batch.update(doc(db, ROTA, s.id), { status: 'published', updatedAt: serverTimestamp() }));
    await batch.commit();
    return drafts.length;
  }

  /** Copies a week as drafts, so nothing reaches the team until it is published. */
  async copyWeek(from: string, to: string): Promise<number> {
    const [source, target] = await Promise.all([this.getRotaWeek(from), this.getRotaWeek(to)]);
    const taken = new Set(target.map((s) => `${s.day}|${s.startTime}|${s.userId}`));
    const shift = Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
    const batch = writeBatch(db);
    let count = 0;
    for (const { id, takenFrom, ...s } of source) {
      const day = addDays(s.day, shift);
      if (taken.has(`${day}|${s.startTime}|${s.userId}`)) continue;
      batch.set(doc(collection(db, ROTA)), { ...s, day, week: to, status: 'draft', offered: false, updatedAt: serverTimestamp() });
      count++;
    }
    await batch.commit();
    return count;
  }

  async offerShift(id: string, offered: boolean): Promise<void> {
    await updateDoc(doc(db, ROTA, id), { offered, updatedAt: serverTimestamp() });
  }

  async takeShift(shift: RotaShift): Promise<void> {
    await updateDoc(doc(db, ROTA, shift.id), {
      userId: me().id, userName: me().name, offered: false, takenFrom: shift.userName ?? null, updatedAt: serverTimestamp(),
    });
  }

  // ── Shared tablet ──────────────────────────────────────────────────────────
  async hasPin(userId: string): Promise<boolean> {
    return (await getDoc(doc(db, PINS, `${cid()}_${userId}`))).exists();
  }

  async setPin(userId: string, pin: string): Promise<void> {
    if (!/^\d{4}$/.test(pin)) throw new Error('The PIN must be 4 digits.');
    await setDoc(doc(db, PINS, `${cid()}_${userId}`), {
      companyId: cid(), userId, hash: await hashPin(cid(), userId, pin), updatedAt: serverTimestamp(),
    });
  }

  /** Clocks someone in, or out when they have an open shift. The database checks the PIN. */
  async kioskPunch(person: User, pin: string, project: Project, open: AttendanceRecord | null): Promise<'in' | 'out'> {
    if (!navigator.onLine) throw new Error('offline');
    const companyId = cid();
    const proof = await hashPin(companyId, person.id, pin);
    const ref = open ? doc(db, ATTENDANCE, open.id) : doc(collection(db, ATTENDANCE));
    const batch = writeBatch(db);
    batch.set(doc(db, PUNCHES, `${ref.id}_${open ? 'out' : 'in'}`), {
      companyId, userId: person.id, proof, createdAt: serverTimestamp(),
    });
    if (open) {
      batch.update(ref, {
        checkOut: serverTimestamp(), duration: minutesBetween(open.checkIn, new Date()), needsReview: false, autoClosed: false,
      });
    } else {
      batch.set(ref, {
        userId: person.id, userName: person.name, companyId, checkIn: serverTimestamp(), checkOut: null,
        day: toYmd(new Date()), projectId: project.id, location: null, needsReview: false,
      });
    }
    await batch.commit();
    return open ? 'out' : 'in';
  }

  // ── Attendance fixes ───────────────────────────────────────────────────────
  async askForFix(input: Pick<AttendanceCorrection, 'attendanceId' | 'projectId' | 'day' | 'checkIn' | 'checkOut' | 'reason'>): Promise<void> {
    await addDoc(collection(db, CORRECTIONS), {
      companyId: cid(), userId: me().id, userName: me().name,
      attendanceId: input.attendanceId, projectId: input.projectId ?? null, day: input.day,
      checkIn: Timestamp.fromDate(input.checkIn), checkOut: Timestamp.fromDate(input.checkOut),
      reason: input.reason.trim(), status: 'pending', createdAt: serverTimestamp(),
    });
  }

  async getFixes(scope: 'mine' | 'waiting'): Promise<AttendanceCorrection[]> {
    const filter = scope === 'mine' ? where('userId', '==', me().id) : where('status', '==', 'pending');
    return rows<any>(await getDocs(mine(CORRECTIONS, filter)))
      .map((c) => ({ ...c, checkIn: toDate(c.checkIn), checkOut: toDate(c.checkOut), createdAt: toDate(c.createdAt) }) as AttendanceCorrection)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async decideFix(fix: AttendanceCorrection, approve: boolean, note = ''): Promise<void> {
    const batch = writeBatch(db);
    batch.update(doc(db, CORRECTIONS, fix.id), {
      status: approve ? 'approved' : 'rejected', decidedBy: me().name, decidedAt: serverTimestamp(), note: note.trim(),
    });
    if (approve) {
      const times = {
        checkIn: Timestamp.fromDate(fix.checkIn), checkOut: Timestamp.fromDate(fix.checkOut), day: toYmd(fix.checkIn),
        duration: minutesBetween(fix.checkIn, fix.checkOut), needsReview: false, autoClosed: false,
      };
      if (fix.attendanceId) batch.update(doc(db, ATTENDANCE, fix.attendanceId), times);
      else {
        batch.set(doc(db, ATTENDANCE, `fix_${fix.id}`), {
          ...times, companyId: fix.companyId, userId: fix.userId, userName: fix.userName,
          projectId: fix.projectId ?? null, location: null, correctionId: fix.id,
        });
      }
    }
    await batch.commit();
  }

  /** Closed shifts someone should look at: forgotten clock-outs and clock-outs away from the site. */
  async getShiftsToReview(): Promise<AttendanceRecord[]> {
    return rows<any>(await getDocs(mine(ATTENDANCE, where('needsReview', '==', true))))
      .filter((r) => r.checkIn && r.checkOut)
      .map((r) => ({ ...r, checkIn: toDate(r.checkIn), checkOut: toDate(r.checkOut) }) as AttendanceRecord)
      .sort((a, b) => b.checkIn.getTime() - a.checkIn.getTime());
  }

  // ── Payslips ───────────────────────────────────────────────────────────────
  /** Gives every employee in a finalized month their own payslip. Safe to run again. */
  async publishPayslips(snapshot: PayrollPeriodSnapshot): Promise<number> {
    const company = { id: cid(), name: me().company || cid() };
    // Skip anyone with nothing to show, such as the shared tablet or people who had already left
    const slips = snapshot.employees.filter((e) => e.daysWorked || e.netPayable).map((e) => payslipFrom(e, snapshot, company));
    for (let i = 0; i < slips.length; i += 200) {
      const batch = writeBatch(db);
      // Older snapshots can miss a field, and Firestore refuses undefined
      slips.slice(i, i + 200).forEach((s) => batch.set(doc(db, PAYSLIPS, s.id), Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v ?? 0]))));
      await batch.commit();
    }
    return slips.length;
  }

  async countPayslips(periodKey: string): Promise<number> {
    return (await getCountFromServer(mine(PAYSLIPS, where('periodKey', '==', periodKey)))).data().count;
  }

  /** A reopened month is no longer final, so its payslips are taken back. */
  async withdrawPayslips(periodKey: string): Promise<void> {
    const snap = await getDocs(mine(PAYSLIPS, where('periodKey', '==', periodKey)));
    for (let i = 0; i < snap.docs.length; i += 400) {
      const batch = writeBatch(db);
      snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  }

  async getMyPayslips(): Promise<Payslip[]> {
    return rows<Payslip>(await getDocs(mine(PAYSLIPS, where('userId', '==', me().id)))).sort((a, b) =>
      b.periodKey.localeCompare(a.periodKey)
    );
  }

  // ── Papers that run out ────────────────────────────────────────────────────
  async getAllPapers(): Promise<StaffPapers[]> {
    return rows<StaffPapers>(await getDocs(mine(PAPERS)));
  }

  /** Asked as a list, because one that was never made cannot be read on its own. */
  async getPapers(userId: string): Promise<StaffPapers | null> {
    return rows<StaffPapers>(await getDocs(mine(PAPERS, where('userId', '==', userId))))[0] || null;
  }

  async savePapers(userId: string, dates: StaffPapers['dates']): Promise<void> {
    const kept = Object.fromEntries(Object.entries(dates).filter(([, d]) => isYmd(d)));
    await setDoc(doc(db, PAPERS, `${cid()}_${userId}`), { companyId: cid(), userId, dates: kept, updatedAt: serverTimestamp() });
  }

  // ── Letters ────────────────────────────────────────────────────────────────
  async getLetterhead(): Promise<CompanyLetterhead> {
    const name = me().company || cid();
    const base: CompanyLetterhead = { nameEn: name, nameAr: name, details: '', logo: '', signerName: me().name, signerTitle: '' };
    const snap = await getDoc(doc(db, LETTERHEADS, cid()));
    return snap.exists() ? { ...base, ...snap.data().head } : base;
  }

  async saveLetterhead(head: CompanyLetterhead): Promise<void> {
    await setDoc(doc(db, LETTERHEADS, cid()), { companyId: cid(), head, updatedAt: serverTimestamp() });
  }

  async getMyLetters(): Promise<StaffLetter[]> {
    return rows<StaffLetter>(await getDocs(mine(LETTERS, where('userId', '==', me().id)))).sort((a, b) => b.issuedOn.localeCompare(a.issuedOn));
  }

  async getLetterFor(request: Pick<EmployeeRequest, 'id' | 'requesterId'>): Promise<StaffLetter | null> {
    return rows<StaffLetter>(await getDocs(mine(LETTERS, where('userId', '==', request.requesterId)))).find((l) => l.requestId === request.id) || null;
  }

  /** Gives the letter to the person who asked, and tells them it is there. */
  async giveLetter(letter: LetterDraft, notice: { title: string; message: string }): Promise<StaffLetter> {
    const id = `${cid()}_${letter.requestId}`;
    await setDoc(doc(db, LETTERS, id), { ...letter, companyId: cid(), createdAt: serverTimestamp() });
    await addDoc(collection(db, 'notifications'), {
      companyId: cid(), recipientUid: letter.userId, senderUid: me().id, senderName: me().name || 'TeamFlow', type: 'request_approved',
      ...notice, requestId: letter.requestId, requestCode: letter.requestCode, requestCategory: 'employee',
      link: `/requests?id=${letter.requestId}&category=employee`, read: false, createdAt: serverTimestamp(),
    }).catch((err) => console.warn('Letter notice:', err)); // the letter itself is there either way
    return { ...letter, id, companyId: cid() };
  }

  // ── Checklists ─────────────────────────────────────────────────────────────
  async getChecklists(): Promise<Checklist[]> {
    const order = { opening: 0, other: 1, closing: 2 };
    return rows<Checklist>(await getDocs(mine(CHECKLISTS))).sort(
      (a, b) => order[a.kind] - order[b.kind] || a.title.localeCompare(b.title)
    );
  }

  async saveChecklist(list: Omit<Checklist, 'id' | 'companyId'> & { id?: string }): Promise<void> {
    const { id, ...rest } = list;
    const ref = id ? doc(db, CHECKLISTS, id) : doc(collection(db, CHECKLISTS));
    await setDoc(ref, { ...rest, companyId: cid(), updatedAt: serverTimestamp() });
  }

  async deleteChecklist(id: string): Promise<void> {
    await deleteDoc(doc(db, CHECKLISTS, id));
  }

  async getChecklistRuns(day: string): Promise<ChecklistRun[]> {
    return rows<ChecklistRun>(await getDocs(mine(RUNS, where('day', '==', day))));
  }

  /** Writes one line only, so two people ticking at the same time never undo each other. */
  async tick(list: Checklist, run: ChecklistRun | undefined, item: number, on: boolean): Promise<ChecklistRun> {
    const day = toYmd(new Date());
    const id = `${list.id}_${day}`;
    const key = String(item);
    const mark = { uid: me().id, name: me().name, at: new Date().toISOString() };
    const stamp = { lastItem: key, lastBy: me().id, updatedAt: serverTimestamp() };
    if (run) await updateDoc(doc(db, RUNS, id), { [`done.${key}`]: on ? mark : deleteField(), ...stamp });
    else await setDoc(doc(db, RUNS, id), { companyId: cid(), checklistId: list.id, day, done: { [key]: mark }, ...stamp });
    const done = { ...(run?.done || {}) };
    if (on) done[key] = mark;
    else delete done[key];
    return { id, checklistId: list.id, day, done };
  }

  // ── Supervisor ─────────────────────────────────────────────────────────────
  async hasTeam(): Promise<boolean> {
    return (await getCountFromServer(mine('users', where('managerId', '==', me().id)))).data().count > 0;
  }

  async getMyTeam(): Promise<User[]> {
    const staff = await dataService.getCompanyStaffDirectory();
    return staff.filter((u) => u.managerId === me().id && u.id !== me().id && !u.disabled && !u.isKiosk);
  }

  async getApprovedLeaves(userIds: string[]): Promise<{ userId: string; startDate: string; endDate: string }[]> {
    const snaps = await Promise.all(
      userIds.map((uid) =>
        getDocs(mine('employee_requests', where('requesterId', '==', uid), where('requestType', '==', 'leave'), where('status', '==', 'approved')))
      )
    );
    return snaps
      .flatMap((s) => rows<EmployeeRequest>(s))
      .filter((r) => r.startDate && r.endDate)
      .map((r) => ({ userId: r.requesterId, startDate: r.startDate!, endDate: r.endDate! }));
  }
}

export const teamService = new TeamService();
