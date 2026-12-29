// Needs the Firestore emulator, like the rules tests.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, updateDoc } from 'firebase/firestore';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { addTablet } from '../jobs/tablets.js';
import { SaasService } from '../server/saasService.js';
import { planPlaces } from '../utils/invite.js';

const PROJECT = 'teamflow-tablet-test';
let app: App;
let db: Firestore;
let env: RulesTestEnvironment;
let accounts: Record<string, string>;
let failWrites = false;
const auth: any = {
  getUserByEmail: async (email: string) => { const uid = accounts[email]; if (!uid) throw Object.assign(new Error('none'), { code: 'auth/user-not-found' }); return { uid }; },
  createUser: async (p: any) => { const uid = `new${Object.keys(accounts).length}`; accounts[p.email] = uid; if (failWrites) throw new Error('down'); return { uid }; },
  deleteUser: async (uid: string) => { for (const [e, u] of Object.entries(accounts)) if (u === uid) delete accounts[e]; },
};
const svc = () => new SaasService({ db, auth, paypal: {} as any, sendEmails: (async () => ({ sent: 0 })) as any });
const add = (caller = 'boss', extra = {}) => addTablet({ db, auth, now: new Date() }, caller, { name: 'Front desk', email: `t${Object.keys(accounts).length}@x.test`, password: 'longenough', ...extra });
const hire = (email: string) => svc().adminCreateCompanyUser({ companyId: 'SHOP', actorUid: 'boss', userData: { email, name: 'New', role: 'employee' }, appOrigin: 'https://app.test' });
const switchTo = (userId: string, active: boolean) => svc().adminSetCompanyUserStatus({ companyId: 'SHOP', targetUserId: userId, actorUid: 'boss', disabled: !active, activationStatus: active ? 'active' : 'suspended' });
const refuses = (p: Promise<unknown>, code: string) => assert.rejects(p, (e: any) => e.code === code, code);
const user = async (id: string) => (await db.doc(`users/${id}`).get()).data()!;
const count = () => svc().countCompanyActiveUsers('SHOP');
const asBoss = (id: string, patch: object) => updateDoc(doc(env.authenticatedContext('boss', { email: 'boss@x.test' }).firestore(), 'users', id), patch);

before(async () => {
  app = initializeApp({ projectId: PROJECT }, 'tablets');
  db = getFirestore(app);
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules: fs.readFileSync('firestore.rules', 'utf8') } });
});
after(async () => { await env.cleanup(); await deleteApp(app); });
beforeEach(async () => {
  accounts = {}; failWrites = false;
  await env.clearFirestore();
  const person = (id: string, extra = {}) => db.doc(`users/${id}`).set({ name: id, email: `${id}@x.test`, employeeId: id, role: 'employee', companyId: 'SHOP', activationStatus: 'active', disabled: false, workflowRoles: [], ...extra });
  await Promise.all([
    db.doc('companies/SHOP').set({ name: 'Shop', ownerId: 'boss' }), db.doc('companies/ABSAR').set({ name: 'Absar' }),
    db.doc('subscriptions/SHOP').set({ companyId: 'SHOP', planId: 'free', isFree: true, isInternal: false, status: 'active', maxActiveUsers: 5, reservedSeats: 0, activeUserCount: 4 }),
    person('boss', { role: 'admin' }), person('a'), person('b'), person('c'),
    person('off', { role: 'admin', disabled: true, activationStatus: 'suspended' }), person('absar', { role: 'admin', companyId: 'ABSAR' }),
  ]);
});

test('a full company can add as many tablets as it needs, and still has the same places for people', async () => {
  await hire('fifth@x.test');
  assert.equal(await count(), 5);
  const before = (await db.doc('subscriptions/SHOP').get()).data();
  const made = [];
  for (let i = 0; i < 6; i++) made.push((await add()).uid);
  assert.equal(await count(), 5);
  assert.deepEqual((await db.doc('subscriptions/SHOP').get()).data(), before, 'adding a tablet never writes to the subscription');
  await refuses(hire('sixth@x.test'), 'SEAT_LIMIT_REACHED');
  const t = await user(made[5]);
  assert.deepEqual([t.isKiosk, t.role, t.companyId, t.employeeId, t.activationStatus], [true, 'employee', 'SHOP', 'TABLET-6', 'active']);
  assert.equal((await db.doc(`employee_private/${made[0]}`).get()).data()!.leavingDate, '2000-01-01');
});

test('tablets do not get in the way of hiring up to the limit', async () => {
  await add(); await add();
  const { activeUserCount } = await hire('fifth@x.test');
  assert.equal(activeUserCount, 5);
  await refuses(hire('sixth@x.test'), 'SEAT_LIMIT_REACHED');
});

test('suspending a tablet and switching it back on works in a full company and leaves the count alone', async () => {
  await hire('fifth@x.test');
  const { uid } = await add();
  assert.equal((await switchTo(uid, false)).activeUserCount, 5);
  assert.equal((await switchTo(uid, true)).activeUserCount, 5);
  assert.equal((await switchTo('a', false)).activeUserCount, 4);
  assert.equal((await switchTo('a', true)).activeUserCount, 5);
});

test('a tablet cannot quietly become an extra employee or admin', async () => {
  await hire('fifth@x.test');
  const { uid } = await add();
  await assertFails(asBoss(uid, { isKiosk: false }));
  await assertFails(asBoss(uid, { role: 'admin' }));
  await assertSucceeds(asBoss(uid, { name: 'Back door' }));
  // The app's own way: suspend, change, then ask the server for a place
  await assertSucceeds(asBoss(uid, { disabled: true, activationStatus: 'suspended', isKiosk: false }));
  await assertFails(asBoss(uid, { disabled: false, activationStatus: 'active' }));
  await refuses(switchTo(uid, true), 'SEAT_LIMIT_REACHED');
  await switchTo('a', false);
  assert.equal((await switchTo(uid, true)).activeUserCount, 5);
  await assertSucceeds(asBoss('b', { isKiosk: true }));
  assert.equal(await count(), 4);
});

test('an admin account marked as a tablet still uses a place', async () => {
  await db.doc('users/a').update({ isKiosk: true, role: 'admin' });
  assert.equal(await count(), 4);
});

test('who can add one, and what is refused', async () => {
  await refuses(add('a'), 'FORBIDDEN');
  await refuses(add('off'), 'FORBIDDEN');
  await refuses(add('nobody'), 'FORBIDDEN');
  await refuses(add('absar'), 'FORBIDDEN');
  const tablet = await add();
  await refuses(add(tablet.uid), 'FORBIDDEN');
  await refuses(add('boss', { email: Object.keys(accounts)[0] }), 'EMAIL_IN_USE');
  await refuses(add('boss', { email: 'nope' }), 'INVALID_EMAIL');
  await refuses(add('boss', { password: 'short' }), 'WEAK_PASSWORD');
  await refuses(add('boss', { name: ' ' }), 'BAD_REQUEST');
});

test('the app shows the same number of places as the server', async () => {
  await add(); await add();
  const users = (await db.collection('users').where('companyId', '==', 'SHOP').get()).docs.map((d) => ({ id: d.id, ...d.data() })) as any[];
  assert.deepEqual(planPlaces(users, (await db.doc('subscriptions/SHOP').get()).data() as any), { used: 4, max: 5, left: 1 });
});
