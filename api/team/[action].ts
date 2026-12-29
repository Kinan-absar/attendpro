import { createHash } from 'crypto';
import { getAuth } from 'firebase-admin/auth';
import { approveDeviceSignIn, collectDeviceSignIn, DeviceError, makeIconPass, openIconPass, startDeviceSignIn } from '../../jobs/deviceSignIn.js';
import { acceptInvite, InviteError, readInvite, sendInvite } from '../../jobs/invites.js';
import { addTablet } from '../../jobs/tablets.js';
import { serverDeps } from '../../jobs/tick.js';

/** Invitations (an admin sends one, the person chooses a password) and signing in on a computer with a phone. */
export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ code: 'BAD_REQUEST' });
  try {
    const base = serverDeps();
    const auth = getAuth();
    const deps = { db: base.db, auth, now: base.now, appUrl: base.appUrl, sendEmail: base.sendEmail };
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const device = { db: base.db, auth, now: base.now, secret: createHash('sha256').update(process.env.FIREBASE_SERVICE_ACCOUNT_KEY || '').digest('hex') };
    switch (String(req.query?.action || '')) {
      case 'invite': {
        const token = String(req.headers?.authorization || '').replace(/^Bearer /, '');
        const caller = await auth.verifyIdToken(token).catch(() => null);
        if (!caller) throw new InviteError('SIGN_IN', 401);
        return res.status(200).json(await sendInvite(deps, caller.uid, body));
      }
      case 'tablet': {
        const token = String(req.headers?.authorization || '').replace(/^Bearer /, '');
        const caller = await auth.verifyIdToken(token, true).catch(() => null);
        if (!caller) throw new InviteError('SIGN_IN', 401);
        return res.status(200).json(await addTablet(deps, caller.uid, body));
      }
      case 'invite-info':
        return res.status(200).json(await readInvite(deps, body.token));
      case 'accept':
        return res.status(200).json(await acceptInvite(deps, body.token, body.password));
      case 'device-start':
        return res.status(200).json(startDeviceSignIn(device, body, { userAgent: String(req.headers?.['user-agent'] || ''), country: String(req.headers?.['x-vercel-ip-country'] || '') }));
      case 'icon-pass':
      case 'device-approve': {
        const token = String(req.headers?.authorization || '').replace(/^Bearer /, '');
        // `true` also refuses people who were signed out everywhere or whose account was switched off
        const caller = await auth.verifyIdToken(token, true).catch(() => null);
        if (!caller) throw new DeviceError('SIGN_IN', 401);
        return res.status(200).json(await (req.query.action === 'icon-pass' ? makeIconPass : approveDeviceSignIn)(device, caller.uid, body));
      }
      case 'device-collect':
        return res.status(200).json(await collectDeviceSignIn(device, body));
      case 'icon-open':
        return res.status(200).json(await openIconPass(device, body));
      default:
        throw new InviteError('NOT_FOUND', 404);
    }
  } catch (err: any) {
    if (err instanceof InviteError || err instanceof DeviceError) return res.status(err.status).json({ code: err.code });
    console.error('[Team]', err?.message || err);
    return res.status(500).json({ code: 'FAILED' });
  }
}
