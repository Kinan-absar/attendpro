import { describe, it, before, after, beforeEach } from 'node:test';
import fs from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteField,
  collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, Timestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore';

let env: RulesTestEnvironment;
const as = (uid: string) => env.authenticatedContext(uid, { email: `${uid}@x.test` }).firestore();
const ymd = (offset = 0) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const SITE = { lat: 24.7136, lng: 46.6753 };
const metresNorth = (m: number) => ({ lat: SITE.lat + m / 111195, lng: SITE.lng });

describe('Workplace features: rules', () => {
  before(async () => {
    env = await initializeTestEnvironment({
      projectId: 'teamflow-workplace-test',
      firestore: { rules: fs.readFileSync('firestore.rules', 'utf8') },
    });
  });
  after(() => env.cleanup());

  beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const put = (path: string, data: any) => setDoc(doc(db, path), data);
      const person = (id: string, companyId: string, extra = {}) =>
        put(`users/${id}`, { name: id, email: `${id}@x.test`, role: 'employee', companyId, disabled: false, activationStatus: 'active', ...extra });
      const open = { projectId: 'site', checkIn: Timestamp.fromMillis(Date.now() - 3600000), checkOut: null, needsReview: false };
      await Promise.all([
        put('companies/OWNCO', { name: 'A', ownerId: 'owner' }),
        put('subscriptions/OWNCO', { companyId: 'OWNCO', isInternal: true, status: 'internal' }),
        put('companies/COMPB', { name: 'B', ownerId: 'bossB' }),
        put('subscriptions/COMPB', { companyId: 'COMPB', planId: 'free', isFree: true, status: 'active', maxActiveUsers: 5 }),
        person('admin', 'OWNCO', { role: 'admin' }),
        person('sam', 'OWNCO', { managerId: 'lead' }),
        person('mona', 'OWNCO'),
        person('lead', 'OWNCO'),
        person('tablet', 'OWNCO', { isKiosk: true }),
        person('bossB', 'COMPB', { role: 'admin' }),
        person('ben', 'COMPB'),
        put('projects/site', { companyId: 'OWNCO', name: 'Site', geofence: { ...SITE, radius: 200, enabled: true }, assignedUserIds: ['sam'] }),
        put('projects/office', { companyId: 'OWNCO', name: 'Office', geofence: { ...SITE, radius: 200, enabled: false }, assignedUserIds: ['sam', 'mona'] }),
        put('projects/siteB', { companyId: 'COMPB', name: 'B', geofence: { ...SITE, radius: 200, enabled: false }, assignedUserIds: ['sam', 'ben'] }),
        put('attendance/samOpen', { userId: 'sam', companyId: 'OWNCO', ...open }),
        put('attendance/monaOpen', { userId: 'mona', companyId: 'OWNCO', ...open }),
      ]);
    });
  });

  const clockIn = (uid: string, extra: Record<string, any>) =>
    setDoc(doc(as(uid), 'attendance', `c${Math.random().toString(36).slice(2)}`), {
      userId: uid, userName: uid, companyId: 'OWNCO', checkIn: serverTimestamp(), checkOut: null, needsReview: false, day: ymd(), ...extra,
    });

  it('clock-in is refused outside the site, at any distance past the 15 m allowance', async () => {
    await assertSucceeds(clockIn('sam', { projectId: 'site', location: { ...SITE, accuracy: 9 } }));
    await assertSucceeds(clockIn('sam', { projectId: 'site', location: metresNorth(212) }));
    await assertFails(clockIn('sam', { projectId: 'site', location: metresNorth(218) }));
    await assertFails(clockIn('sam', { projectId: 'site', location: { lat: 21.48, lng: 39.19 } }));
    await assertFails(clockIn('sam', { projectId: 'site', location: null }));
    await assertFails(clockIn('sam', { projectId: 'site' }));
    await assertFails(clockIn('sam', { projectId: 'site', location: { lat: 'x', lng: 'y' } }));
  });

  it('clock-in cannot dodge the check with another project or none', async () => {
    await assertSucceeds(clockIn('sam', { projectId: 'office', location: null }));
    await assertFails(clockIn('mona', { projectId: 'site', location: SITE }));
    await assertFails(clockIn('sam', { projectId: 'siteB', location: null }));
    await assertFails(clockIn('sam', { projectId: 'missing', location: SITE }));
    await assertSucceeds(clockIn('admin', { projectId: 'site', location: SITE }));
    await assertFails(clockIn('admin', { projectId: 'site', location: metresNorth(900) }));
    // Without a project: allowed until the company requires one
    await assertSucceeds(clockIn('sam', { projectId: null }));
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'workplace_settings/OWNCO'), { companyId: 'OWNCO', requireWorkplace: true }));
    await assertFails(clockIn('sam', { projectId: null }));
    await assertFails(clockIn('sam', {}));
  });

  it('older app versions (no day) still work, and a made-up day is refused', async () => {
    const { day, ...old } = { day: undefined, projectId: 'site', location: SITE };
    await assertSucceeds(setDoc(doc(as('sam'), 'attendance/old'), {
      userId: 'sam', companyId: 'OWNCO', checkIn: serverTimestamp(), checkOut: null, needsReview: false, ...old,
    }));
    await assertFails(clockIn('sam', { projectId: 'site', location: SITE, day: ymd(-5) }));
    await assertFails(clockIn('sam', { projectId: 'site', location: SITE, day: ymd(3) }));
    await assertFails(clockIn('sam', { projectId: 'site', location: SITE, day: 'today' }));
  });

  it('clocking out off site is allowed but must be flagged', async () => {
    const out = (o: any) => updateDoc(doc(as('sam'), 'attendance/samOpen'), { checkOut: serverTimestamp(), duration: 60, autoClosed: false, ...o });
    await assertFails(out({ checkOutLocation: metresNorth(900), needsReview: false }));
    await assertSucceeds(out({ checkOutLocation: metresNorth(900), needsReview: true }));
  });

  it('clocking out on site needs no flag, and a forgotten one can be closed at the shift end', async () => {
    await assertSucceeds(updateDoc(doc(as('mona'), 'attendance/monaOpen'), {
      checkOut: Timestamp.fromMillis(Date.now() - 60000), duration: 59, autoClosed: true, needsReview: true,
    }));
    await assertSucceeds(updateDoc(doc(as('sam'), 'attendance/samOpen'), {
      checkOut: serverTimestamp(), duration: 60, autoClosed: false, needsReview: false, checkOutLocation: SITE,
    }));
  });

  it('only admins can list who is clocked in', async () => {
    const openNow = (uid: string) => getDocs(query(collection(as(uid), 'attendance'), where('companyId', '==', 'OWNCO'), where('checkOut', '==', null)));
    await assertSucceeds(openNow('admin'));
    await assertFails(openNow('mona'));
    await assertFails(openNow('bossB'));
  });

  it('supervisor sees only their own team', async () => {
    const of = (uid: string, who: string) =>
      getDocs(query(collection(as(uid), 'attendance'), where('companyId', '==', 'OWNCO'), where('checkOut', '==', null), where('userId', '==', who)));
    await assertSucceeds(of('lead', 'sam'));
    await assertFails(of('lead', 'mona'));
    await assertFails(of('mona', 'sam'));
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'employee_requests/l1'), {
      companyId: 'OWNCO', requesterId: 'sam', requestType: 'leave', status: 'approved', viewerUids: [],
    }));
    const leaves = (uid: string) => getDocs(query(collection(as(uid), 'employee_requests'), where('companyId', '==', 'OWNCO'),
      where('requesterId', '==', 'sam'), where('requestType', '==', 'leave'), where('status', '==', 'approved')));
    await assertSucceeds(leaves('lead'));
    await assertFails(leaves('mona'));
  });

  const hash = 'a'.repeat(64);
  const setPin = () => setDoc(doc(as('sam'), 'employee_pins/OWNCO_sam'), { companyId: 'OWNCO', userId: 'sam', hash, updatedAt: serverTimestamp() });
  const punchIn = (uid: string, proof: string, who = 'sam', projectId = 'site') => {
    const db = as(uid);
    const id = `k${Math.random().toString(36).slice(2)}`;
    const batch = writeBatch(db);
    batch.set(doc(db, 'kiosk_punches', `${id}_in`), { companyId: 'OWNCO', userId: who, proof, createdAt: serverTimestamp() });
    batch.set(doc(db, 'attendance', id), {
      userId: who, userName: who, companyId: 'OWNCO', checkIn: serverTimestamp(), checkOut: null, day: ymd(), projectId, location: null, needsReview: false,
    });
    return batch.commit();
  };

  it('shared tablet clocks people in and out only with their PIN', async () => {
    await assertFails(punchIn('tablet', hash));
    await assertSucceeds(setPin());
    await assertSucceeds(punchIn('tablet', hash));
    await assertFails(punchIn('tablet', 'b'.repeat(64)));
    await assertFails(punchIn('tablet', hash, 'sam', 'siteB'));
    await assertFails(punchIn('mona', hash));
    await assertFails(punchIn('bossB', hash));
    // no punch at all
    await assertFails(setDoc(doc(as('tablet'), 'attendance/x'), {
      userId: 'sam', userName: 'sam', companyId: 'OWNCO', checkIn: serverTimestamp(), checkOut: null, day: ymd(), projectId: 'site', location: null, needsReview: false,
    }));
    const out = (proof: string) => {
      const db = as('tablet');
      const batch = writeBatch(db);
      batch.set(doc(db, 'kiosk_punches/samOpen_out'), { companyId: 'OWNCO', userId: 'sam', proof, createdAt: serverTimestamp() });
      batch.update(doc(db, 'attendance/samOpen'), { checkOut: serverTimestamp(), duration: 60, needsReview: false, autoClosed: false });
      return batch.commit();
    };
    await assertFails(out('b'.repeat(64)));
    await assertSucceeds(out(hash));
    await assertSucceeds(getDocs(query(collection(as('tablet'), 'attendance'), where('companyId', '==', 'OWNCO'), where('checkOut', '==', null))));
    await assertFails(getDocs(query(collection(as('tablet'), 'attendance'), where('companyId', '==', 'OWNCO'))));
  });

  it('PINs stay private, and nobody can make their own account a tablet', async () => {
    await assertSucceeds(setPin());
    await assertSucceeds(getDoc(doc(as('sam'), 'employee_pins/OWNCO_sam')));
    await assertFails(getDoc(doc(as('tablet'), 'employee_pins/OWNCO_sam')));
    await assertFails(getDoc(doc(as('mona'), 'employee_pins/OWNCO_sam')));
    await assertFails(setDoc(doc(as('mona'), 'employee_pins/OWNCO_sam'), { companyId: 'OWNCO', userId: 'sam', hash, updatedAt: serverTimestamp() }));
    await assertSucceeds(setDoc(doc(as('admin'), 'employee_pins/OWNCO_mona'), { companyId: 'OWNCO', userId: 'mona', hash, updatedAt: serverTimestamp() }));
    await assertFails(getDoc(doc(as('admin'), 'kiosk_punches/x')));
    await assertFails(updateDoc(doc(as('sam'), 'users/sam'), { isKiosk: true }));
    await assertSucceeds(updateDoc(doc(as('sam'), 'users/sam'), { remindersOn: true, language: 'ar' }));
    await assertSucceeds(updateDoc(doc(as('sam'), 'users/sam'), { tourDone: true }));
    await assertFails(updateDoc(doc(as('mona'), 'users/sam'), { tourDone: true }));
    await assertSucceeds(updateDoc(doc(as('admin'), 'users/mona'), { isKiosk: true }));
  });

  const rota = (o: any = {}) => ({
    companyId: 'OWNCO', week: ymd(), day: ymd(1), startTime: '09:00', endTime: '17:00', userId: null, userName: null, status: 'published', offered: false, ...o,
  });
  it('rota: staff see published shifts, take open ones, and swap by offering', async () => {
    await assertFails(setDoc(doc(as('sam'), 'rota_shifts/r0'), rota()));
    await assertFails(setDoc(doc(as('admin'), 'rota_shifts/r0'), rota({ startTime: '9' })));
    await assertSucceeds(setDoc(doc(as('admin'), 'rota_shifts/open'), rota()));
    await assertSucceeds(setDoc(doc(as('admin'), 'rota_shifts/draft'), rota({ status: 'draft' })));
    await assertSucceeds(setDoc(doc(as('admin'), 'rota_shifts/mona'), rota({ userId: 'mona', userName: 'mona' })));
    await assertSucceeds(setDoc(doc(as('admin'), 'rota_shifts/past'), rota({ day: ymd(-4) })));
    const list = (uid: string, ...more: any[]) => getDocs(query(collection(as(uid), 'rota_shifts'), where('companyId', '==', 'OWNCO'), ...more));
    await assertSucceeds(list('sam', where('status', '==', 'published')));
    await assertFails(list('sam'));
    await assertFails(list('ben', where('status', '==', 'published')));
    const take = (id: string, from: string | null, as_ = 'sam') =>
      updateDoc(doc(as(as_), 'rota_shifts', id), { userId: as_, userName: as_, offered: false, takenFrom: from, updatedAt: serverTimestamp() });
    await assertSucceeds(take('open', null));
    await assertFails(take('open', 'sam', 'mona'));
    await assertFails(take('draft', null));
    await assertFails(take('past', null));
    await assertFails(take('mona', 'mona'));
    await assertFails(updateDoc(doc(as('sam'), 'rota_shifts/mona'), { offered: true }));
    await assertSucceeds(updateDoc(doc(as('mona'), 'rota_shifts/mona'), { offered: true, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(as('mona'), 'rota_shifts/mona'), { startTime: '12:00' }));
    await assertFails(take('mona', null));
    await assertSucceeds(take('mona', 'mona'));
  });

  it('attendance fixes: staff ask about their own day, only admins decide', async () => {
    const ask = (uid: string, o: any = {}) => setDoc(doc(as(uid), 'attendance_corrections', o.id || 'c1'), {
      companyId: 'OWNCO', userId: uid, userName: uid, attendanceId: null, projectId: null, day: ymd(-1), reason: 'Phone was flat',
      checkIn: Timestamp.fromMillis(Date.now() - 30 * 3600000), checkOut: Timestamp.fromMillis(Date.now() - 22 * 3600000),
      status: 'pending', createdAt: serverTimestamp(), ...o.data,
    });
    await assertSucceeds(ask('sam'));
    await assertFails(ask('sam', { id: 'c2', data: { userId: 'mona' } }));
    await assertFails(ask('sam', { id: 'c3', data: { attendanceId: 'monaOpen' } }));
    await assertFails(ask('sam', { id: 'c4', data: { checkOut: Timestamp.fromMillis(Date.now() + 3600000) } }));
    await assertFails(ask('sam', { id: 'c5', data: { status: 'approved' } }));
    await assertFails(getDoc(doc(as('mona'), 'attendance_corrections/c1')));
    await assertFails(updateDoc(doc(as('sam'), 'attendance_corrections/c1'), { status: 'approved' }));
    const approve = (uid: string, userId = 'sam') => {
      const db = as(uid);
      const batch = writeBatch(db);
      batch.update(doc(db, 'attendance_corrections/c1'), { status: 'approved', decidedBy: uid, decidedAt: serverTimestamp() });
      batch.set(doc(db, 'attendance/fix_c1'), {
        userId, userName: userId, companyId: 'OWNCO', day: ymd(-1), duration: 480, projectId: null, location: null, needsReview: false, autoClosed: false, correctionId: 'c1',
        checkIn: Timestamp.fromMillis(Date.now() - 30 * 3600000), checkOut: Timestamp.fromMillis(Date.now() - 22 * 3600000),
      });
      return batch.commit();
    };
    await assertFails(approve('lead'));
    await assertFails(approve('admin', 'mona'));
    await assertSucceeds(approve('admin'));
  });

  it('payslips: only for a finalized month, and each person reads only their own', async () => {
    const slip = (uid: string, key: string, who = 'sam') =>
      setDoc(doc(as(uid), 'payslips', `OWNCO_${key}_${who}`), { companyId: 'OWNCO', userId: who, periodKey: key, netPayable: 100 });
    await env.withSecurityRulesDisabled(async (c) => {
      await setDoc(doc(c.firestore(), 'payroll_periods/OWNCO_2026-11'), { companyId: 'OWNCO', status: 'finalized' });
      await setDoc(doc(c.firestore(), 'payroll_periods/OWNCO_2026-12'), { companyId: 'OWNCO', status: 'reopened' });
    });
    await assertSucceeds(slip('admin', '2026-11'));
    await assertFails(slip('admin', '2026-12'));
    await assertFails(slip('sam', '2026-11'));
    const mine = (uid: string) => getDocs(query(collection(as(uid), 'payslips'), where('companyId', '==', 'OWNCO'), where('userId', '==', 'sam')));
    await assertSucceeds(mine('sam'));
    await assertFails(mine('mona'));
    await assertFails(mine('lead'));
    // The payroll lock itself, with a company that exists (old test 17 uses one that does not)
    const adj = (key: string) => setDoc(doc(as('admin'), 'payroll_adjustments', `OWNCO_${key}_sam`), { companyId: 'OWNCO', periodKey: key, year: 2026, month: 'June', userId: 'sam', otherDeductions: 1 });
    await assertFails(adj('2026-11'));
    await assertSucceeds(adj('2026-12'));
  });

  it('checklists: each tick is made under your own name', async () => {
    const list = { companyId: 'OWNCO', title: 'Opening', kind: 'opening', items: ['Lights', 'Till'], projectId: null, projectName: null };
    await assertFails(setDoc(doc(as('sam'), 'checklists/open'), list));
    await assertSucceeds(setDoc(doc(as('admin'), 'checklists/open'), list));
    const id = `open_${ymd()}`;
    const run = (uid: string, name: string) => setDoc(doc(as(uid), 'checklist_runs', id), {
      companyId: 'OWNCO', checklistId: 'open', day: ymd(), done: { '0': { uid: name, name, at: 'x' } }, lastItem: '0', lastBy: uid, updatedAt: serverTimestamp(),
    });
    await assertFails(run('sam', 'mona'));
    await assertFails(run('ben', 'ben'));
    await assertSucceeds(run('sam', 'sam'));
    await assertSucceeds(updateDoc(doc(as('mona'), 'checklist_runs', id), { 'done.1': { uid: 'mona', name: 'mona', at: 'x' }, lastItem: '1', lastBy: 'mona', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(as('mona'), 'checklist_runs', id), { done: {}, lastItem: '1', lastBy: 'mona' }));
    await assertFails(getDoc(doc(as('ben'), 'checklist_runs', id)));
    // Only the person who ticked a line can clear it
    const clear = (uid: string, item: string) => updateDoc(doc(as(uid), 'checklist_runs', id), { [`done.${item}`]: deleteField(), lastItem: item, lastBy: uid, updatedAt: serverTimestamp() });
    await assertFails(clear('sam', '1'));
    await assertSucceeds(clear('mona', '1'));
  });

  it('workplace settings: members read, admins write, other companies neither', async () => {
    const save = (uid: string, o: any = {}) => setDoc(doc(as(uid), 'workplace_settings/OWNCO'), { companyId: 'OWNCO', requireWorkplace: true, annualLeaveDays: 30, summaryHour: 9, summaryTo: {}, timezone: 'Asia/Riyadh', ...o });
    await assertSucceeds(save('admin'));
    await assertFails(save('admin', { annualLeaveDays: -1 }));
    await assertFails(save('sam'));
    await assertFails(save('bossB'));
    await assertSucceeds(getDoc(doc(as('sam'), 'workplace_settings/OWNCO')));
    await assertFails(getDoc(doc(as('ben'), 'workplace_settings/OWNCO')));
  });

  it('yearly leave allowance is an HR field: admin sets it, employee cannot', async () => {
    const set = (uid: string, n: number) => setDoc(doc(as(uid), 'employee_private/sam'), { userId: 'sam', companyId: 'OWNCO', annualLeaveDays: n });
    await assertSucceeds(set('admin', 30));
    await assertFails(set('admin', 900));
    await assertFails(updateDoc(doc(as('sam'), 'employee_private/sam'), { annualLeaveDays: 99 }));
  });

  it('ABSAR keeps its original rules: no location check, no team view, no tablet', async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      const put = (path: string, data: any) => setDoc(doc(c.firestore(), path), data);
      const person = (id: string, extra = {}) =>
        put(`users/${id}`, { name: id, email: `${id}@x.test`, role: 'employee', companyId: 'ABSAR', disabled: false, activationStatus: 'active', ...extra });
      await put('companies/ABSAR', { name: 'Absar' });
      await person('a1', { managerId: 'aLead' });
      await person('aLead');
      await person('aTab', { isKiosk: true });
      await put('workplace_settings/ABSAR', { companyId: 'ABSAR', requireWorkplace: true });
      await put('projects/aSite', { companyId: 'ABSAR', name: 'S', geofence: { ...SITE, radius: 200, enabled: true }, assignedUserIds: [] });
      await put('attendance/aOpen', { userId: 'a1', companyId: 'ABSAR', projectId: 'aSite', checkIn: Timestamp.fromMillis(Date.now() - 3600000), checkOut: null, needsReview: false });
    });
    const { day: _unused, ...noDay } = { day: undefined, companyId: 'ABSAR' };
    await assertSucceeds(clockIn('a1', { ...noDay, projectId: 'aSite', location: metresNorth(5000) }));
    await assertSucceeds(clockIn('a1', { ...noDay, projectId: null }));
    await assertSucceeds(updateDoc(doc(as('a1'), 'attendance/aOpen'), {
      checkOut: serverTimestamp(), duration: 60, needsReview: false, autoClosed: false, checkOutLocation: metresNorth(5000),
    }));
    await assertFails(getDoc(doc(as('aLead'), 'attendance/aOpen')));
    await assertFails(getDocs(query(collection(as('aTab'), 'attendance'), where('companyId', '==', 'ABSAR'), where('checkOut', '==', null))));
    await assertFails(clockIn('mona', { companyId: 'ABSAR', projectId: null }));
  });

  it('invites: an admin can mark a person as invited, the person can record joining, and nobody can read or write the invite itself', async () => {
    const now = new Date().toISOString();
    await assertSucceeds(updateDoc(doc(as('bossB'), 'users/ben'), { invitedAt: now, inviteSent: false }));
    await assertSucceeds(updateDoc(doc(as('ben'), 'users/ben'), { joinedAt: now }));
    await assertFails(updateDoc(doc(as('bossB'), 'users/sam'), { invitedAt: now }));
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'invites/ben'), { hash: 'x', companyId: 'COMPB' }));
    for (const who of ['bossB', 'ben']) {
      await assertFails(getDoc(doc(as(who), 'invites/ben')));
      await assertFails(setDoc(doc(as(who), 'invites/ben'), { hash: 'y' }));
    }
  });

  it('plan limit: an admin cannot add or activate anyone behind the server’s back', async () => {
    const person = { name: 'New', email: 'new@x.test', role: 'employee', companyId: 'COMPB' };
    await assertFails(setDoc(doc(as('bossB'), 'users/new1'), { ...person, disabled: false, activationStatus: 'active' }));
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'users/new2'), { ...person, disabled: true, activationStatus: 'pending' }));
    await assertFails(updateDoc(doc(as('bossB'), 'users/new2'), { disabled: false, activationStatus: 'active' }));
  });

  it('document dates: only admins write them, only the person and admins read them', async () => {
    const path = 'staff_papers/OWNCO_sam';
    const data = { companyId: 'OWNCO', userId: 'sam', dates: { id: '2027-05-01' }, updatedAt: serverTimestamp() };
    await assertFails(setDoc(doc(as('sam'), path), data));
    await assertFails(setDoc(doc(as('bossB'), path), data));
    await assertSucceeds(setDoc(doc(as('admin'), path), data));
    await assertFails(setDoc(doc(as('admin'), path), { ...data, dates: { secret: '2027-05-01' } }));
    await assertSucceeds(getDoc(doc(as('sam'), path)));
    await assertSucceeds(getDocs(query(collection(as('mona'), 'staff_papers'), where('companyId', '==', 'OWNCO'), where('userId', '==', 'mona')))); // none yet
    for (const other of ['mona', 'lead', 'bossB', 'tablet']) await assertFails(getDoc(doc(as(other), path)));
    await assertSucceeds(getDocs(query(collection(as('admin'), 'staff_papers'), where('companyId', '==', 'OWNCO'))));
    await assertFails(getDocs(query(collection(as('mona'), 'staff_papers'), where('companyId', '==', 'OWNCO'))));
  });

  it('letters: only for an approved request, readable by its owner, never changed afterwards', async () => {
    const head = { nameEn: 'A', nameAr: 'أ', details: '', logo: `data:image/png;base64,${'A'.repeat(80000)}`, signerName: '', signerTitle: '' };
    await assertSucceeds(setDoc(doc(as('admin'), 'letterheads/OWNCO'), { companyId: 'OWNCO', head, updatedAt: serverTimestamp() }));
    await assertFails(getDoc(doc(as('sam'), 'letterheads/OWNCO')));
    await assertFails(setDoc(doc(as('admin'), 'letterheads/OWNCO'), { companyId: 'OWNCO', head: { ...head, logo: 'https://x.test/a.png' }, updatedAt: serverTimestamp() }));
    await env.withSecurityRulesDisabled(async (ctx) => {
      const req = { companyId: 'OWNCO', requesterId: 'sam', requestType: 'letter_request', status: 'approved', viewerUids: ['sam'] };
      await setDoc(doc(ctx.firestore(), 'employee_requests/ok'), req);
      await setDoc(doc(ctx.firestore(), 'employee_requests/wait'), { ...req, status: 'pending' });
    });
    const letter = (requestId: string, extra = {}) => ({
      companyId: 'OWNCO', userId: 'sam', requestId, requestCode: 'REQ-1', kind: 'salary', to: '', issuedOn: ymd(), name: 'Sam', employeeId: '', idNumber: '', jobTitle: '', joiningDate: '2024-01-01', leavingDate: '',
      currency: 'SAR', grossSalary: 5000, basicSalary: 0, housingAllowance: 0, otherAllowances: 0, head, createdAt: serverTimestamp(), ...extra,
    });
    await assertFails(setDoc(doc(as('sam'), 'staff_letters/OWNCO_ok'), letter('ok')));
    await assertFails(setDoc(doc(as('admin'), 'staff_letters/OWNCO_wait'), letter('wait')));
    await assertFails(setDoc(doc(as('admin'), 'staff_letters/OWNCO_ok'), letter('ok', { userId: 'mona' })));
    await assertSucceeds(setDoc(doc(as('admin'), 'staff_letters/OWNCO_ok'), letter('ok')));
    await assertFails(updateDoc(doc(as('admin'), 'staff_letters/OWNCO_ok'), { grossSalary: 9000 }));
    await assertSucceeds(getDoc(doc(as('sam'), 'staff_letters/OWNCO_ok')));
    await assertFails(getDoc(doc(as('mona'), 'staff_letters/OWNCO_ok')));
    await assertSucceeds(getDocs(query(collection(as('sam'), 'staff_letters'), where('companyId', '==', 'OWNCO'), where('userId', '==', 'sam'))));
  });
});
