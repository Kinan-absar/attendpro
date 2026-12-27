// Needs the Firestore emulator, like the rules tests.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import handler from '../api/cron/tick.js';
import { runTick, toWall } from '../jobs/tick.js';

let app: App;
let db: Firestore;
let mails: { to: string; subject: string; html: string }[];
let pushes: { endpoint: string; title: string; body: string }[];
// Monday 7 December 2026 in Riyadh (UTC+3)
const riyadh = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 7, h - 3, m));
const tick = (now: Date, owner?: { email?: string; uids?: string[] }) =>
  runTick({
    db, now, owner, appUrl: 'https://app.test',
    sendEmail: async (to, mail) => void mails.push({ to, ...mail }),
    sendPush: async (sub, payload) => {
      if (sub.endpoint === 'gone') throw Object.assign(new Error('gone'), { statusCode: 410 });
      pushes.push({ endpoint: sub.endpoint, ...JSON.parse(payload) });
    },
  });

before(() => {
  app = initializeApp({ projectId: 'teamflow-tick-test' }, 'tick');
  db = getFirestore(app);
});
after(() => deleteApp(app));

beforeEach(async () => {
  mails = [];
  pushes = [];
  for (const c of await db.listCollections()) for (const d of await c.listDocuments()) await d.delete();
  const put = (path: string, data: any) => db.doc(path).set(data);
  const person = (id: string, extra = {}) => put(`users/${id}`, { name: id, email: `${id}@x.test`, role: 'employee', companyId: 'DEMO', activationStatus: 'active', ...extra });
  await Promise.all([
    put('companies/DEMO', { name: 'Demo <Cafe>' }),
    put('workplace_settings/DEMO', {
      companyId: 'DEMO', summaryHour: 9, timezone: 'Asia/Riyadh',
      summaryTo: { boss: { email: true, push: true, lang: 'ar' }, old: { email: true, push: false, lang: 'en' }, sam: { email: true, push: true, lang: 'en' } },
    }),
    person('boss', { role: 'admin' }),
    person('old', { role: 'admin', disabled: true }),
    person('sam', { remindersOn: true, language: 'ar' }),
    person('mona', { remindersOn: true }),
    person('ali'),
    put('shifts/s1', { companyId: 'DEMO', name: 'Day', startTime: '08:00', endTime: '17:00', workingDays: ['Mon'], assignedUserIds: ['sam', 'mona', 'ali'] }),
    put('attendance/a1', { companyId: 'DEMO', userId: 'sam', day: '2026-12-07', checkIn: Timestamp.fromDate(riyadh(8, 30)), checkOut: null, needsReview: false }),
    put('employee_requests/l1', { companyId: 'DEMO', requesterId: 'ali', requestType: 'leave', status: 'approved', startDate: '2026-12-06', endDate: '2026-12-08' }),
    put('employee_requests/p1', { companyId: 'DEMO', requesterId: 'sam', requestType: 'other', status: 'pending' }),
    ...['boss', 'sam', 'mona'].map((u) => put(`push_subscriptions/${u}_1`, { userId: u, companyId: 'DEMO', endpoint: u, p256dh: 'k', auth: 'a', enabled: true })),
    put('push_subscriptions/boss_2', { userId: 'boss', companyId: 'DEMO', endpoint: 'gone', p256dh: 'k', auth: 'a', enabled: true }),
  ]);
});

test('summary goes out once, at the chosen hour in the company time zone, to current admins only', async () => {
  await tick(riyadh(8, 59));
  assert.equal(mails.length, 0);
  const r = await tick(riyadh(9, 20));
  assert.equal(r.failed, 0);
  assert.deepEqual(mails.map((m) => m.to), ['boss@x.test']);
  assert.match(mails[0].subject, /حضر 1 من 2، متأخرون: 1، لم يحضروا: 1، في إجازة: 1، بانتظار الاعتماد: 1/);
  assert.match(mails[0].html, /dir="rtl"/);
  assert.match(mails[0].html, /Demo &lt;Cafe&gt;/);
  assert.equal(pushes.filter((p) => p.endpoint === 'boss').length, 1);
  assert.equal((await db.doc('push_subscriptions/boss_2').get()).exists, false, 'dead phone registration is removed');
  await tick(riyadh(10, 5));
  assert.equal(mails.length, 1, 'never twice in a day');
});

test('clock-in reminder: only opted-in people who are due and not in', async () => {
  await tick(riyadh(7, 10));
  assert.deepEqual(pushes.map((p) => [p.endpoint, p.title]), [['mona', 'Your shift is at 08:00']]);
  await tick(riyadh(7, 50));
  assert.equal(pushes.length, 1);
});

test('clock-out reminder comes after the shift ends, in the person\'s language', async () => {
  await tick(riyadh(17, 5));
  assert.equal(pushes.length, 0);
  await tick(riyadh(17, 15));
  assert.deepEqual(pushes.map((p) => p.endpoint), ['sam']);
  assert.match(pushes[0].body, /17:00/);
  assert.match(pushes[0].title, /هل انتهى/);
});

test('the owner of TeamFlow hears about each new company once', async () => {
  const owner = { email: 'me@teamflow.test' };
  await db.doc('companies/NEW1').set({ name: 'Corner <Cafe>', ownerName: 'Dana', ownerEmail: 'd@cafe.test', country: 'Saudi Arabia', planId: 'free', maxActiveUsers: 5, createdAt: riyadh(6, 30).toISOString() });
  await db.doc('companies/OLD1').set({ name: 'Old', planId: 'free', createdAt: '2026-11-01T00:00:00.000Z' });
  await db.doc('companies/ABSAR').set({ name: 'Absar', isInternal: true, createdAt: riyadh(6, 30).toISOString() });
  await tick(riyadh(6, 40));
  assert.equal(mails.length, 0, 'no owner set, no email');
  await tick(riyadh(7, 5), owner);
  assert.deepEqual(mails.map((m) => [m.to, m.subject]), [['me@teamflow.test', 'New company on TeamFlow: Corner <Cafe>']]);
  assert.match(mails[0].html, /Corner &lt;Cafe&gt;/);
  assert.match(mails[0].html, /up to 5 users/);
  await tick(riyadh(8, 5), owner);
  assert.equal(mails.length, 1, 'never twice');
  await db.doc('users/boss').update({ language: 'ar' });
  await tick(riyadh(8, 6), { uids: ['boss'] });
  assert.match(mails[1].subject, /شركة جديدة/);
});

test('a new company email that fails is tried again', async () => {
  await db.doc('companies/NEW2').set({ name: 'Shop', createdAt: riyadh(6, 30).toISOString() });
  const deps = { db, now: riyadh(7), appUrl: 'https://app.test', owner: { email: 'me@teamflow.test' }, sendPush: async () => {}, sendEmail: async () => { throw new Error('down'); } };
  assert.equal((await runTick(deps)).newCompanies, 0);
  assert.equal((await tick(riyadh(8), deps.owner)).newCompanies, 1);
});

test('nothing is sent for a suspended company', async () => {
  await db.doc('subscriptions/DEMO').set({ status: 'suspended' });
  await tick(riyadh(9, 20));
  assert.equal(mails.length + pushes.length, 0);
});

test('time zones: the same moment is a different wall time', () => {
  const t = new Date('2026-12-07T22:30:00Z');
  assert.equal(toWall(t, 'Asia/Riyadh').getHours(), 1);
  assert.equal(toWall(t, 'Asia/Riyadh').getDate(), 8);
  assert.equal(toWall(t, 'UTC').getHours(), 22);
});

test('the web address refuses anyone without the secret', async () => {
  const call = async (authorization?: string) => {
    let code = 0;
    const res: any = { status: (c: number) => ((code = c), res), json: () => res };
    await handler({ headers: { authorization } }, res);
    return code;
  };
  delete process.env.CRON_SECRET;
  assert.equal(await call('Bearer undefined'), 503);
  process.env.CRON_SECRET = 'test-only';
  assert.equal(await call(), 401);
  assert.equal(await call('Bearer wrong'), 401);
  delete process.env.CRON_SECRET;
});

test('expiring documents: each step is announced once, to admins and the person', async () => {
  const put = (uid: string, dates: any) => db.doc(`staff_papers/DEMO_${uid}`).set({ companyId: 'DEMO', userId: uid, dates });
  await put('sam', { id: '2026-12-31', contract: '2027-01-03', passport: '2028-01-01' }); // 24 and 27 days
  await put('old', { id: '2026-12-09' }); // no longer works here
  await db.doc('users/boss').update({ language: 'ar' });
  await tick(riyadh(7, 30));
  assert.equal(mails.length, 0, 'not at night or early morning');
  const r = await tick(riyadh(8, 10));
  assert.equal(r.failed, 0);
  assert.deepEqual(mails.map((m) => m.to), ['boss@x.test']);
  assert.match(mails[0].html, /dir="rtl"/);
  const bells = (await db.collection('notifications').where('type', '==', 'document_expiring').get()).docs.map((d) => d.data());
  assert.deepEqual(bells.map((b) => [b.recipientUid, b.link]).sort(), [['boss', '/admin/documents'], ['sam', '/me'], ['sam', '/me']]);
  mails = [];
  await tick(riyadh(9, 10));
  await tick(new Date(riyadh(8, 10).getTime() + 86400000));
  assert.equal(mails.filter((m) => /renew|تجديد/.test(m.subject + m.html)).length, 0, 'the same step is never sent twice');
  mails = [];
  await tick(new Date(riyadh(8, 10).getTime() + 18 * 86400000)); // now 6 and 9 days: only the ID reached a new step
  assert.equal(mails.length, 1);
});

test('expiring documents: when the email server is down, the next hour tries again', async () => {
  await db.doc('staff_papers/DEMO_sam').set({ companyId: 'DEMO', userId: 'sam', dates: { id: '2026-12-10' } });
  const now = riyadh(8, 5);
  await runTick({ db, now, appUrl: 'https://app.test', sendEmail: async () => { throw new Error('down'); }, sendPush: async () => {} });
  assert.equal((await db.collection('notifications').where('type', '==', 'document_expiring').get()).size, 0);
  await db.doc('workplace_settings/DEMO').update({ summaryTo: {} });
  await tick(riyadh(9, 5));
  assert.deepEqual(mails.map((m) => m.to), ['boss@x.test']);
});
