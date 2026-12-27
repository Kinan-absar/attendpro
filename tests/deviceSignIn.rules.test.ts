// Needs the Firestore emulator, like the rules tests.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { approveDeviceSignIn, collectDeviceSignIn, deviceLetters, makeIconPass, openIconPass, startDeviceSignIn, type DeviceDeps } from '../jobs/deviceSignIn.js';
import { codeFromLink, codeLink, newDeviceKey, readCode } from '../utils/deviceCode.js';
import { qrPath } from '../utils/qr.js';

let app: App;
let db: Firestore;
const CHROME_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const start = Date.UTC(2026, 11, 27, 9);
const at = (seconds = 0): DeviceDeps => ({ db, now: new Date(start + seconds * 1000), secret: 'server only', auth: { createCustomToken: async (uid: string) => `token-${uid}` } });
const refuses = (p: () => unknown, code: string) => assert.rejects(async () => p(), (e: any) => e.code === code, code);
const show = async (seconds = 0) => { const { key, id } = await newDeviceKey(); return { key, ...startDeviceSignIn(at(seconds), { id }, { userAgent: CHROME_MAC, country: 'SA' }) }; };

before(() => { app = initializeApp({ projectId: 'teamflow-device-test' }, 'device'); db = getFirestore(app); });
after(() => deleteApp(app));
beforeEach(async () => {
  for (const c of await db.listCollections()) for (const d of await c.listDocuments()) await d.delete();
  const person = (id: string, extra = {}) => db.doc(`users/${id}`).set({ name: id, role: 'employee', companyId: 'DEMO', activationStatus: 'active', disabled: false, ...extra });
  await Promise.all([person('sara'), person('omar'), person('off', { disabled: true }), person('new', { activationStatus: 'pending' }), person('tablet', { isKiosk: true }), person('absar', { companyId: 'ABSAR' })]);
});

test('a yes on the phone signs in that computer, once', async () => {
  const pc = await show();
  assert.deepEqual(await collectDeviceSignIn(at(2), pc), { ready: false });
  assert.equal((await db.collection('device_signins').get()).size, 0, 'nothing is stored before a yes');
  await approveDeviceSignIn(at(10), 'sara', { code: pc.code, companyId: 'demo' });
  assert.deepEqual(await collectDeviceSignIn(at(12), pc), { ready: true, token: 'token-sara', companyId: 'DEMO' });
  await refuses(() => collectDeviceSignIn(at(13), pc), 'EXPIRED');
  await refuses(() => approveDeviceSignIn(at(14), 'omar', { code: pc.code }), 'USED');
});

test('two requests at the same moment give one sign-in', async () => {
  const pc = await show();
  await approveDeviceSignIn(at(5), 'sara', { code: pc.code });
  const got = await Promise.allSettled([1, 2, 3].map(() => collectDeviceSignIn(at(6), pc)));
  assert.equal(got.filter((g) => g.status === 'fulfilled').length, 1);
});

test('seeing the QR code is not enough to collect the sign-in', async () => {
  const pc = await show();
  const thief = await newDeviceKey();
  await approveDeviceSignIn(at(5), 'sara', { code: pc.code });
  await refuses(() => collectDeviceSignIn(at(6), { code: pc.code, key: thief.key }), 'INVALID_CODE');
  await refuses(() => collectDeviceSignIn(at(6), { code: pc.code }), 'INVALID_CODE');
  assert.ok((await collectDeviceSignIn(at(7), pc)).ready);
});

test('old, edited and made-up codes are refused', async () => {
  const pc = await show();
  await refuses(() => approveDeviceSignIn(at(61), 'sara', { code: pc.code }), 'EXPIRED');
  const later = pc.code.slice(0, 22) + 'zzzzzz' + pc.code.slice(28);
  await refuses(() => approveDeviceSignIn(at(61), 'sara', { code: later }), 'INVALID_CODE');
  const disguised = pc.code.replace('cmSA', 'swAE');
  assert.notEqual(disguised, pc.code);
  await refuses(() => approveDeviceSignIn(at(1), 'sara', { code: disguised }), 'INVALID_CODE');
  await refuses(() => approveDeviceSignIn(at(1), 'sara', { code: '../users/sara' }), 'BAD_REQUEST');
  await refuses(() => startDeviceSignIn(at(), { id: 'short' }, {}), 'BAD_REQUEST');
  // Said yes in time, but the computer came back far too late
  const slow = await show();
  await approveDeviceSignIn(at(30), 'sara', { code: slow.code });
  await refuses(() => collectDeviceSignIn(at(100), slow), 'EXPIRED');
});

test('suspended, waiting, tablet and Absar accounts cannot use it', async () => {
  for (const who of ['off', 'new', 'tablet', 'absar', 'nobody']) { const pc = await show(); await refuses(() => approveDeviceSignIn(at(1), who, { code: pc.code }), 'FORBIDDEN'); }
  const pc = await show();
  await refuses(() => approveDeviceSignIn(at(1), 'sara', { code: pc.code, companyId: 'ABSAR' }), 'FORBIDDEN');
  await approveDeviceSignIn(at(1), 'sara', { code: pc.code });
  await db.doc('users/sara').update({ disabled: true });
  await refuses(() => collectDeviceSignIn(at(2), pc), 'FORBIDDEN');
});

test('the code tells the phone which computer it is, fits in a QR, and only our own links are read', async () => {
  const { code } = await show();
  const { browser, system, country } = readCode(code)!;
  assert.deepEqual([browser, system, country], ['Chrome', 'Mac', 'SA']);
  assert.equal(deviceLetters('Mozilla/5.0 (Windows NT 10.0) Chrome/143 Safari/537 Edg/143'), 'ew');
  const link = codeLink('https://teamflow-absar.vercel.app', code);
  assert.ok(qrPath(link).size > 0);
  assert.equal(codeFromLink(link, 'https://teamflow-absar.vercel.app'), code);
  assert.equal(codeFromLink(link, 'https://teamflow-absar.vercel.app.evil.test'), null);
  assert.equal(codeFromLink('https://evil.test/#/q/' + code, 'https://teamflow-absar.vercel.app'), null);
});

test('a new iPhone icon signs its owner in once, within half an hour', async () => {
  const a = await newDeviceKey();
  await makeIconPass(at(), 'sara', { id: a.id, companyId: 'demo' });
  await refuses(() => openIconPass(at(5), { key: '0'.repeat(64) }), 'EXPIRED');
  const got = await Promise.allSettled([1, 2, 3].map(() => openIconPass(at(1700), { key: a.key })));
  const yes = got.filter((g) => g.status === 'fulfilled') as PromiseFulfilledResult<any>[];
  assert.equal(yes.length, 1);
  assert.deepEqual(yes[0].value, { ready: true, token: 'token-sara', companyId: 'DEMO' });
  await refuses(() => openIconPass(at(1701), { key: a.key }), 'EXPIRED');
  const late = await newDeviceKey();
  await makeIconPass(at(), 'sara', { id: late.id });
  await refuses(() => openIconPass(at(1801), { key: late.key }), 'EXPIRED');
});

test('an icon pass is refused for blocked people, and is not a computer code', async () => {
  for (const who of ['off', 'new', 'tablet', 'absar', 'nobody']) { const { id } = await newDeviceKey(); await refuses(() => makeIconPass(at(), who, { id }), 'FORBIDDEN'); }
  await refuses(() => makeIconPass(at(), 'sara', { id: 'short' }), 'BAD_REQUEST');
  await refuses(() => openIconPass(at(), { key: 'short' }), 'BAD_REQUEST');
  const a = await newDeviceKey();
  await makeIconPass(at(), 'sara', { id: a.id });
  await refuses(() => makeIconPass(at(), 'omar', { id: a.id }), 'USED');
  await db.doc('users/sara').update({ disabled: true });
  await refuses(() => openIconPass(at(5), { key: a.key }), 'FORBIDDEN');
  const pc = await show();
  await approveDeviceSignIn(at(1), 'omar', { code: pc.code });
  await refuses(() => openIconPass(at(2), { key: pc.key }), 'EXPIRED');
  const icon = await newDeviceKey();
  const { code } = startDeviceSignIn(at(), { id: icon.id }, { userAgent: CHROME_MAC });
  await makeIconPass(at(), 'omar', { id: icon.id });
  await refuses(() => collectDeviceSignIn(at(3), { code, key: icon.key }), 'EXPIRED');
});
