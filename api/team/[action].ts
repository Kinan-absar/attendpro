import { getAuth } from 'firebase-admin/auth';
import { acceptInvite, InviteError, readInvite, sendInvite } from '../../jobs/invites.js';
import { serverDeps } from '../../jobs/tick.js';

/** Invitations: an admin sends one, and the invited person opens it and chooses a password. */
export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ code: 'BAD_REQUEST' });
  try {
    const base = serverDeps();
    const auth = getAuth();
    const deps = { db: base.db, auth, now: base.now, appUrl: base.appUrl, sendEmail: base.sendEmail };
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    switch (String(req.query?.action || '')) {
      case 'invite': {
        const token = String(req.headers?.authorization || '').replace(/^Bearer /, '');
        const caller = await auth.verifyIdToken(token).catch(() => null);
        if (!caller) throw new InviteError('SIGN_IN', 401);
        return res.status(200).json(await sendInvite(deps, caller.uid, body));
      }
      case 'invite-info':
        return res.status(200).json(await readInvite(deps, body.token));
      case 'accept':
        return res.status(200).json(await acceptInvite(deps, body.token, body.password));
      default:
        throw new InviteError('NOT_FOUND', 404);
    }
  } catch (err: any) {
    if (err instanceof InviteError) return res.status(err.status).json({ code: err.code });
    console.error('[Invite]', err?.message || err);
    return res.status(500).json({ code: 'FAILED' });
  }
}
