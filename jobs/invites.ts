import { createHash, randomBytes } from 'crypto';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { hasWorkplaceFeatures } from '../utils/companyAccess.js';
import { escapeHtml } from '../utils/notificationEngine.js';

export interface InviteDeps {
  db: Firestore;
  auth: Pick<Auth, 'getUser' | 'updateUser'>;
  now: Date;
  appUrl: string;
  sendEmail: (to: string, mail: { subject: string; html: string; text: string }) => Promise<void>;
}

export class InviteError extends Error {
  constructor(public code: string, public status = 400) { super(code); }
}

const DAY = 86_400_000;
export const INVITE_DAYS = 7;
const MAX_SENDS = 10;
const code = (v: unknown) => String(v || '').trim().toUpperCase();
const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');
const isActive = (u: any) => Boolean(u) && u.disabled !== true && !['pending', 'suspended'].includes(u.activationStatus);

export function inviteEmail(p: { name: string; company: string; companyId: string; url: string; lang: 'en' | 'ar' }) {
  const block = (ar: boolean) => {
    const name = escapeHtml(p.name);
    const company = escapeHtml(p.company);
    return `<div dir="${ar ? 'rtl' : 'ltr'}" lang="${ar ? 'ar' : 'en'}" style="background:#fff;border-radius:24px;padding:28px;margin-top:12px;font-size:16px;line-height:1.7;text-align:${ar ? 'right' : 'left'}">
<div style="font-size:24px;font-weight:700;line-height:1.35">${ar ? `أهلاً ${name}` : `Hello ${name}`}</div>
<p style="margin:12px 0">${ar ? `أضافتك <strong>${company}</strong> إلى TeamFlow لتسجيل حضورك وتقديم طلباتك ومعرفة أوقات عملك.` : `<strong>${company}</strong> added you to TeamFlow, where you clock in, send requests and see your working times.`}</p>
<a href="${escapeHtml(p.url)}" style="display:inline-block;margin:8px 0;background:#ff6b4a;color:#0d213b;text-decoration:none;font-weight:700;padding:14px 26px;border-radius:99px">${ar ? 'اختر كلمة المرور' : 'Choose your password'}</a>
<p style="margin:12px 0 0;color:#415166;font-size:14px">${ar ? `رمز الشركة: <strong dir="ltr">${escapeHtml(p.companyId)}</strong><br>يعمل الرابط لمدة ${INVITE_DAYS} أيام ولمرة واحدة. إذا لم تكن تتوقع هذه الرسالة فتجاهلها.` : `Company ID: <strong>${escapeHtml(p.companyId)}</strong><br>The link works once, for ${INVITE_DAYS} days. If you did not expect this email, ignore it.`}</p></div>`;
  };
  const html = `<!doctype html><html lang="${p.lang}"><body style="margin:0;background:#ffe9d6;font-family:'IBM Plex Sans Arabic',Tahoma,Arial,sans-serif;color:#0d213b"><div style="max-width:560px;margin:0 auto;padding:28px 16px">${block(p.lang === 'ar')}${block(p.lang !== 'ar')}</div></body></html>`;
  const lines = {
    en: `Hello ${p.name},\n${p.company} added you to TeamFlow. Choose your password: ${p.url}\nCompany ID: ${p.companyId}. The link works once, for ${INVITE_DAYS} days.`,
    ar: `أهلاً ${p.name}،\nأضافتك ${p.company} إلى TeamFlow. اختر كلمة المرور: ${p.url}\nرمز الشركة: ${p.companyId}. يعمل الرابط لمدة ${INVITE_DAYS} أيام ولمرة واحدة.`,
  };
  const subject = (p.lang === 'ar' ? `دعوة من ${p.company} للانضمام إلى TeamFlow` : `${p.company} invited you to TeamFlow`).replace(/[\r\n]+/g, ' ');
  return { subject, html, text: p.lang === 'ar' ? `${lines.ar}\n\n${lines.en}` : `${lines.en}\n\n${lines.ar}` };
}

/** Emails a personal link to someone the admin has already added. Adding them is what uses a place in the plan. */
export async function sendInvite(deps: InviteDeps, callerUid: string, input: { userId?: unknown; lang?: unknown }) {
  const { db, auth, now } = deps;
  const userId = String(input.userId || '');
  if (!/^[\w-]{1,128}$/.test(userId)) throw new InviteError('BAD_REQUEST');
  const [caller, target] = (await Promise.all([callerUid, userId].map((id) => db.collection('users').doc(id).get()))).map((s) => s.data());
  if (!caller || !isActive(caller)) throw new InviteError('FORBIDDEN', 403);
  if (!target) throw new InviteError('NOT_FOUND', 404);
  const cid = code(target.companyId);
  const company = cid ? (await db.collection('companies').doc(cid).get()).data() : undefined;
  const allowed =
    (caller.role === 'admin' && (code(caller.companyId) === cid || (Array.isArray(caller.allowedCompanies) && caller.allowedCompanies.map(code).includes(cid)))) ||
    company?.ownerId === callerUid;
  if (!cid || !allowed || !hasWorkplaceFeatures(cid)) throw new InviteError('FORBIDDEN', 403);
  if (!isActive(target)) throw new InviteError('NOT_ACTIVE', 409);

  const account = await auth.getUser(userId).catch(() => null);
  if (!account?.email) throw new InviteError('NOT_FOUND', 404);
  const userRef = db.collection('users').doc(userId);
  if (account.metadata?.lastSignInTime) {
    await userRef.update({ joinedAt: target.joinedAt || now.toISOString() });
    throw new InviteError('ALREADY_JOINED', 409);
  }

  const ref = db.collection('invites').doc(userId);
  const secret = randomBytes(24).toString('hex');
  const sends = await db.runTransaction(async (tx) => {
    const old = (await tx.get(ref)).data();
    if (old?.sent && now.getTime() - old.at < 60_000) throw new InviteError('TOO_SOON', 429);
    if ((old?.sends || 0) >= MAX_SENDS) throw new InviteError('TOO_MANY', 429);
    const count = (old?.sends || 0) + 1;
    tx.set(ref, { companyId: cid, hash: hash(secret), at: now.getTime(), expires: now.getTime() + INVITE_DAYS * DAY, sends: count, sent: false });
    return count;
  });

  let sent = true;
  try {
    await deps.sendEmail(account.email, inviteEmail({
      name: String(target.name || ''), company: String(company?.name || company?.companyName || cid), companyId: cid,
      url: `${deps.appUrl}/#/login?invite=${userId}.${secret}`, lang: input.lang === 'ar' ? 'ar' : 'en',
    }));
  } catch (err: any) {
    sent = false;
    console.warn('[Invite] Email failed:', err?.message || err);
  }
  await Promise.all([ref.update({ sent }), userRef.update({ invitedAt: now.toISOString(), inviteSent: sent })]);
  return { sent, sends };
}

async function open(deps: InviteDeps, token: unknown) {
  const [userId, secret] = String(token || '').split('.');
  if (!/^[\w-]{1,128}$/.test(userId || '') || !/^[0-9a-f]{48}$/.test(secret || '')) throw new InviteError('INVALID_LINK', 410);
  const { db, auth, now } = deps;
  const [invite, user] = (await Promise.all([db.collection('invites').doc(userId).get(), db.collection('users').doc(userId).get()])).map((s) => s.data());
  if (!invite || invite.hash !== hash(secret) || invite.expires < now.getTime() || !user || !isActive(user) || code(user.companyId) !== invite.companyId) throw new InviteError('INVALID_LINK', 410);
  const account = await auth.getUser(userId).catch(() => null);
  if (!account?.email || account.metadata?.lastSignInTime) throw new InviteError('INVALID_LINK', 410);
  const company = (await db.collection('companies').doc(invite.companyId).get()).data();
  return { userId, hash: invite.hash as string, email: account.email, name: String(user.name || ''), companyId: invite.companyId as string, company: String(company?.name || company?.companyName || invite.companyId) };
}

/** What the page shows before the person chooses a password. */
export async function readInvite(deps: InviteDeps, token: unknown) {
  const { email, name, companyId, company } = await open(deps, token);
  return { email, name, companyId, company };
}

/** Saves the chosen password. The link stops working straight after. */
export async function acceptInvite(deps: InviteDeps, token: unknown, password: unknown) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) throw new InviteError('WEAK_PASSWORD');
  const { userId, hash: expected, email, companyId } = await open(deps, token);
  const ref = deps.db.collection('invites').doc(userId);
  // Claimed first, so the same link opened twice cannot set two passwords
  const invite = await deps.db.runTransaction(async (tx) => {
    const now = (await tx.get(ref)).data();
    if (now?.hash !== expected) throw new InviteError('INVALID_LINK', 410);
    tx.update(ref, { hash: '' });
    return now;
  });
  try {
    await deps.auth.updateUser(userId, { password });
  } catch (err) {
    await ref.update({ hash: invite!.hash });
    throw err;
  }
  await deps.db.collection('users').doc(userId).update({ joinedAt: deps.now.toISOString() });
  return { email, companyId };
}
