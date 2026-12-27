// Needs the Firestore emulator, like the rules tests.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { acceptInvite, readInvite, sendInvite, type InviteDeps } from '../jobs/invites.js';

let app: App;
let db: Firestore;
let mails: { to: string; subject: string; html: string; text: string }[];
let accounts: Record<string, { email: string; signedIn?: string; password?: string }>;
let emailWorks = true;
const start = Date.UTC(2026, 11, 27, 9);
const at = (minutes = 0): InviteDeps => ({
  db, now: new Date(start + minutes * 60_000), appUrl: 'https://app.test',
  auth: {
    getUser: async (uid: string) => { const a = accounts[uid]; if (!a) throw new Error('missing'); return { uid, email: a.email, metadata: { lastSignInTime: a.signedIn || null } } as any; },
    updateUser: async (uid: string, p: any) => { accounts[uid].password = p.password; return {} as any; },
  },
  sendEmail: async (to, mail) => { if (!emailWorks) throw new Error('down'); mails.push({ to, ...mail }); },
});
const refuses = (p: Promise<unknown>, code: string) => assert.rejects(p, (e: any) => e.code === code, code);
const token = () => mails[mails.length - 1].text.match(/invite=([\w.-]+)/)![1];

before(() => { app = initializeApp({ projectId: 'teamflow-invite-test' }, 'invites'); db = getFirestore(app); });
after(() => deleteApp(app));
beforeEach(async () => {
  mails = []; emailWorks = true;
  accounts = { sara: { email: 'sara@x.test' }, other: { email: 'other@x.test' }, absar: { email: 'a@x.test' }, waiting: { email: 'w@x.test' } };
  for (const c of await db.listCollections()) for (const d of await c.listDocuments()) await d.delete();
  const person = (id: string, extra = {}) => db.doc(`users/${id}`).set({ name: id, role: 'employee', companyId: 'DEMO', activationStatus: 'active', disabled: false, ...extra });
  await Promise.all([
    db.doc('companies/DEMO').set({ name: 'Demo <Cafe>', ownerId: 'owner' }), db.doc('companies/ELSE').set({ name: 'Else' }),
    person('boss', { role: 'admin' }), person('sam'), person('sara', { name: 'Sara <b>' }),
    person('far', { role: 'admin', companyId: 'ELSE' }), person('off', { role: 'admin', disabled: true }), person('waiting', { activationStatus: 'pending', disabled: true }),
    person('absarboss', { role: 'admin', companyId: 'ABSAR' }), person('absar', { companyId: 'ABSAR' }),
  ]);
});

test('an invite is emailed in both languages, opened, used once, and then stops working', async () => {
  assert.equal((await sendInvite(at(), 'boss', { userId: 'sara', lang: 'ar' })).sent, true);
  assert.equal(mails[0].to, 'sara@x.test');
  assert.match(mails[0].subject, /دعوة من/);
  assert.match(mails[0].html, /Choose your password/);
  assert.match(mails[0].html, /اختر كلمة المرور/);
  assert.ok(!mails[0].html.includes('<b>') && !mails[0].html.includes('<Cafe>'));
  assert.ok((await db.doc('users/sara').get()).data()!.invitedAt);
  const t = token();
  assert.ok(!JSON.stringify((await db.doc('invites/sara').get()).data()).includes(t.split('.')[1]), 'the secret itself is not stored');
  assert.deepEqual(await readInvite(at(5), t), { email: 'sara@x.test', name: 'Sara <b>', companyId: 'DEMO', company: 'Demo <Cafe>' });
  await refuses(acceptInvite(at(5), t, 'short'), 'WEAK_PASSWORD');
  assert.deepEqual(await acceptInvite(at(6), t, 'long enough 1'), { email: 'sara@x.test', companyId: 'DEMO' });
  assert.equal(accounts.sara.password, 'long enough 1');
  assert.ok((await db.doc('users/sara').get()).data()!.joinedAt);
  await refuses(acceptInvite(at(7), t, 'someone else 1'), 'INVALID_LINK');
  assert.equal(accounts.sara.password, 'long enough 1');
});

test('only an active admin of the same company can send', async () => {
  for (const who of ['sam', 'far', 'off', 'nobody', 'waiting']) await refuses(sendInvite(at(), who, { userId: 'sara' }), 'FORBIDDEN');
  await refuses(sendInvite(at(), 'absarboss', { userId: 'absar' }), 'FORBIDDEN');
  await refuses(sendInvite(at(), 'boss', { userId: 'waiting' }), 'NOT_ACTIVE'); // never a way round the plan's limit
  await refuses(sendInvite(at(), 'boss', { userId: '../x' }), 'BAD_REQUEST');
  assert.equal(mails.length, 0);
});

test('sending again: not within a minute, the old link dies, ten at most, never after joining', async () => {
  await sendInvite(at(), 'boss', { userId: 'sara' });
  const old = token();
  await refuses(sendInvite(at(0.5), 'boss', { userId: 'sara' }), 'TOO_SOON');
  await sendInvite(at(2), 'boss', { userId: 'sara' });
  await refuses(readInvite(at(3), old), 'INVALID_LINK');
  await readInvite(at(3), token());
  for (let i = 3; i <= 10; i++) await sendInvite(at(i * 2), 'boss', { userId: 'sara' });
  await refuses(sendInvite(at(60), 'boss', { userId: 'sara' }), 'TOO_MANY');
  const last = token();
  accounts.sara.signedIn = 'yes';
  await refuses(sendInvite(at(90), 'boss', { userId: 'sara' }), 'ALREADY_JOINED');
  await refuses(acceptInvite(at(91), last, 'long enough 1'), 'INVALID_LINK');
});

test('a link dies after 7 days, or when the person is suspended or removed', async () => {
  await sendInvite(at(), 'boss', { userId: 'sara' });
  const t = token();
  await readInvite(at(7 * 1440 - 1), t);
  await refuses(readInvite(at(7 * 1440 + 1), t), 'INVALID_LINK');
  await db.doc('users/sara').update({ disabled: true });
  await refuses(readInvite(at(1), t), 'INVALID_LINK');
  await db.doc('users/sara').delete();
  await refuses(acceptInvite(at(1), t, 'long enough 1'), 'INVALID_LINK');
  for (const bad of ['', 'sara', `sara.${'0'.repeat(48)}`, 'a/b.c', null, {}]) await refuses(readInvite(at(1), bad), 'INVALID_LINK');
});

test('when the email fails the person is marked, and can be sent it again at once', async () => {
  emailWorks = false;
  assert.equal((await sendInvite(at(), 'boss', { userId: 'sara' })).sent, false);
  assert.equal((await db.doc('users/sara').get()).data()!.inviteSent, false);
  emailWorks = true;
  assert.equal((await sendInvite(at(0.1), 'boss', { userId: 'sara' })).sent, true);
  assert.equal((await db.doc('users/sara').get()).data()!.inviteSent, true);
});
