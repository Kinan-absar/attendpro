import { createHash, createHmac, timingSafeEqual } from 'crypto';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { hasWorkplaceFeatures } from '../utils/companyAccess.js';
import { CODE_SECONDS, readCode } from '../utils/deviceCode.js';

/**
 * Sign in on a computer by approving it on a phone that is already signed in.
 *
 * The computer keeps a random key to itself and shows only its fingerprint in the QR code. The server signs that
 * fingerprint together with the time and the kind of computer, so an old or edited code is refused. Nothing is stored
 * until a signed-in person says yes, and only the computer holding the key can collect the sign-in, once.
 */
export interface DeviceDeps {
  db: Firestore;
  auth: Pick<Auth, 'createCustomToken'>;
  now: Date;
  /** Known only to the server. Signs the codes. */
  secret: string;
}

export class DeviceError extends Error {
  constructor(public code: string, public status = 400) { super(code); }
}

const SAVED = 'device_signins';
/** Long enough to add the icon and open it. */
export const ICON_PASS_SECONDS = 1800;
const fingerprint = (key: string) => createHash('sha256').update(key).digest('base64url').slice(0, 22);
const sign = (secret: string, body: string) => createHmac('sha256', secret).update(`device-sign-in|${body}`).digest('base64url').slice(0, 16);
const isActive = (u: any) => Boolean(u) && u.disabled !== true && u.isKiosk !== true && !['pending', 'suspended'].includes(u.activationStatus);

/** Two letters: the browser, then the kind of computer. */
export function deviceLetters(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'e' : /Firefox\//.test(ua) ? 'f' : /OPR\//.test(ua) ? 'o' : /Chrome\//.test(ua) ? 'c' : /Safari\//.test(ua) ? 's' : 'x';
  const system = /Windows/.test(ua) ? 'w' : /iPhone|iPad/.test(ua) ? 'i' : /Android/.test(ua) ? 'a' : /CrOS/.test(ua) ? 'b' : /Macintosh/.test(ua) ? 'm' : /Linux/.test(ua) ? 'l' : 'x';
  return browser + system;
}

/** Step 1, computer: a signed code for one minute. */
export function startDeviceSignIn(deps: Pick<DeviceDeps, 'now' | 'secret'>, input: { id?: unknown }, from: { userAgent?: string; country?: string }) {
  const id = String(input.id || '');
  if (!/^[\w-]{22}$/.test(id)) throw new DeviceError('BAD_REQUEST');
  const until = (Math.floor(deps.now.getTime() / 1000) + CODE_SECONDS).toString(36).padStart(6, '0');
  const country = /^[A-Z]{2}$/.test(from.country || '') ? from.country! : 'XX';
  const body = `${id}${until}${deviceLetters(from.userAgent || '')}${country}`;
  return { code: body + sign(deps.secret, body), seconds: CODE_SECONDS };
}

/** Refuses a code that was edited or, after `extra` seconds of grace, is too old. */
function check(deps: Pick<DeviceDeps, 'now' | 'secret'>, code: unknown, extra = 0) {
  const parts = readCode(code);
  if (!parts) throw new DeviceError('BAD_REQUEST');
  if (!timingSafeEqual(Buffer.from(parts.signature), Buffer.from(sign(deps.secret, parts.body)))) throw new DeviceError('INVALID_CODE', 410);
  if (parts.until + extra * 1000 < deps.now.getTime()) throw new DeviceError('EXPIRED', 410);
  return parts;
}

/** Saves the yes of a signed-in person under a fingerprint, for a limited time. */
async function save(deps: DeviceDeps, uid: string, id: string, company: unknown, seconds: number, kind: 'computer' | 'icon') {
  const { db, now } = deps;
  const user = (await db.collection('users').doc(uid).get()).data();
  const companyId = String(company || user?.companyId || '').trim().toUpperCase();
  if (!isActive(user) || !/^[A-Z0-9_-]{1,64}$/.test(companyId) || !hasWorkplaceFeatures(user!.companyId) || !hasWorkplaceFeatures(companyId)) throw new DeviceError('FORBIDDEN', 403);
  const mine = await db.collection(SAVED).where('uid', '==', uid).get();
  await Promise.all(mine.docs.filter((d) => d.data().expires < now.getTime() - 600_000).map((d) => d.ref.delete()));
  try {
    // create() refuses a code that someone already said yes to
    await db.collection(SAVED).doc(id).create({ uid, companyId, kind, expires: now.getTime() + seconds * 1000, used: false });
  } catch (err: any) {
    if (err?.code === 6) throw new DeviceError('USED', 409);
    throw err;
  }
  return { ok: true };
}

/** Uses up what was saved, once, and signs that person in. */
async function redeem(deps: DeviceDeps, id: string, kind: 'computer' | 'icon') {
  const { db, now } = deps;
  const ref = db.collection(SAVED).doc(id);
  const saved = await db.runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data();
    if (!d || d.kind !== kind || d.used || d.expires < now.getTime()) throw new DeviceError('EXPIRED', 410);
    tx.update(ref, { used: true });
    return d;
  });
  // Someone suspended in between stays out
  if (!isActive((await db.collection('users').doc(saved.uid).get()).data())) throw new DeviceError('FORBIDDEN', 403);
  return { ready: true as const, token: await deps.auth.createCustomToken(saved.uid), companyId: saved.companyId as string };
}

/** Step 2, phone: the signed-in person says yes. */
export async function approveDeviceSignIn(deps: DeviceDeps, uid: string, input: { code?: unknown; companyId?: unknown }) {
  return save(deps, uid, check(deps, input.code).id, input.companyId, CODE_SECONDS, 'computer');
}

/** iPhone: Safari, where the person is signed in, prepares a pass for their own home screen icon. */
export async function makeIconPass(deps: DeviceDeps, uid: string, input: { id?: unknown; companyId?: unknown }) {
  const id = String(input.id || '');
  if (!/^[\w-]{22}$/.test(id)) throw new DeviceError('BAD_REQUEST');
  return save(deps, uid, id, input.companyId, ICON_PASS_SECONDS, 'icon');
}

/** iPhone: the icon opens for the first time and hands in its pass. */
export async function openIconPass(deps: DeviceDeps, input: { key?: unknown }) {
  const key = String(input.key || '');
  if (!/^[0-9a-f]{64}$/.test(key)) throw new DeviceError('BAD_REQUEST');
  return redeem(deps, fingerprint(key), 'icon');
}

/** Step 3, computer: asks every two seconds, and gets the sign-in once. */
export async function collectDeviceSignIn(deps: DeviceDeps, input: { key?: unknown; code?: unknown }) {
  const { id } = check(deps, input.code, CODE_SECONDS); // a yes in the last second still counts
  const key = String(input.key || '');
  if (!/^[0-9a-f]{64}$/.test(key) || fingerprint(key) !== id) throw new DeviceError('INVALID_CODE', 410);
  if (!(await deps.db.collection(SAVED).doc(id).get()).exists) return { ready: false as const };
  return redeem(deps, id, 'computer');
}
