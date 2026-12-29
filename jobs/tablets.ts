import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { hasWorkplaceFeatures } from '../utils/companyAccess.js';
import { InviteError } from './invites.js';

export interface TabletDeps {
  db: Firestore;
  auth: Pick<Auth, 'getUserByEmail' | 'createUser' | 'deleteUser'>;
  now: Date;
}

const code = (v: unknown) => String(v || '').trim().toUpperCase();
const isActive = (u: any) => Boolean(u) && u.disabled !== true && !['pending', 'suspended'].includes(u.activationStatus);

/**
 * Adds a shared clock-in tablet to the admin's own company. It is always an employee account marked as a tablet,
 * which only opens the names and PIN screen, so it uses no place in the plan. Subscriptions are never written here.
 */
export async function addTablet(deps: TabletDeps, callerUid: string, input: { name?: unknown; email?: unknown; password?: unknown }) {
  const { db, auth, now } = deps;
  const name = String(input.name || '').trim().slice(0, 150);
  const email = String(input.email || '').trim().toLowerCase();
  const password = typeof input.password === 'string' ? input.password : '';
  if (!name) throw new InviteError('BAD_REQUEST');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw new InviteError('INVALID_EMAIL');
  if (password.length < 8 || password.length > 128) throw new InviteError('WEAK_PASSWORD');

  const caller = (await db.collection('users').doc(callerUid).get()).data();
  const cid = code(caller?.companyId);
  if (!isActive(caller) || caller!.role !== 'admin' || !cid || !hasWorkplaceFeatures(cid)) throw new InviteError('FORBIDDEN', 403);
  const company = (await db.collection('companies').doc(cid).get()).data();
  if (!company) throw new InviteError('FORBIDDEN', 403);

  const taken = await auth.getUserByEmail(email).catch((err: any) => { if (err?.code === 'auth/user-not-found') return null; throw err; });
  if (taken) throw new InviteError('EMAIL_IN_USE', 409);

  const others = (await db.collection('users').where('companyId', '==', cid).get()).docs.map((d) => String(d.data().employeeId || ''));
  let n = 1;
  while (others.includes(`TABLET-${n}`)) n++;

  const { uid } = await auth.createUser({ email, password, displayName: name, emailVerified: false });
  try {
    const at = now.toISOString();
    const batch = db.batch();
    batch.set(db.collection('users').doc(uid), {
      name, email, employeeId: `TABLET-${n}`, department: 'Operations', role: 'employee', workflowRoles: [], isKiosk: true,
      disabled: false, activationStatus: 'active', companyId: cid, company: company.name || company.companyName || cid,
      avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=random`,
    });
    // "Left in 2000" keeps a device out of payroll, the same as the switch in the edit window does
    batch.set(db.collection('employee_private').doc(uid), { userId: uid, companyId: cid, grossSalary: 0, standardHours: 0, leavingDate: '2000-01-01', updatedAt: at });
    batch.set(db.collection('company_memberships').doc(`${cid}_${uid}`), {
      id: `${cid}_${uid}`, companyId: cid, userId: uid, role: 'employee', status: 'active', isOwner: false, workflowRoles: [], createdAt: at, updatedAt: at,
    });
    await batch.commit();
  } catch (err) {
    await auth.deleteUser(uid).catch(() => {});
    throw err;
  }
  return { uid };
}
