import crypto from 'crypto';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import type {
  BillingAuditLog,
  BillingInterval,
  BillingTransaction,
  CheckoutIntent,
  PayPalWebhookEvent,
  PlanId,
  PlatformDashboardMetrics,
  SubscriptionRecord,
  SubscriptionStatus,
  User,
} from '../types.js';
import {
  CHECKOUT_INTENT_TTL_HOURS,
  DEFAULT_GRACE_PERIOD_DAYS,
  FREE_PLAN_MAX_USERS,
  INTERNAL_ABSAR_COMPANY_ID,
  INTERNAL_UNLIMITED_SEATS,
  SAAS_PLANS,
  buildAbsarInternalSubscription,
  buildFreeSubscription,
  calculateGracePeriodEnd,
  calculatePaidThrough,
  canonicalCompanyCodeKey,
  generateCompanyCode,
  getCompanyMembershipDocId,
  getPlan,
  getPlanMonthlyEquivalentUsd,
  getPlanPriceUsd,
  hasPaidAccessRemaining,
  isFreeCompanySub,
  isGraceActive,
  isInternalCompanySub,
  isPaidPlanId,
  isSeatWithinLimit,
  isSubscriptionOperational,
  isValidBillingInterval,
  isValidPlanId,
  normalizeCompanyCode,
  resolveMatchingCompanyId,
  sanitizeStatus,
  seatLimitErrorMessage,
} from '../utils/saasPlans.js';
import {
  renderBillingLifecycleEmail,
  renderWelcomeActivationEmail,
} from '../utils/saasEmails.js';
import { buildDefaultWorkflowSeeds } from '../utils/workflowEngine.js';
import type { PayPalClientLike } from './paypalClient.js';

export interface AuthAdminLike {
  getUserByEmail(email: string): Promise<{ uid: string; email?: string }>;
  createUser(props: {
    email: string;
    displayName?: string;
    emailVerified?: boolean;
    password?: string;
  }): Promise<{ uid: string; email?: string }>;
  deleteUser?(uid: string): Promise<void>;
  generatePasswordResetLink(email: string, actionCodeSettings?: { url: string }): Promise<string>;
}

export interface EmailSenderFn {
  (params: {
    recipients: Array<{ email: string; name?: string }>;
    subject: string;
    html: string;
    text: string;
  }): Promise<{ provider: 'smtp' | 'resend' | 'none'; sent: number; failed: number; error?: string }>;
}

export interface SaasServiceDeps {
  db: Firestore;
  paypal: PayPalClientLike;
  auth: AuthAdminLike | null;
  sendEmails: EmailSenderFn;
  now?: () => Date;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SAFE_DOC_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const WEBHOOK_LEASE_MS = 5 * 60_000;

export function isActiveCompanyUserDoc(data: Record<string, any> | undefined | null): boolean {
  if (!data) return false;
  if (data.disabled === true) return false;
  if (data.activationStatus === 'pending' || data.activationStatus === 'suspended') return false;
  return true;
}

/** A shared clock-in tablet is a device, not a person, so it never uses a place in the plan. */
export function isTabletDoc(data: Record<string, any> | undefined | null): boolean {
  return data?.isKiosk === true && data.role !== 'admin';
}

function usesPlace(data: Record<string, any> | undefined | null): boolean {
  return isActiveCompanyUserDoc(data) && !isTabletDoc(data);
}

function parseMoney(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Number(n.toFixed(2)) : 0;
}

function parseStrictPositiveMoney(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Number(n.toFixed(2));
}

function parseIsoMs(value: unknown): number {
  if (typeof value !== 'string' || !value.trim()) return 0;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : 0;
}

function toTimestampOrNull(iso: string | null | undefined): Timestamp | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return Timestamp.fromDate(d);
}

function splitName(fullName: string): { givenName: string; surname: string } {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  return {
    givenName: parts[0] || 'Owner',
    surname: parts.slice(1).join(' ') || '',
  };
}

function makeIntentId(): string {
  return `ci_${crypto.randomBytes(12).toString('hex')}`;
}

function makeLogId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
}

function mapAuthNotFound(err: any): boolean {
  const code = String(err?.code || '');
  return code === 'auth/user-not-found';
}

export class SaasServiceError extends Error {
  status: number;
  code: string;
  details?: Record<string, any>;

  constructor(message: string, status = 400, code = 'SAAS_ERROR', details?: Record<string, any>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class SaasService {
  private readonly db: Firestore;
  private readonly paypal: PayPalClientLike;
  private readonly auth: AuthAdminLike | null;
  private readonly sendEmails: EmailSenderFn;
  private readonly now: () => Date;

  constructor(deps: SaasServiceDeps) {
    this.db = deps.db;
    this.paypal = deps.paypal;
    this.auth = deps.auth;
    this.sendEmails = deps.sendEmails;
    this.now = deps.now || (() => new Date());
  }

  private nowIso(): string {
    return this.now().toISOString();
  }

  private async writeAuditLog(entry: Omit<BillingAuditLog, 'id' | 'createdAt'>): Promise<void> {
    const id = makeLogId('audit');
    const docData: BillingAuditLog = {
      id,
      ...entry,
      createdAt: this.nowIso(),
    };
    await this.db.collection('billing_audit_logs').doc(id).set(docData);
  }

  getPublicPlansCatalog() {
    const paypalCfg = this.paypal.getConfig();
    return {
      plans: SAAS_PLANS,
      currency: 'USD' as const,
      freeTrial: false,
      paypalEnv: paypalCfg.env,
      paypalConfigured: paypalCfg.configured,
    };
  }

  async countCompanyActiveUsers(companyId: string): Promise<number> {
    const cid = normalizeCompanyCode(companyId);
    if (!cid) return 0;
    const snap = await this.db.collection('users').where('companyId', '==', cid).get();
    let count = 0;
    for (const docSnap of snap.docs) {
      if (usesPlace(docSnap.data())) {
        count++;
      }
    }
    return count;
  }

  /**
   * Lazily and atomically synchronizes expired commercial subscription states
   * (grace_period -> suspended, expired cancelled/active -> expired).
   * Never modifies ABSAR or explicitly approved internal companies.
   */
  async syncSubscriptionExpiration(companyId: string): Promise<SubscriptionRecord | null> {
    const cid = normalizeCompanyCode(companyId);
    if (!cid || cid === INTERNAL_ABSAR_COMPANY_ID) return null;

    const subRef = this.db.collection('subscriptions').doc(cid);
    const compRef = this.db.collection('companies').doc(cid);
    const now = this.now();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();

    const transition = await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(subRef);
      if (!snap.exists) return { sub: null as SubscriptionRecord | null, changed: false as const };
      const sub = snap.data() as SubscriptionRecord;
      if (isInternalCompanySub(cid, sub) || isFreeCompanySub(sub)) {
        return { sub, changed: false as const };
      }

      let nextStatus: SubscriptionStatus | null = null;
      let action = '';
      if (sub.status === 'grace_period' && !isGraceActive(sub.gracePeriodEnd, nowMs)) {
        nextStatus = 'suspended';
        action = 'subscription_grace_expired';
      } else if (sub.status === 'cancelled' && !hasPaidAccessRemaining(sub.paidThrough, nowMs)) {
        nextStatus = 'expired';
        action = 'subscription_cancelled_expired';
      } else if (
        sub.status === 'active' &&
        sub.paidThrough &&
        !hasPaidAccessRemaining(sub.paidThrough, nowMs)
      ) {
        nextStatus = 'expired';
        action = 'subscription_period_expired';
      }

      if (!nextStatus) {
        return { sub, changed: false as const };
      }

      const patch: Partial<SubscriptionRecord> = {
        status: nextStatus,
        updatedAt: nowIso,
      };
      if (nextStatus === 'suspended') {
        patch.gracePeriodEndTs = null;
      }

      tx.update(subRef, patch);
      const compSnap = await tx.get(compRef);
      if (compSnap.exists) {
        tx.update(compRef, { subscriptionStatus: nextStatus, updatedAt: nowIso });
      }
      return {
        sub: { ...sub, ...patch },
        changed: true as const,
        previousStatus: sub.status,
        nextStatus,
        action,
      };
    });

    if (transition.changed) {
      await this.writeAuditLog({
        companyId: cid,
        action: transition.action,
        actorUid: 'system',
        actorType: 'system',
        details: {
          previousStatus: transition.previousStatus,
          nextStatus: transition.nextStatus,
          paidThrough: transition.sub?.paidThrough || null,
          gracePeriodEnd: transition.sub?.gracePeriodEnd || null,
        },
      });
    }

    return transition.sub;
  }

  async checkSeatAvailability(companyId: string, delta = 1) {
    const cid = normalizeCompanyCode(companyId);
    if (!cid) throw new SaasServiceError('Invalid companyId.', 400, 'INVALID_COMPANY');

    const syncedSub = await this.syncSubscriptionExpiration(cid);
    const subSnap = syncedSub ? null : await this.db.collection('subscriptions').doc(cid).get();
    const sub = syncedSub ?? (subSnap?.exists ? (subSnap.data() as SubscriptionRecord) : null);
    const activeCount = await this.countCompanyActiveUsers(cid);
    const reservedSeats = Math.max(0, Math.floor(Number(sub?.reservedSeats || 0)));
    const isInternal = isInternalCompanySub(cid, sub);
    const operational = isSubscriptionOperational(sub, this.now().getTime(), cid);
    const maxUsers = isInternal ? INTERNAL_UNLIMITED_SEATS : Number(sub?.maxActiveUsers ?? 0);
    const check = isSeatWithinLimit({
      currentActiveCount: activeCount + reservedSeats,
      delta,
      maxActiveUsers: maxUsers,
      isInternal,
    });

    return {
      companyId: cid,
      planId: sub?.planId || (isInternal ? 'internal' : 'starter'),
      subscriptionStatus: sub?.status || (isInternal ? 'internal' : 'expired'),
      isInternal,
      operational,
      activeUserCount: activeCount,
      reservedSeats,
      maxActiveUsers: maxUsers,
      availableSeats: operational ? check.remaining : 0,
      projectedActiveCount: check.projected,
      allowed: isInternal || (operational && check.allowed),
    };
  }

  /**
   * Atomically verifies subscription status and reserves 1 seat inside a Firestore transaction.
   * Prevents concurrent creation/import requests from exceeding purchased seat limits.
   */
  private async reserveSeatInTransaction(companyId: string): Promise<{
    isInternal: boolean;
    companyName: string;
    planId: PlanId | 'internal';
    maxActiveUsers: number;
    reserved: boolean;
  }> {
    const cid = normalizeCompanyCode(companyId);
    if (!cid) throw new SaasServiceError('Invalid companyId.', 400, 'INVALID_COMPANY');

    await this.syncSubscriptionExpiration(cid);

    const subRef = this.db.collection('subscriptions').doc(cid);
    const compRef = this.db.collection('companies').doc(cid);
    const usersQuery = this.db.collection('users').where('companyId', '==', cid);
    const nowMs = this.now().getTime();
    const nowIso = this.nowIso();

    try {
      return await this.db.runTransaction(async (tx) => {
        const [subSnap, compSnap, usersSnap] = await Promise.all([
          tx.get(subRef),
          tx.get(compRef),
          tx.get(usersQuery),
        ]);
        const sub = subSnap.exists ? (subSnap.data() as SubscriptionRecord) : null;
        const companyName = String(compSnap.data()?.name || compSnap.data()?.companyName || cid);
        const isInternal = isInternalCompanySub(cid, sub);

        if (isInternal) {
          return {
            isInternal: true,
            companyName,
            planId: 'internal' as const,
            maxActiveUsers: INTERNAL_UNLIMITED_SEATS,
            reserved: false,
          };
        }

        if (!sub) {
          throw new SaasServiceError(
            'No active commercial subscription found for this company. Please complete subscription checkout first.',
            403,
            'SUBSCRIPTION_REQUIRED'
          );
        }

        if (!isSubscriptionOperational(sub, nowMs, cid)) {
          throw new SaasServiceError(
            `Your subscription is currently ${sub.status}. Please renew or restore billing to add or activate employees.`,
            403,
            'SUBSCRIPTION_INACTIVE',
            { subscriptionStatus: sub.status }
          );
        }

        let activeCount = 0;
        for (const d of usersSnap.docs) {
          if (usesPlace(d.data())) activeCount++;
        }
        const reservedSeats = Math.max(0, Math.floor(Number(sub.reservedSeats || 0)));
        const maxActiveUsers = Math.max(0, Math.floor(Number(sub.maxActiveUsers || 0)));
        const check = isSeatWithinLimit({
          currentActiveCount: activeCount + reservedSeats,
          delta: 1,
          maxActiveUsers,
          isInternal: false,
        });

        if (!check.allowed) {
          throw new SaasServiceError(
            seatLimitErrorMessage(sub.planId, maxActiveUsers),
            403,
            'SEAT_LIMIT_REACHED',
            {
              planId: sub.planId,
              activeUserCount: activeCount,
              reservedSeats,
              maxActiveUsers,
            }
          );
        }

        tx.update(subRef, {
          reservedSeats: reservedSeats + 1,
          activeUserCount: activeCount,
          updatedAt: nowIso,
        });

        return {
          isInternal: false,
          companyName,
          planId: sub.planId,
          maxActiveUsers,
          reserved: true,
        };
      });
    } catch (err: any) {
      if (err instanceof SaasServiceError && (err.code === 'SEAT_LIMIT_REACHED' || err.code === 'SUBSCRIPTION_INACTIVE')) {
        await this.writeAuditLog({
          companyId: cid,
          action: 'seat_limit_denied',
          actorUid: 'system',
          actorType: 'system',
          details: { code: err.code, ...(err.details || {}) },
        });
      }
      throw err;
    }
  }

  private async releaseSeatReservation(companyId: string): Promise<void> {
    const cid = normalizeCompanyCode(companyId);
    if (!cid || cid === INTERNAL_ABSAR_COMPANY_ID) return;
    const subRef = this.db.collection('subscriptions').doc(cid);
    try {
      await this.db.runTransaction(async (tx) => {
        const snap = await tx.get(subRef);
        if (!snap.exists) return;
        const current = Math.max(0, Math.floor(Number(snap.data()?.reservedSeats || 0)));
        if (current > 0) {
          tx.update(subRef, { reservedSeats: current - 1, updatedAt: this.nowIso() });
        }
      });
    } catch (err: any) {
      console.warn('[SaaS] Seat reservation release warning:', err?.message || err);
    }
  }

  /**
   * Server-authoritative atomic employee creation with strict seat enforcement.
   * Uses transactional seat reservation + Auth creation + transactional Firestore commit
   * with compensating Auth rollback if persistence fails.
   */
  async adminCreateCompanyUser(params: {
    companyId: string;
    actorUid: string;
    actorEmail?: string;
    userData: Partial<User>;
    password?: string;
    sendPasswordSetupEmail?: boolean;
    appOrigin: string;
  }): Promise<{ uid: string; invitationSent: boolean; invitationError?: string; activeUserCount: number }> {
    const cid = normalizeCompanyCode(params.companyId);
    if (!cid) throw new SaasServiceError('Invalid companyId.', 400, 'INVALID_COMPANY');

    const normalizedEmail = String(params.userData.email || '').trim().toLowerCase();
    if (!EMAIL_REGEX.test(normalizedEmail)) {
      throw new SaasServiceError('A valid employee email address is required.', 400, 'INVALID_EMAIL');
    }

    const willBeDisabled = params.userData.disabled === true;
    const resolvedActivation: 'active' | 'pending' | 'suspended' =
      params.userData.activationStatus === 'pending' || params.userData.activationStatus === 'suspended'
        ? params.userData.activationStatus
        : willBeDisabled
          ? 'suspended'
          : 'active';
    const consumesSeat = !willBeDisabled && resolvedActivation === 'active';

    // Check email duplicate within company first
    const existingQuery = await this.db
      .collection('users')
      .where('companyId', '==', cid)
      .where('email', '==', normalizedEmail)
      .get();
    if (!existingQuery.empty) {
      throw new SaasServiceError(
        `The employee with email "${normalizedEmail}" is already registered in your company.`,
        409,
        'EMAIL_EXISTS'
      );
    }

    if (!this.auth) {
      throw new SaasServiceError(
        'Firebase Admin Auth is unavailable to create employee accounts.',
        503,
        'ADMIN_AUTH_UNAVAILABLE'
      );
    }

    // Reserve seat transactionally BEFORE creating Auth account
    let seatReserved = false;
    let companyName = cid;
    let isInternal = cid === INTERNAL_ABSAR_COMPANY_ID;
    if (consumesSeat) {
      const reservation = await this.reserveSeatInTransaction(cid);
      seatReserved = reservation.reserved;
      companyName = reservation.companyName;
      isInternal = reservation.isInternal;
    } else {
      const compSnap = await this.db.collection('companies').doc(cid).get();
      if (compSnap.exists) {
        companyName = String(compSnap.data()?.name || compSnap.data()?.companyName || cid);
      }
    }

    let createdAuthUid: string | null = null;
    try {
      // Ensure Auth account does not already exist
      try {
        await this.auth.getUserByEmail(normalizedEmail);
        throw new SaasServiceError(
          `The email address "${normalizedEmail}" is already registered in the system.`,
          409,
          'EMAIL_IN_USE'
        );
      } catch (err: any) {
        if (err instanceof SaasServiceError) throw err;
        if (!mapAuthNotFound(err)) throw err;
      }

      const rawPassword =
        typeof params.password === 'string' && params.password.length >= 6
          ? params.password
          : crypto.randomBytes(18).toString('base64url') + '!A1';
      const created = await this.auth.createUser({
        email: normalizedEmail,
        displayName: String(params.userData.name || 'New Staff').trim().slice(0, 150),
        emailVerified: false,
        password: rawPassword,
      });
      createdAuthUid = created.uid;

      const cleanManagerId = String(params.userData.managerId || '').trim();
      const cleanManagerName = String(params.userData.managerName || '').trim();
      const cleanMobile = String(params.userData.mobileNumber || '').trim();
      const cleanJobTitle = String(params.userData.jobTitle || '').trim();
      const cleanJoiningDate = String(params.userData.joiningDate || '').trim();
      const normalizedIban = params.userData.ibanNumber
        ? String(params.userData.ibanNumber).replace(/\s+/g, '').toUpperCase()
        : undefined;
      const normalizedBankCode = params.userData.bankCode
        ? String(params.userData.bankCode).trim().toUpperCase()
        : undefined;
      const normalizedIqama = params.userData.iqamaNumber
        ? String(params.userData.iqamaNumber).trim()
        : undefined;

      const publicProfile: Record<string, any> = {
        name: String(params.userData.name || 'New Staff').trim().slice(0, 150),
        email: normalizedEmail,
        employeeId: String(params.userData.employeeId || 'Pending').trim().slice(0, 64),
        department: String(params.userData.department || 'Operations').trim().slice(0, 100),
        role: params.userData.role === 'admin' ? 'admin' : 'employee',
        workflowRoles: Array.isArray(params.userData.workflowRoles)
          ? Array.from(new Set(params.userData.workflowRoles))
          : [],
        disabled: willBeDisabled,
        activationStatus: resolvedActivation,
        company: params.userData.company || companyName,
        companyId: cid,
        avatar:
          params.userData.avatar ||
          `https://ui-avatars.com/api/?name=${encodeURIComponent(String(params.userData.name || 'User'))}&background=random`,
      };
      if (cleanManagerId) {
        publicProfile.managerId = cleanManagerId;
        if (cleanManagerName) publicProfile.managerName = cleanManagerName;
      }
      if (cleanJobTitle) publicProfile.jobTitle = cleanJobTitle;

      const nowIso = this.nowIso();
      const privateProfile: Record<string, any> = {
        userId: createdAuthUid,
        companyId: cid,
        grossSalary: Number(params.userData.grossSalary || 0),
        standardHours: Number(params.userData.standardHours || 0),
        disableOvertime: params.userData.disableOvertime ?? true,
        disableDeductions: params.userData.disableDeductions ?? false,
        isOnLeave: params.userData.isOnLeave ?? false,
        leaveStartDate: params.userData.leaveStartDate || null,
        leaveEndDate: params.userData.leaveEndDate || null,
        basicSalary:
          params.userData.basicSalary !== undefined && params.userData.basicSalary !== null
            ? Number(params.userData.basicSalary)
            : 0,
        housingAllowance:
          params.userData.housingAllowance !== undefined && params.userData.housingAllowance !== null
            ? Number(params.userData.housingAllowance)
            : 0,
        otherAllowances:
          params.userData.otherAllowances !== undefined && params.userData.otherAllowances !== null
            ? Number(params.userData.otherAllowances)
            : 0,
        fixedDeductions:
          params.userData.fixedDeductions !== undefined && params.userData.fixedDeductions !== null
            ? Number(params.userData.fixedDeductions)
            : 0,
        updatedAt: nowIso,
      };
      if (cleanMobile) privateProfile.mobileNumber = cleanMobile;
      if (cleanJoiningDate) privateProfile.joiningDate = cleanJoiningDate;
      if (normalizedIqama) privateProfile.iqamaNumber = normalizedIqama;
      if (normalizedBankCode) privateProfile.bankCode = normalizedBankCode;
      if (normalizedIban) privateProfile.ibanNumber = normalizedIban;

      const subRef = this.db.collection('subscriptions').doc(cid);
      const compRef = this.db.collection('companies').doc(cid);
      const userRef = this.db.collection('users').doc(createdAuthUid);
      const privRef = this.db.collection('employee_private').doc(createdAuthUid);
      const membershipRef = this.db
        .collection('company_memberships')
        .doc(getCompanyMembershipDocId(cid, createdAuthUid));
      const usersQuery = this.db.collection('users').where('companyId', '==', cid);

      const finalActiveCount = await this.db.runTransaction(async (tx) => {
        const [subSnap, compSnap, usersSnap] = await Promise.all([
          tx.get(subRef),
          tx.get(compRef),
          tx.get(usersQuery),
        ]);
        let activeCount = 0;
        for (const d of usersSnap.docs) {
          if (usesPlace(d.data())) activeCount++;
        }
        const nextActive = consumesSeat ? activeCount + 1 : activeCount;
        const nextEmployeeCount = usersSnap.docs.length + 1;

        tx.set(userRef, publicProfile);
        tx.set(privRef, privateProfile);
        tx.set(membershipRef, {
          id: getCompanyMembershipDocId(cid, createdAuthUid),
          companyId: cid,
          userId: createdAuthUid,
          role: publicProfile.role,
          status: resolvedActivation,
          isOwner: false,
          workflowRoles: publicProfile.workflowRoles,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        if (compSnap.exists) {
          tx.update(compRef, {
            employeeCount: nextEmployeeCount,
            activeUserCount: nextActive,
            updatedAt: nowIso,
          });
        }
        if (subSnap.exists && !isInternal) {
          const currentReserved = Math.max(0, Math.floor(Number(subSnap.data()?.reservedSeats || 0)));
          tx.update(subRef, {
            reservedSeats: seatReserved ? Math.max(0, currentReserved - 1) : currentReserved,
            activeUserCount: nextActive,
            updatedAt: nowIso,
          });
        }
        return nextActive;
      });
      seatReserved = false;

      let invitationSent = false;
      let invitationError: string | undefined;
      if (params.sendPasswordSetupEmail) {
        try {
          const setupLink = await this.auth.generatePasswordResetLink(normalizedEmail, {
            url: `${params.appOrigin}/#/login`,
          });
          const emailResult = await this.sendEmails({
            recipients: [{ email: normalizedEmail, name: publicProfile.name }],
            subject: `Set up your ${companyName} TeamFlow account`,
            html: `<p>Hello ${publicProfile.name},</p><p>Your TeamFlow account for <strong>${companyName}</strong> (Company ID: <strong>${cid}</strong>) has been created.</p><p><a href="${setupLink}">Set Your Password</a></p>`,
            text: `Hello ${publicProfile.name},\n\nYour TeamFlow account for ${companyName} (Company ID: ${cid}) has been created.\nSet your password: ${setupLink}`,
          });
          invitationSent = emailResult.sent > 0;
          if (!invitationSent) {
            invitationError = emailResult.error || 'Email provider not configured.';
          }
        } catch (inviteErr: any) {
          invitationError = inviteErr?.message || 'Failed to send setup email.';
        }
      }

      await this.writeAuditLog({
        companyId: cid,
        action: 'company_user_created',
        actorUid: params.actorUid,
        actorEmail: params.actorEmail || null,
        actorType: 'company_owner',
        details: {
          createdUid: createdAuthUid,
          role: publicProfile.role,
          consumesSeat,
          activeUserCount: finalActiveCount,
        },
      });

      return {
        uid: createdAuthUid,
        invitationSent,
        ...(invitationError ? { invitationError } : {}),
        activeUserCount: finalActiveCount,
      };
    } catch (err) {
      if (createdAuthUid && typeof this.auth.deleteUser === 'function') {
        await this.auth.deleteUser(createdAuthUid).catch(() => {});
      }
      if (seatReserved) {
        await this.releaseSeatReservation(cid);
      }
      throw err;
    }
  }

  /**
   * Server-authoritative atomic activation or status change for an existing company user.
   * Enforces subscription expiration and active seat limit atomically inside a Firestore transaction.
   */
  async adminSetCompanyUserStatus(params: {
    companyId: string;
    targetUserId: string;
    actorUid: string;
    actorEmail?: string;
    disabled?: boolean;
    activationStatus?: 'active' | 'pending' | 'suspended';
  }): Promise<{ userId: string; disabled: boolean; activationStatus: 'active' | 'pending' | 'suspended'; activeUserCount: number }> {
    const cid = normalizeCompanyCode(params.companyId);
    const targetUid = String(params.targetUserId || '').trim();
    if (!cid || !SAFE_DOC_ID_REGEX.test(targetUid)) {
      throw new SaasServiceError('Invalid companyId or userId.', 400, 'INVALID_INPUT');
    }

    await this.syncSubscriptionExpiration(cid);

    const subRef = this.db.collection('subscriptions').doc(cid);
    const compRef = this.db.collection('companies').doc(cid);
    const targetRef = this.db.collection('users').doc(targetUid);
    const usersQuery = this.db.collection('users').where('companyId', '==', cid);
    const nowMs = this.now().getTime();
    const nowIso = this.nowIso();

    const result = await this.db.runTransaction(async (tx) => {
      const [subSnap, compSnap, targetSnap, usersSnap] = await Promise.all([
        tx.get(subRef),
        tx.get(compRef),
        tx.get(targetRef),
        tx.get(usersQuery),
      ]);

      if (!targetSnap.exists) {
        throw new SaasServiceError('Employee profile not found.', 404, 'USER_NOT_FOUND');
      }
      const targetData = targetSnap.data() || {};
      if (normalizeCompanyCode(targetData.companyId) !== cid) {
        throw new SaasServiceError('Forbidden: Employee belongs to another company.', 403, 'CROSS_COMPANY');
      }

      const nextDisabled =
        params.disabled !== undefined
          ? params.disabled
          : params.activationStatus === 'active'
            ? false
            : Boolean(targetData.disabled);
      const nextStatus: 'active' | 'pending' | 'suspended' =
        params.activationStatus || (nextDisabled ? 'suspended' : 'active');

      const wasActive = isActiveCompanyUserDoc(targetData);
      const isTablet = isTabletDoc(targetData);
      const willBeActive = !nextDisabled && nextStatus === 'active';

      const sub = subSnap.exists ? (subSnap.data() as SubscriptionRecord) : null;
      const isInternal = isInternalCompanySub(cid, sub);

      let activeCount = 0;
      for (const d of usersSnap.docs) {
        if (usesPlace(d.data())) activeCount++;
      }

      if (!wasActive && willBeActive && !isInternal) {
        if (!sub) {
          throw new SaasServiceError(
            'No active commercial subscription found for this company.',
            403,
            'SUBSCRIPTION_REQUIRED'
          );
        }
        if (!isSubscriptionOperational(sub, nowMs, cid)) {
          throw new SaasServiceError(
            `Your subscription is currently ${sub.status}. Please renew or restore billing to activate employees.`,
            403,
            'SUBSCRIPTION_INACTIVE',
            { subscriptionStatus: sub.status }
          );
        }
        const reservedSeats = Math.max(0, Math.floor(Number(sub.reservedSeats || 0)));
        const maxActiveUsers = Math.max(0, Math.floor(Number(sub.maxActiveUsers || 0)));
        const check = isSeatWithinLimit({
          currentActiveCount: activeCount + reservedSeats,
          delta: 1,
          maxActiveUsers,
          isInternal: false,
        });
        if (!check.allowed && !isTablet) {
          throw new SaasServiceError(
            seatLimitErrorMessage(sub.planId, maxActiveUsers),
            403,
            'SEAT_LIMIT_REACHED',
            {
              planId: sub.planId,
              activeUserCount: activeCount,
              reservedSeats,
              maxActiveUsers,
            }
          );
        }
      }

      const nextActiveCount = isTablet
        ? activeCount
        : !wasActive && willBeActive
          ? activeCount + 1
          : wasActive && !willBeActive
            ? Math.max(0, activeCount - 1)
            : activeCount;

      tx.update(targetRef, {
        disabled: nextDisabled,
        activationStatus: nextStatus,
      });
      if (compSnap.exists) {
        tx.update(compRef, {
          activeUserCount: nextActiveCount,
          updatedAt: nowIso,
        });
      }
      if (subSnap.exists && !isInternal) {
        tx.update(subRef, {
          activeUserCount: nextActiveCount,
          updatedAt: nowIso,
        });
      }

      return {
        userId: targetUid,
        disabled: nextDisabled,
        activationStatus: nextStatus,
        activeUserCount: nextActiveCount,
        transitioned: wasActive !== willBeActive,
      };
    });

    if (result.transitioned) {
      await this.writeAuditLog({
        companyId: cid,
        action: result.activationStatus === 'active' && !result.disabled ? 'company_user_activated' : 'company_user_deactivated',
        actorUid: params.actorUid,
        actorEmail: params.actorEmail || null,
        actorType: 'company_owner',
        details: {
          targetUserId: targetUid,
          disabled: result.disabled,
          activationStatus: result.activationStatus,
          activeUserCount: result.activeUserCount,
        },
      });
    }

    return {
      userId: result.userId,
      disabled: result.disabled,
      activationStatus: result.activationStatus,
      activeUserCount: result.activeUserCount,
    };
  }

  async createCheckoutIntent(input: {
    companyName: unknown;
    ownerName: unknown;
    ownerEmail: unknown;
    password?: unknown;
    country: unknown;
    preferredLanguage?: unknown;
    planId: unknown;
    billingInterval: unknown;
    acceptedTerms: unknown;
    acceptedPrivacy: unknown;
    authenticatedUid?: string | null;
    authenticatedEmail?: string | null;
    // Intentionally ignore any client-supplied price/limit/status/companyId!
  }): Promise<{ intent: CheckoutIntent; existingAccountFound: boolean; authAccountCreated: boolean }> {
    const companyName = String(input.companyName || '').trim().slice(0, 120);
    const ownerName = String(input.ownerName || '').trim().slice(0, 120);
    const ownerEmail = String(input.ownerEmail || '').trim().toLowerCase().slice(0, 200);
    const country = String(input.country || '').trim().slice(0, 80);
    const preferredLanguage: 'en' | 'ar' = input.preferredLanguage === 'ar' ? 'ar' : 'en';
    const rawPassword = typeof input.password === 'string' ? input.password : '';

    if (companyName.length < 2) {
      throw new SaasServiceError('Company name must be at least 2 characters.', 400, 'INVALID_COMPANY_NAME');
    }
    if (ownerName.length < 2) {
      throw new SaasServiceError('Full name must be at least 2 characters.', 400, 'INVALID_OWNER_NAME');
    }
    if (!EMAIL_REGEX.test(ownerEmail)) {
      throw new SaasServiceError('Please enter a valid work email address.', 400, 'INVALID_EMAIL');
    }
    if (country.length < 2) {
      throw new SaasServiceError('Please select or enter your country.', 400, 'INVALID_COUNTRY');
    }
    if (!isPaidPlanId(input.planId)) {
      throw new SaasServiceError(
        input.planId === 'free'
          ? 'The Free plan does not require PayPal checkout. Please use Free workspace registration.'
          : 'Selected plan is not available for new PayPal checkouts.',
        400,
        input.planId === 'free' ? 'USE_FREE_REGISTRATION' : 'INVALID_PLAN'
      );
    }
    if (!isValidBillingInterval(input.billingInterval)) {
      throw new SaasServiceError('Selected billing interval is invalid.', 400, 'INVALID_INTERVAL');
    }
    if (input.acceptedTerms !== true || input.acceptedPrivacy !== true) {
      throw new SaasServiceError(
        'You must accept the Terms of Service and Privacy Policy to continue.',
        400,
        'TERMS_REQUIRED'
      );
    }

    // Derive authoritative pricing and limits strictly from server catalog
    const plan = getPlan(input.planId);
    const amountUsd = getPlanPriceUsd(input.planId, input.billingInterval);

    // Check existing Firebase Auth account safely so we never duplicate accounts or overwrite passwords
    let existingAuthUid: string | null = null;
    if (this.auth) {
      try {
        const existing = await this.auth.getUserByEmail(ownerEmail);
        if (existing?.uid) {
          existingAuthUid = existing.uid;
        }
      } catch (err: any) {
        if (!mapAuthNotFound(err)) {
          console.warn('[SaaS] Auth lookup warning during checkout intent:', err?.message || err);
        }
      }
    }

    const isCallerSameExistingUser = Boolean(
      existingAuthUid && input.authenticatedUid && input.authenticatedUid === existingAuthUid
    );

    // For brand-new emails with a chosen password, create the Auth account directly in Firebase Auth.
    // Passwords are NEVER persisted in Firestore, checkout_intents, logs, or emails.
    let pendingOwnerUid: string | null = null;
    let authAccountCreated = false;
    if (!existingAuthUid && rawPassword) {
      if (rawPassword.length < 8) {
        throw new SaasServiceError(
          'Password must be at least 8 characters long.',
          400,
          'WEAK_PASSWORD'
        );
      }
      if (rawPassword.length > 128) {
        throw new SaasServiceError(
          'Password must be 128 characters or fewer.',
          400,
          'INVALID_PASSWORD'
        );
      }
      if (!this.auth) {
        throw new SaasServiceError(
          'Account registration service is temporarily unavailable.',
          503,
          'ADMIN_AUTH_UNAVAILABLE'
        );
      }
      try {
        const created = await this.auth.createUser({
          email: ownerEmail,
          password: rawPassword,
          displayName: ownerName,
          emailVerified: false,
        });
        pendingOwnerUid = created.uid;
        authAccountCreated = true;
      } catch (createErr: any) {
        const code = String(createErr?.code || createErr?.errorInfo?.code || '');
        if (code.includes('email-already-exists')) {
          const existing = await this.auth.getUserByEmail(ownerEmail);
          existingAuthUid = existing.uid;
        } else {
          throw new SaasServiceError(
            createErr?.message || 'Unable to create your login account. Please try again.',
            400,
            'AUTH_CREATE_FAILED'
          );
        }
      }
    }

    // Generate a unique proposed company code that does not already exist
    let proposedCompanyId = generateCompanyCode(companyName);
    for (let i = 0; i < 4; i++) {
      const existingComp = await this.db.collection('companies').doc(proposedCompanyId).get();
      if (!existingComp.exists) break;
      proposedCompanyId = generateCompanyCode(companyName);
    }

    const now = this.now();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + CHECKOUT_INTENT_TTL_HOURS * 3_600_000).toISOString();
    const id = makeIntentId();

    const requiresLoginToLink = Boolean(existingAuthUid && !isCallerSameExistingUser);

    const intent: CheckoutIntent = {
      id,
      companyName,
      proposedCompanyId,
      ownerName,
      ownerEmail,
      country,
      preferredLanguage,
      planId: plan.id,
      billingInterval: input.billingInterval,
      amountUsd,
      currency: 'USD',
      maxActiveUsers: plan.maxActiveUsers,
      acceptedTerms: true,
      acceptedTermsAt: nowIso,
      acceptedPrivacy: true,
      existingAuthUid,
      pendingOwnerUid,
      authAccountCreated,
      requiresLoginToLink,
      paypalSubscriptionId: null,
      paypalPlanId: null,
      approvalUrl: null,
      status: 'created',
      provisioningStatus: 'not_started',
      provisionedCompanyId: null,
      provisionedOwnerUid: null,
      provisioningError: null,
      activationEmailSent: false,
      retryCount: 0,
      lastVerifiedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      expiresAt,
    };

    await this.db.collection('checkout_intents').doc(id).set(intent);
    await this.writeAuditLog({
      intentId: id,
      companyId: null,
      action: 'checkout_intent_created',
      actorUid: pendingOwnerUid || existingAuthUid || 'anonymous_prospect',
      actorEmail: ownerEmail,
      actorType: 'system',
      details: {
        planId: plan.id,
        billingInterval: input.billingInterval,
        amountUsd,
        maxActiveUsers: plan.maxActiveUsers,
        existingAccountFound: Boolean(existingAuthUid),
        authAccountCreated,
      },
    });

    return {
      intent,
      existingAccountFound: Boolean(existingAuthUid),
      authAccountCreated,
    };
  }

  /**
   * Server-authoritative permanent Free workspace registration (max 5 active users, no PayPal/card).
   * Enforces abuse protection: 1 Free company per owner email/account, verified Auth linking for
   * existing emails, and atomic/idempotent workspace initialization.
   */
  async registerFreeCompany(input: {
    companyName: unknown;
    ownerName: unknown;
    ownerEmail: unknown;
    password?: unknown;
    country: unknown;
    preferredLanguage?: unknown;
    acceptedTerms: unknown;
    acceptedPrivacy: unknown;
    authenticatedUid?: string | null;
    authenticatedEmail?: string | null;
    ipHash?: string | null;
    appOrigin: string;
  }): Promise<{
    companyId: string;
    companyName: string;
    ownerEmail: string;
    planId: 'free';
    billingInterval: 'free';
    maxActiveUsers: number;
    isFree: true;
    authAccountCreated: boolean;
    activationEmailSent: boolean;
    message: string;
  }> {
    const companyName = String(input.companyName || '').trim().slice(0, 120);
    const ownerName = String(input.ownerName || '').trim().slice(0, 120);
    const ownerEmail = String(input.ownerEmail || '').trim().toLowerCase().slice(0, 200);
    const country = String(input.country || '').trim().slice(0, 80);
    const preferredLanguage: 'en' | 'ar' = input.preferredLanguage === 'ar' ? 'ar' : 'en';
    const rawPassword = typeof input.password === 'string' ? input.password : '';

    if (companyName.length < 2) {
      throw new SaasServiceError('Company name must be at least 2 characters.', 400, 'INVALID_COMPANY_NAME');
    }
    if (ownerName.length < 2) {
      throw new SaasServiceError('Full name must be at least 2 characters.', 400, 'INVALID_OWNER_NAME');
    }
    if (!EMAIL_REGEX.test(ownerEmail)) {
      throw new SaasServiceError('Please enter a valid work email address.', 400, 'INVALID_EMAIL');
    }
    if (country.length < 2) {
      throw new SaasServiceError('Please select or enter your country.', 400, 'INVALID_COUNTRY');
    }
    if (input.acceptedTerms !== true || input.acceptedPrivacy !== true) {
      throw new SaasServiceError(
        'You must accept the Terms of Service and Privacy Policy to continue.',
        400,
        'TERMS_REQUIRED'
      );
    }

    // Abuse guard: limit to 1 Free workspace per owner email
    const existingFreeSubsSnap = await this.db
      .collection('subscriptions')
      .where('ownerEmail', '==', ownerEmail)
      .get();
    const alreadyOwnsFree = existingFreeSubsSnap.docs.some((d) => {
      const data = d.data() as SubscriptionRecord;
      return data.planId === 'free' || data.isFree === true;
    });
    if (alreadyOwnsFree) {
      throw new SaasServiceError(
        'A Free workspace is already registered with this email address. Please sign in to manage it or upgrade to a paid plan.',
        409,
        'FREE_LIMIT_REACHED'
      );
    }

    // Resolve or create Firebase Auth user safely
    let existingAuthUid: string | null = null;
    if (this.auth) {
      try {
        const existing = await this.auth.getUserByEmail(ownerEmail);
        if (existing?.uid) existingAuthUid = existing.uid;
      } catch (err: any) {
        if (!mapAuthNotFound(err)) {
          console.warn('[SaaS] Auth lookup warning during free signup:', err?.message || err);
        }
      }
    }

    if (existingAuthUid && (!input.authenticatedUid || input.authenticatedUid !== existingAuthUid)) {
      throw new SaasServiceError(
        'An account with this email already exists. Please sign in first to securely link your Free workspace.',
        409,
        'AUTH_LINK_REQUIRED',
        { ownerEmail }
      );
    }

    // Also block duplicate Free workspaces by authenticated UID
    if (existingAuthUid) {
      const ownedFreeSnap = await this.db
        .collection('subscriptions')
        .where('ownerUid', '==', existingAuthUid)
        .get();
      if (ownedFreeSnap.docs.some((d) => (d.data() as SubscriptionRecord).planId === 'free')) {
        throw new SaasServiceError(
          'Your account already owns a Free workspace. Please switch to it or upgrade to a paid plan.',
          409,
          'FREE_LIMIT_REACHED'
        );
      }
    }

    let ownerUid = existingAuthUid || '';
    let authAccountCreated = false;
    if (!ownerUid) {
      if (!rawPassword || rawPassword.length < 8) {
        throw new SaasServiceError(
          'Password must be at least 8 characters long.',
          400,
          'WEAK_PASSWORD'
        );
      }
      if (rawPassword.length > 128) {
        throw new SaasServiceError(
          'Password must be 128 characters or fewer.',
          400,
          'INVALID_PASSWORD'
        );
      }
      if (!this.auth) {
        throw new SaasServiceError(
          'Account registration service is temporarily unavailable.',
          503,
          'ADMIN_AUTH_UNAVAILABLE'
        );
      }
      try {
        const created = await this.auth.createUser({
          email: ownerEmail,
          password: rawPassword,
          displayName: ownerName,
          emailVerified: false,
        });
        ownerUid = created.uid;
        authAccountCreated = true;
      } catch (createErr: any) {
        const code = String(createErr?.code || createErr?.errorInfo?.code || '');
        if (code.includes('email-already-exists')) {
          throw new SaasServiceError(
            'An account with this email already exists. Please sign in first to create your Free workspace.',
            409,
            'AUTH_LINK_REQUIRED',
            { ownerEmail }
          );
        }
        throw new SaasServiceError(
          createErr?.message || 'Unable to create your login account. Please try again.',
          400,
          'AUTH_CREATE_FAILED'
        );
      }
    }

    // Generate unique non-colliding company code
    let companyId = generateCompanyCode(companyName);
    let foundUnique = false;
    for (let i = 0; i < 6; i++) {
      const existingComp = await this.db.collection('companies').doc(companyId).get();
      if (!existingComp.exists) {
        foundUnique = true;
        break;
      }
      companyId = generateCompanyCode(companyName);
    }
    if (!foundUnique) {
      if (authAccountCreated && this.auth?.deleteUser) {
        await this.auth.deleteUser(ownerUid).catch(() => {});
      }
      throw new SaasServiceError('Could not allocate a unique Company ID. Please try again.', 500, 'CODE_COLLISION');
    }

    const nowIso = this.nowIso();
    const ownerWorkflowRoles: Array<'admin' | 'hr_manager' | 'finance_manager' | 'ceo'> = [
      'admin',
      'hr_manager',
      'finance_manager',
      'ceo',
    ];
    const subRecord = buildFreeSubscription({
      companyId,
      companyName,
      ownerUid,
      ownerEmail,
      nowIso,
    });

    try {
      const compRef = this.db.collection('companies').doc(companyId);
      const subRef = this.db.collection('subscriptions').doc(companyId);
      const membershipId = getCompanyMembershipDocId(companyId, ownerUid);
      const membershipRef = this.db.collection('company_memberships').doc(membershipId);
      const userRef = this.db.collection('users').doc(ownerUid);
      const privRef = this.db.collection('employee_private').doc(ownerUid);
      const settingsRef = this.db.collection('settings').doc(`config_${companyId}`);

      await this.db.runTransaction(async (tx) => {
        const [compSnap, userSnap, privSnap, settingsSnap] = await Promise.all([
          tx.get(compRef),
          tx.get(userRef),
          tx.get(privRef),
          tx.get(settingsRef),
        ]);
        if (compSnap.exists) {
          throw new Error(`Company code collision detected for ${companyId}.`);
        }

        tx.set(compRef, {
          id: companyId,
          name: companyName,
          companyName,
          ownerId: ownerUid,
          ownerEmail,
          ownerName,
          country,
          preferredLanguage,
          employeeCount: 1,
          activeUserCount: 1,
          subscriptionStatus: 'active',
          planId: 'free',
          billingInterval: 'free',
          maxActiveUsers: FREE_PLAN_MAX_USERS,
          isInternal: false,
          isFree: true,
          onboardingChecklistDismissed: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        tx.set(subRef, subRecord);

        tx.set(membershipRef, {
          id: membershipId,
          companyId,
          userId: ownerUid,
          role: 'admin',
          status: 'active',
          isOwner: true,
          workflowRoles: ownerWorkflowRoles,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        if (!userSnap.exists) {
          tx.set(userRef, {
            email: ownerEmail,
            name: ownerName,
            employeeId: 'OWN-001',
            department: 'Management',
            role: 'admin',
            workflowRoles: ownerWorkflowRoles,
            disabled: false,
            activationStatus: 'active',
            company: companyName,
            companyId,
            allowedCompanies: [companyId],
            avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(ownerName)}&background=142D4E&color=ffffff`,
          });
        } else {
          const existingUserData = userSnap.data() || {};
          const prevAllowed = Array.isArray(existingUserData.allowedCompanies)
            ? existingUserData.allowedCompanies
            : existingUserData.companyId
              ? [existingUserData.companyId]
              : [];
          const nextAllowed = Array.from(new Set([...prevAllowed, companyId]));
          const patch: Record<string, any> = { allowedCompanies: nextAllowed };
          if (!existingUserData.companyId) {
            patch.companyId = companyId;
            patch.company = companyName;
            patch.role = 'admin';
            patch.workflowRoles = ownerWorkflowRoles;
            patch.disabled = false;
            patch.activationStatus = 'active';
          }
          tx.set(userRef, patch, { merge: true });
        }

        if (!privSnap.exists) {
          tx.set(privRef, {
            userId: ownerUid,
            companyId,
            grossSalary: 0,
            standardHours: 8,
            disableOvertime: true,
            disableDeductions: false,
            isOnLeave: false,
            updatedAt: nowIso,
          });
        }

        if (!settingsSnap.exists) {
          tx.set(settingsRef, {
            companyId,
            standardHours: 240,
            reportFromDate: '',
            reportToDate: '',
          });
        }
      });

      // Seed default approval workflows idempotently
      const wfExistingSnap = await this.db
        .collection('approval_workflows')
        .where('companyId', '==', companyId)
        .get();
      if (wfExistingSnap.empty) {
        const seeds = buildDefaultWorkflowSeeds(companyId, ownerUid);
        const seedTs = Timestamp.fromDate(this.now());
        for (let i = 0; i < seeds.length; i++) {
          const wfId = `wf_default_${companyId}_${i + 1}`;
          await this.db.collection('approval_workflows').doc(wfId).set({
            ...seeds[i],
            createdAt: seedTs,
            updatedAt: seedTs,
          });
        }
      }
    } catch (err: any) {
      if (authAccountCreated && this.auth?.deleteUser) {
        await this.auth.deleteUser(ownerUid).catch(() => {});
      }
      throw err;
    }

    // Send Free welcome confirmation email (non-blocking if email provider unconfigured)
    let activationEmailSent = false;
    try {
      const rendered = renderWelcomeActivationEmail({
        lang: preferredLanguage,
        ownerName,
        companyName,
        companyId,
        planId: 'free',
        billingInterval: 'free',
        maxActiveUsers: FREE_PLAN_MAX_USERS,
        loginUrl: `${input.appOrigin}/#/login`,
        passwordSetupLink: null,
      });
      const emailResult = await this.sendEmails({
        recipients: [{ email: ownerEmail, name: ownerName }],
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
      });
      activationEmailSent = emailResult.sent > 0;
    } catch (emailErr: any) {
      console.warn('[SaaS] Free welcome email warning:', emailErr?.message || emailErr);
    }

    await this.writeAuditLog({
      companyId,
      action: 'free_company_registered',
      actorUid: ownerUid,
      actorEmail: ownerEmail,
      actorType: 'company_owner',
      details: {
        planId: 'free',
        billingInterval: 'free',
        maxActiveUsers: FREE_PLAN_MAX_USERS,
        authAccountCreated,
        activationEmailSent,
        ipHash: input.ipHash || null,
      },
    });

    return {
      companyId,
      companyName,
      ownerEmail,
      planId: 'free',
      billingInterval: 'free',
      maxActiveUsers: FREE_PLAN_MAX_USERS,
      isFree: true,
      authAccountCreated,
      activationEmailSent,
      message: 'Free workspace created successfully.',
    };
  }

  /**
   * Starts a verified PayPal checkout intent to upgrade an existing Free workspace
   * to a paid plan WITHOUT creating a duplicate company or losing any data.
   */
  async startUpgradeFromFree(params: {
    companyId: string;
    newPlanId: unknown;
    newBillingInterval: unknown;
    appOrigin: string;
    actorUid: string;
    actorEmail?: string;
  }): Promise<{ intentId: string; paypalSubscriptionId: string; approvalUrl: string; env: string }> {
    const cid = normalizeCompanyCode(params.companyId);
    if (!cid) throw new SaasServiceError('Invalid companyId.', 400, 'INVALID_COMPANY');
    if (!isPaidPlanId(params.newPlanId)) {
      throw new SaasServiceError('Please select a valid paid plan to upgrade.', 400, 'INVALID_PLAN');
    }
    if (!isValidBillingInterval(params.newBillingInterval)) {
      throw new SaasServiceError('Selected billing interval is invalid.', 400, 'INVALID_INTERVAL');
    }
    if (!this.paypal.isConfigured()) {
      throw new SaasServiceError(
        'PayPal is not configured on the server yet. Please configure PAYPAL_* environment variables.',
        503,
        'PAYPAL_NOT_CONFIGURED'
      );
    }

    const [compSnap, subSnap] = await Promise.all([
      this.db.collection('companies').doc(cid).get(),
      this.db.collection('subscriptions').doc(cid).get(),
    ]);
    if (!compSnap.exists || !subSnap.exists) {
      throw new SaasServiceError('Company subscription record not found.', 404, 'SUB_NOT_FOUND');
    }
    const sub = subSnap.data() as SubscriptionRecord;
    const compData = compSnap.data() || {};
    if (isInternalCompanySub(cid, sub)) {
      throw new SaasServiceError('Internal ABSAR workspace cannot be upgraded via PayPal.', 400, 'INTERNAL_PROTECTED');
    }

    const plan = getPlan(params.newPlanId);
    const amountUsd = getPlanPriceUsd(params.newPlanId, params.newBillingInterval);
    const now = this.now();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + CHECKOUT_INTENT_TTL_HOURS * 3_600_000).toISOString();
    const id = makeIntentId();

    const intent: CheckoutIntent = {
      id,
      companyName: String(compData.name || compData.companyName || sub.companyName || cid),
      proposedCompanyId: cid,
      upgradeCompanyId: cid,
      isUpgradeFromFree: true,
      ownerName: String(compData.ownerName || params.actorEmail || 'Owner'),
      ownerEmail: String(sub.ownerEmail || compData.ownerEmail || params.actorEmail || '').toLowerCase(),
      country: String(compData.country || 'Saudi Arabia'),
      preferredLanguage: compData.preferredLanguage === 'ar' ? 'ar' : 'en',
      planId: plan.id,
      billingInterval: params.newBillingInterval,
      amountUsd,
      currency: 'USD',
      maxActiveUsers: plan.maxActiveUsers,
      acceptedTerms: true,
      acceptedTermsAt: nowIso,
      acceptedPrivacy: true,
      existingAuthUid: params.actorUid,
      pendingOwnerUid: null,
      authAccountCreated: false,
      requiresLoginToLink: false,
      paypalSubscriptionId: null,
      paypalPlanId: null,
      approvalUrl: null,
      status: 'created',
      provisioningStatus: 'not_started',
      provisionedCompanyId: null,
      provisionedOwnerUid: null,
      provisioningError: null,
      activationEmailSent: false,
      retryCount: 0,
      lastVerifiedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      expiresAt,
    };

    await this.db.collection('checkout_intents').doc(id).set(intent);
    await this.writeAuditLog({
      intentId: id,
      companyId: cid,
      action: 'free_upgrade_intent_created',
      actorUid: params.actorUid,
      actorEmail: params.actorEmail || null,
      actorType: 'company_owner',
      details: {
        fromPlanId: sub.planId,
        toPlanId: plan.id,
        billingInterval: params.newBillingInterval,
        amountUsd,
        maxActiveUsers: plan.maxActiveUsers,
      },
    });

    return this.startPayPalCheckout({
      intentId: id,
      appOrigin: params.appOrigin,
      authenticatedUid: params.actorUid,
      authenticatedEmail: params.actorEmail || null,
    });
  }

  async startPayPalCheckout(params: {
    intentId: string;
    appOrigin: string;
    authenticatedUid?: string | null;
    authenticatedEmail?: string | null;
  }): Promise<{ intentId: string; paypalSubscriptionId: string; approvalUrl: string; env: string }> {
    const intentId = String(params.intentId || '').trim();
    if (!SAFE_DOC_ID_REGEX.test(intentId)) {
      throw new SaasServiceError('Invalid checkout intent ID.', 400, 'INVALID_INTENT');
    }

    if (!this.paypal.isConfigured()) {
      throw new SaasServiceError(
        'PayPal Sandbox credentials are not configured on the server yet. Set PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_WEBHOOK_ID, and PAYPAL_PLAN_* variables.',
        503,
        'PAYPAL_NOT_CONFIGURED'
      );
    }

    const intentRef = this.db.collection('checkout_intents').doc(intentId);
    const snap = await intentRef.get();
    if (!snap.exists) {
      throw new SaasServiceError('Checkout session not found.', 404, 'INTENT_NOT_FOUND');
    }
    const intent = snap.data() as CheckoutIntent;

    if (intent.status === 'provisioned') {
      throw new SaasServiceError('This checkout has already been provisioned.', 409, 'ALREADY_PROVISIONED');
    }
    if (new Date(intent.expiresAt).getTime() < this.now().getTime() && intent.status === 'created') {
      await intentRef.update({ status: 'expired', updatedAt: this.nowIso() });
      throw new SaasServiceError('Checkout session expired. Please start again.', 410, 'INTENT_EXPIRED');
    }

    // If the email already belongs to an existing Firebase Auth account, require verified login to link
    if (intent.requiresLoginToLink && intent.existingAuthUid) {
      if (!params.authenticatedUid || params.authenticatedUid !== intent.existingAuthUid) {
        throw new SaasServiceError(
          'An account with this email already exists. Please sign in first to securely link your new company workspace.',
          409,
          'AUTH_LINK_REQUIRED',
          { ownerEmail: intent.ownerEmail }
        );
      }
    }

    if (intent.paypalSubscriptionId && intent.approvalUrl && intent.status === 'awaiting_payment') {
      return {
        intentId,
        paypalSubscriptionId: intent.paypalSubscriptionId,
        approvalUrl: intent.approvalUrl,
        env: this.paypal.getConfig().env,
      };
    }

    const paypalPlanId = this.paypal.getPayPalPlanId(intent.planId, intent.billingInterval);
    const { givenName, surname } = splitName(intent.ownerName);
    const returnUrl = `${params.appOrigin}/#/checkout/success?intentId=${encodeURIComponent(intentId)}`;
    const cancelUrl = `${params.appOrigin}/#/checkout/cancel?intentId=${encodeURIComponent(intentId)}`;

    const created = await this.paypal.createSubscription({
      paypalPlanId,
      customId: intentId,
      returnUrl,
      cancelUrl,
      brandName: 'TeamFlow',
      subscriber: {
        email: intent.ownerEmail,
        givenName,
        surname,
      },
    });

    if (!created.approvalUrl) {
      throw new SaasServiceError(
        'PayPal did not return an approval URL for this subscription.',
        502,
        'PAYPAL_NO_APPROVAL_URL'
      );
    }

    await intentRef.update({
      paypalSubscriptionId: created.id,
      paypalPlanId,
      approvalUrl: created.approvalUrl,
      status: 'awaiting_payment',
      updatedAt: this.nowIso(),
    });

    await this.writeAuditLog({
      intentId,
      companyId: null,
      action: 'paypal_subscription_created',
      actorUid: params.authenticatedUid || 'anonymous_prospect',
      actorEmail: intent.ownerEmail,
      actorType: 'system',
      details: {
        paypalSubscriptionId: created.id,
        paypalPlanId,
        planId: intent.planId,
        billingInterval: intent.billingInterval,
      },
    });

    return {
      intentId,
      paypalSubscriptionId: created.id,
      approvalUrl: created.approvalUrl,
      env: this.paypal.getConfig().env,
    };
  }

  /**
   * Independently verifies subscription identity, plan, status, and initial payment
   * directly with PayPal API before idempotently provisioning the company workspace.
   */
  async verifyCheckoutAndProvision(params: {
    intentId?: string;
    paypalSubscriptionId?: string;
    appOrigin: string;
    source: 'checkout_return' | 'webhook' | 'reconcile' | 'platform_retry';
    actorUid?: string;
    actorType?: BillingAuditLog['actorType'];
  }): Promise<{
    status: 'provisioned' | 'pending_payment' | 'retry_pending' | 'failed';
    companyId?: string;
    companyName?: string;
    ownerEmail?: string;
    planId?: PlanId;
    billingInterval?: BillingInterval;
    maxActiveUsers?: number;
    activationEmailSent?: boolean;
    message: string;
  }> {
    // 1. Resolve checkout intent from server records (never trust client-supplied company/plan/price!)
    let intentSnap: FirebaseFirestore.DocumentSnapshot | null = null;
    if (params.intentId && SAFE_DOC_ID_REGEX.test(params.intentId)) {
      const s = await this.db.collection('checkout_intents').doc(params.intentId).get();
      if (s.exists) intentSnap = s;
    }
    if (!intentSnap && params.paypalSubscriptionId) {
      const q = await this.db
        .collection('checkout_intents')
        .where('paypalSubscriptionId', '==', params.paypalSubscriptionId)
        .get();
      if (!q.empty) intentSnap = q.docs[0];
    }

    if (!intentSnap || !intentSnap.exists) {
      throw new SaasServiceError('Checkout record not found.', 404, 'INTENT_NOT_FOUND');
    }

    const intent = intentSnap.data() as CheckoutIntent;
    const intentRef = this.db.collection('checkout_intents').doc(intent.id);

    // Already provisioned -> idempotent return
    if (intent.status === 'provisioned' && intent.provisionedCompanyId) {
      return {
        status: 'provisioned',
        companyId: intent.provisionedCompanyId,
        companyName: intent.companyName,
        ownerEmail: intent.ownerEmail,
        planId: intent.planId,
        billingInterval: intent.billingInterval,
        maxActiveUsers: intent.maxActiveUsers,
        activationEmailSent: Boolean(intent.activationEmailSent),
        message: 'Workspace already provisioned.',
      };
    }

    const subId = intent.paypalSubscriptionId || params.paypalSubscriptionId || '';
    if (!subId) {
      return {
        status: 'pending_payment',
        message: 'Payment has not been initiated yet.',
      };
    }

    if (!this.paypal.isConfigured()) {
      throw new SaasServiceError('PayPal is not configured on the server.', 503, 'PAYPAL_NOT_CONFIGURED');
    }

    // 2. Independently verify subscription status, plan ID, and custom_id from PayPal REST API
    const ppSub = await this.paypal.getSubscription(subId);
    const expectedPlanId = this.paypal.getPayPalPlanId(intent.planId, intent.billingInterval);

    if (ppSub.plan_id !== expectedPlanId) {
      await this.writeAuditLog({
        intentId: intent.id,
        companyId: null,
        action: 'paypal_plan_mismatch_blocked',
        actorUid: params.actorUid || 'system',
        actorType: params.actorType || 'system',
        details: { expectedPlanId, receivedPlanId: ppSub.plan_id, paypalSubscriptionId: subId },
      });
      throw new SaasServiceError(
        'Subscription plan verification failed against PayPal records.',
        403,
        'PLAN_MISMATCH'
      );
    }

    if (!ppSub.custom_id || ppSub.custom_id !== intent.id) {
      await this.writeAuditLog({
        intentId: intent.id,
        companyId: null,
        action: 'paypal_custom_id_mismatch_blocked',
        actorUid: params.actorUid || 'system',
        actorType: params.actorType || 'system',
        details: { expectedIntentId: intent.id, receivedCustomId: ppSub.custom_id || null, paypalSubscriptionId: subId },
      });
      throw new SaasServiceError(
        'Subscription ownership verification failed.',
        403,
        'SUBSCRIPTION_INTENT_MISMATCH'
      );
    }

    if (intent.paypalSubscriptionId && intent.paypalSubscriptionId !== subId) {
      throw new SaasServiceError(
        'Subscription ID does not match this checkout session.',
        403,
        'SUBSCRIPTION_INTENT_MISMATCH'
      );
    }

    const ppStatus = String(ppSub.status || '').toUpperCase();
    const nowIso = this.nowIso();

    if (ppStatus === 'APPROVAL_PENDING' || ppStatus === 'APPROVED') {
      await intentRef.update({ lastVerifiedAt: nowIso, updatedAt: nowIso });
      return {
        status: 'pending_payment',
        message: 'Waiting for PayPal payment confirmation.',
      };
    }

    if (ppStatus === 'CANCELLED' || ppStatus === 'EXPIRED') {
      await intentRef.update({ status: ppStatus === 'CANCELLED' ? 'cancelled' : 'expired', updatedAt: nowIso });
      return {
        status: 'failed',
        message: `PayPal subscription is ${ppStatus.toLowerCase()}.`,
      };
    }

    if (ppStatus !== 'ACTIVE') {
      return {
        status: 'pending_payment',
        message: `PayPal subscription status is ${ppStatus}.`,
      };
    }

    // 3. Strictly verify COMPLETED USD transaction evidence directly from PayPal API (NO free trial, NO fallback without tx!)
    const startSearch = new Date(new Date(intent.createdAt).getTime() - 86_400_000).toISOString();
    const endSearch = new Date(this.now().getTime() + 86_400_000).toISOString();
    let txs: Awaited<ReturnType<typeof this.paypal.getSubscriptionTransactions>>;

    try {
      txs = await this.paypal.getSubscriptionTransactions(subId, startSearch, endSearch);
    } catch (txErr: any) {
      console.warn('[SaaS] Transaction lookup temporary error:', txErr?.message || txErr);
      await intentRef.update({
        provisioningStatus: 'retry_pending',
        provisioningError: `Temporary PayPal transaction lookup error: ${(txErr?.message || String(txErr)).slice(0, 300)}`,
        lastVerifiedAt: nowIso,
        updatedAt: nowIso,
      });
      return {
        status: 'retry_pending',
        message: 'PayPal transaction verification is temporarily unavailable. Please retry shortly.',
      };
    }

    const completedTxs = (Array.isArray(txs) ? txs : []).filter(
      (t) => String(t.status || '').toUpperCase() === 'COMPLETED'
    );

    if (completedTxs.length === 0) {
      await intentRef.update({ lastVerifiedAt: nowIso, updatedAt: nowIso });
      return {
        status: 'pending_payment',
        message: 'Subscription approved; awaiting verified completed PayPal initial payment.',
      };
    }

    const expectedAmount = getPlanPriceUsd(intent.planId, intent.billingInterval);
    let verifiedTx: { id: string; time: string; amount: number } | null = null;
    let sawWrongCurrency = false;
    let sawInvalidAmount: number | null = null;

    for (const t of completedTxs) {
      const currency = String(t.amount_with_breakdown?.gross_amount?.currency_code || '').trim().toUpperCase();
      if (currency !== 'USD') {
        sawWrongCurrency = true;
        continue;
      }
      const amt = parseStrictPositiveMoney(t.amount_with_breakdown?.gross_amount?.value);
      if (amt === null || amt + 0.01 < expectedAmount) {
        sawInvalidAmount = amt ?? 0;
        continue;
      }
      verifiedTx = {
        id: String(t.id || '').trim(),
        time: t.time || nowIso,
        amount: amt,
      };
      break;
    }

    if (!verifiedTx) {
      if (sawInvalidAmount !== null) {
        await this.writeAuditLog({
          intentId: intent.id,
          companyId: null,
          action: 'paypal_amount_mismatch_blocked',
          actorUid: params.actorUid || 'system',
          actorType: params.actorType || 'system',
          details: { expectedAmount, paidAmount: sawInvalidAmount, paypalSubscriptionId: subId },
        });
        throw new SaasServiceError(
          'Verified payment amount is missing, zero, or less than the selected plan price.',
          403,
          'AMOUNT_MISMATCH'
        );
      }
      if (sawWrongCurrency) {
        await this.writeAuditLog({
          intentId: intent.id,
          companyId: null,
          action: 'paypal_currency_mismatch_blocked',
          actorUid: params.actorUid || 'system',
          actorType: params.actorType || 'system',
          details: { expectedCurrency: 'USD', paypalSubscriptionId: subId },
        });
        throw new SaasServiceError(
          'Verified payment currency must be USD.',
          403,
          'CURRENCY_MISMATCH'
        );
      }
      return {
        status: 'pending_payment',
        message: 'Subscription approved; awaiting verified completed USD payment.',
      };
    }

    const paidTxId = verifiedTx.id;
    const paidAtIso = verifiedTx.time;
    const paidAmount = verifiedTx.amount;

    // Mark payment verified before provisioning so failures remain safely retryable!
    await intentRef.update({
      status: 'paid_verified',
      paypalSubscriptionId: subId,
      lastVerifiedAt: nowIso,
      updatedAt: nowIso,
    });

    // 4. Execute idempotent provisioning (or in-place upgrade if upgrading from Free)
    return this.provisionVerifiedIntent({
      intent: { ...intent, paypalSubscriptionId: subId, status: 'paid_verified' },
      paypalSubscriberEmail: ppSub.subscriber?.email_address || intent.ownerEmail,
      nextBillingDate:
        ppSub.billing_info?.next_billing_time ||
        calculatePaidThrough(paidAtIso || nowIso, intent.billingInterval),
      paidAtIso: paidAtIso || nowIso,
      paidAmount: paidAmount || expectedAmount,
      paidTxId: paidTxId || `pp_init_${subId}`,
      appOrigin: params.appOrigin,
      source: params.source,
      actorUid: params.actorUid || 'system',
      actorType: params.actorType || 'system',
    });
  }

  private async provisionVerifiedIntent(params: {
    intent: CheckoutIntent;
    paypalSubscriberEmail: string;
    nextBillingDate: string;
    paidAtIso: string;
    paidAmount: number;
    paidTxId: string;
    appOrigin: string;
    source: string;
    actorUid: string;
    actorType: BillingAuditLog['actorType'];
  }): Promise<{
    status: 'provisioned' | 'retry_pending';
    companyId?: string;
    companyName?: string;
    ownerEmail?: string;
    planId?: PlanId;
    billingInterval?: BillingInterval;
    maxActiveUsers?: number;
    activationEmailSent?: boolean;
    message: string;
  }> {
    const intentRef = this.db.collection('checkout_intents').doc(params.intent.id);
    const nowIso = this.nowIso();

    // Acquire idempotent lock inside Firestore transaction
    const lockResult = await this.db.runTransaction(async (tx) => {
      const fresh = await tx.get(intentRef);
      const current = fresh.data() as CheckoutIntent | undefined;
      if (!current) throw new SaasServiceError('Intent missing.', 404, 'INTENT_NOT_FOUND');
      if (current.status === 'provisioned' && current.provisionedCompanyId) {
        return { alreadyDone: true as const, companyId: current.provisionedCompanyId, intent: current };
      }
      if (current.provisioningStatus === 'in_progress') {
        return { locked: true as const, intent: current };
      }
      tx.update(intentRef, {
        provisioningStatus: 'in_progress',
        updatedAt: nowIso,
      });
      return { alreadyDone: false as const, locked: false as const, intent: current };
    });

    if ('alreadyDone' in lockResult && lockResult.alreadyDone) {
      return {
        status: 'provisioned',
        companyId: lockResult.companyId,
        companyName: lockResult.intent.companyName,
        ownerEmail: lockResult.intent.ownerEmail,
        planId: lockResult.intent.planId,
        billingInterval: lockResult.intent.billingInterval,
        maxActiveUsers: lockResult.intent.maxActiveUsers,
        activationEmailSent: Boolean(lockResult.intent.activationEmailSent),
        message: 'Workspace already provisioned.',
      };
    }

    if ('locked' in lockResult && lockResult.locked) {
      return {
        status: 'retry_pending',
        message: 'Workspace provisioning is currently in progress. Please check again shortly.',
      };
    }

    const intent = lockResult.intent;
    const plan = getPlan(intent.planId);
    const isUpgradeFromFree = Boolean(intent.isUpgradeFromFree && intent.upgradeCompanyId);
    const companyId = normalizeCompanyCode(
      isUpgradeFromFree
        ? intent.upgradeCompanyId!
        : intent.provisionedCompanyId || intent.proposedCompanyId || generateCompanyCode(intent.companyName)
    );

    try {
      // ── In-place Free-to-Paid Upgrade Path (preserves ALL company data!) ───
      if (isUpgradeFromFree) {
        const compRef = this.db.collection('companies').doc(companyId);
        const subRef = this.db.collection('subscriptions').doc(companyId);
        const txDocId = `tx_${params.paidTxId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        const txRef = this.db.collection('billing_transactions').doc(txDocId);

        const upgradeOutcome = await this.db.runTransaction(async (tx) => {
          const [compSnap, subSnap] = await Promise.all([tx.get(compRef), tx.get(subRef)]);
          if (!compSnap.exists || !subSnap.exists) {
            throw new Error(`Upgrade target company ${companyId} is missing.`);
          }
          const existingSub = subSnap.data() as SubscriptionRecord;
          if (isInternalCompanySub(companyId, existingSub)) {
            throw new Error('Internal ABSAR workspace cannot be upgraded via PayPal.');
          }
          const nextPpSubId = params.intent.paypalSubscriptionId || intent.paypalSubscriptionId || null;
          const nextSubPatch: Partial<SubscriptionRecord> = {
            planId: plan.id,
            billingInterval: intent.billingInterval,
            status: 'active',
            isInternal: false,
            isFree: false,
            maxActiveUsers: plan.maxActiveUsers,
            priceUsd: getPlanPriceUsd(plan.id, intent.billingInterval),
            currency: 'USD',
            upgradedFromFreeAt: existingSub.upgradedFromFreeAt || nowIso,
            paypalSubscriptionId: nextPpSubId,
            paypalPlanId: intent.paypalPlanId || null,
            paypalSubscriberEmail: params.paypalSubscriberEmail,
            checkoutIntentId: intent.id,
            currentPeriodStart: params.paidAtIso,
            currentPeriodEnd: params.nextBillingDate,
            paidThrough: params.nextBillingDate,
            paidThroughTs: toTimestampOrNull(params.nextBillingDate),
            nextBillingDate: params.nextBillingDate,
            gracePeriodEnd: null,
            gracePeriodEndTs: null,
            reservedSeats: 0,
            cancelAtPeriodEnd: false,
            cancelledAt: null,
            pendingPlanId: null,
            pendingBillingInterval: null,
            lastPaymentAt: params.paidAtIso,
            lastPaymentEventTime: params.paidAtIso,
            lastPaymentAmountUsd: params.paidAmount,
            lastReconciledAt: nowIso,
            updatedAt: nowIso,
          };
          tx.update(subRef, nextSubPatch);
          tx.update(compRef, {
            subscriptionStatus: 'active',
            planId: plan.id,
            billingInterval: intent.billingInterval,
            maxActiveUsers: plan.maxActiveUsers,
            isFree: false,
            updatedAt: nowIso,
          });
          tx.set(txRef, {
            id: txDocId,
            companyId,
            subscriptionId: companyId,
            paypalSubscriptionId: nextPpSubId,
            paypalTransactionId: params.paidTxId,
            type: 'initial_payment',
            status: 'completed',
            amountUsd: params.paidAmount,
            currency: 'USD',
            planId: plan.id,
            billingInterval: intent.billingInterval,
            description: `Upgraded from Free to ${plan.nameEn} (${intent.billingInterval})`,
            occurredAt: params.paidAtIso,
            createdAt: nowIso,
          } as BillingTransaction);
          return { ownerUid: existingSub.ownerUid, ownerEmail: existingSub.ownerEmail, companyName: existingSub.companyName };
        });

        await this.sendBillingEmail(upgradeOutcome.ownerEmail || intent.ownerEmail, {
          lang: intent.preferredLanguage,
          event: 'plan_changed',
          companyName: upgradeOutcome.companyName || intent.companyName,
          planId: plan.id,
          billingInterval: intent.billingInterval,
          amountUsd: params.paidAmount,
          paidThrough: params.nextBillingDate,
          billingUrl: `${params.appOrigin}/#/admin/billing`,
        });

        await intentRef.update({
          status: 'provisioned',
          provisioningStatus: 'completed',
          provisionedCompanyId: companyId,
          provisionedOwnerUid: upgradeOutcome.ownerUid || intent.existingAuthUid || null,
          provisioningError: null,
          activationEmailSent: true,
          updatedAt: nowIso,
        });

        await this.writeAuditLog({
          intentId: intent.id,
          companyId,
          action: 'free_company_upgraded_to_paid',
          actorUid: params.actorUid,
          actorEmail: upgradeOutcome.ownerEmail || intent.ownerEmail,
          actorType: params.actorType,
          details: {
            source: params.source,
            planId: plan.id,
            billingInterval: intent.billingInterval,
            maxActiveUsers: plan.maxActiveUsers,
            paidAmount: params.paidAmount,
            paidTxId: params.paidTxId,
            paypalSubscriptionId: params.intent.paypalSubscriptionId || intent.paypalSubscriptionId || null,
          },
        });

        return {
          status: 'provisioned',
          companyId,
          companyName: upgradeOutcome.companyName || intent.companyName,
          ownerEmail: upgradeOutcome.ownerEmail || intent.ownerEmail,
          planId: plan.id,
          billingInterval: intent.billingInterval,
          maxActiveUsers: plan.maxActiveUsers,
          activationEmailSent: true,
          message: `Workspace upgraded to ${plan.nameEn} successfully. All existing data and employees were preserved.`,
        };
      }

      // 1. Resolve or create owner Firebase Auth user (never store or email plaintext password!)
      let ownerUid = intent.provisionedOwnerUid || intent.pendingOwnerUid || intent.existingAuthUid || '';
      let isNewAuthUser = Boolean(intent.authAccountCreated);

      if (!ownerUid) {
        if (!this.auth) {
          throw new Error('Firebase Admin Auth is unavailable to provision owner account.');
        }
        try {
          const existing = await this.auth.getUserByEmail(intent.ownerEmail);
          ownerUid = existing.uid;
        } catch (err: any) {
          if (mapAuthNotFound(err)) {
            const created = await this.auth.createUser({
              email: intent.ownerEmail,
              displayName: intent.ownerName,
              emailVerified: false,
            });
            ownerUid = created.uid;
            isNewAuthUser = true;
          } else {
            throw err;
          }
        }
      }

      // Guard against overwriting an existing unrelated company document
      const compRef = this.db.collection('companies').doc(companyId);
      const compSnap = await compRef.get();
      if (compSnap.exists) {
        const existingData = compSnap.data() || {};
        if (existingData.ownerId && existingData.ownerId !== ownerUid) {
          throw new Error(`Company code collision detected for ${companyId}.`);
        }
      }

      // 2. Create/update Company, Subscription, Owner Profile, Membership, Private Profile, Settings, Default Workflows, and Transaction
      const subRecord: SubscriptionRecord = {
        companyId,
        companyName: intent.companyName,
        ownerUid,
        ownerEmail: intent.ownerEmail,
        planId: plan.id,
        billingInterval: intent.billingInterval,
        status: 'active',
        isInternal: false,
        maxActiveUsers: plan.maxActiveUsers,
        priceUsd: getPlanPriceUsd(plan.id, intent.billingInterval),
        currency: 'USD',
        paypalSubscriptionId: params.intent.paypalSubscriptionId || intent.paypalSubscriptionId || null,
        paypalPlanId: intent.paypalPlanId || null,
        paypalSubscriberEmail: params.paypalSubscriberEmail,
        checkoutIntentId: intent.id,
        currentPeriodStart: params.paidAtIso,
        currentPeriodEnd: params.nextBillingDate,
        paidThrough: params.nextBillingDate,
        paidThroughTs: toTimestampOrNull(params.nextBillingDate),
        nextBillingDate: params.nextBillingDate,
        gracePeriodEnd: null,
        gracePeriodEndTs: null,
        reservedSeats: 0,
        activeUserCount: 1,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
        lastPaymentAt: params.paidAtIso,
        lastPaymentEventTime: params.paidAtIso,
        lastPaymentAmountUsd: params.paidAmount,
        lastReconciledAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const txDocId = `tx_${params.paidTxId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      const billingTx: BillingTransaction = {
        id: txDocId,
        companyId,
        subscriptionId: companyId,
        paypalSubscriptionId: subRecord.paypalSubscriptionId,
        paypalTransactionId: params.paidTxId,
        type: 'initial_payment',
        status: 'completed',
        amountUsd: params.paidAmount,
        currency: 'USD',
        planId: plan.id,
        billingInterval: intent.billingInterval,
        description: `${plan.nameEn} (${intent.billingInterval}) initial subscription payment`,
        occurredAt: params.paidAtIso,
        createdAt: nowIso,
      };

      await compRef.set(
        {
          id: companyId,
          name: intent.companyName,
          companyName: intent.companyName,
          ownerId: ownerUid,
          ownerEmail: intent.ownerEmail,
          ownerName: intent.ownerName,
          country: intent.country,
          preferredLanguage: intent.preferredLanguage,
          employeeCount: 1,
          activeUserCount: 1,
          subscriptionStatus: 'active',
          planId: plan.id,
          billingInterval: intent.billingInterval,
          maxActiveUsers: plan.maxActiveUsers,
          isInternal: false,
          onboardingChecklistDismissed: false,
          createdAt: compSnap.exists ? compSnap.data()?.createdAt || nowIso : nowIso,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      await this.db.collection('subscriptions').doc(companyId).set(subRecord);
      await this.db.collection('billing_transactions').doc(txDocId).set(billingTx);

      const ownerWorkflowRoles: Array<'admin' | 'hr_manager' | 'finance_manager' | 'ceo'> = [
        'admin',
        'hr_manager',
        'finance_manager',
        'ceo',
      ];

      // Always create deterministic company-scoped admin membership for the owner
      const membershipId = getCompanyMembershipDocId(companyId, ownerUid);
      await this.db.collection('company_memberships').doc(membershipId).set(
        {
          id: membershipId,
          companyId,
          userId: ownerUid,
          role: 'admin',
          status: 'active',
          isOwner: true,
          workflowRoles: ownerWorkflowRoles,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      const userRef = this.db.collection('users').doc(ownerUid);
      const existingUserSnap = await userRef.get();
      if (!existingUserSnap.exists) {
        await userRef.set({
          email: intent.ownerEmail,
          name: intent.ownerName,
          employeeId: 'OWN-001',
          department: 'Management',
          role: 'admin',
          workflowRoles: ownerWorkflowRoles,
          disabled: false,
          activationStatus: 'active',
          company: intent.companyName,
          companyId,
          allowedCompanies: [companyId],
          avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(intent.ownerName)}&background=142D4E&color=ffffff`,
        });
      } else {
        // Multi-company isolation: NEVER overwrite existing Company A role/companyId;
        // only fill primary companyId if empty, and grant authorized access to the new company.
        const existingUserData = existingUserSnap.data() || {};
        const prevAllowed = Array.isArray(existingUserData.allowedCompanies)
          ? existingUserData.allowedCompanies
          : existingUserData.companyId
            ? [existingUserData.companyId]
            : [];
        const nextAllowed = Array.from(new Set([...prevAllowed, companyId]));
        const patch: Record<string, any> = {
          allowedCompanies: nextAllowed,
        };
        if (!existingUserData.companyId) {
          patch.companyId = companyId;
          patch.company = intent.companyName;
          patch.role = 'admin';
          patch.workflowRoles = ownerWorkflowRoles;
          patch.disabled = false;
          patch.activationStatus = 'active';
        }
        await userRef.set(patch, { merge: true });
      }

      const privRef = this.db.collection('employee_private').doc(ownerUid);
      const privSnap = await privRef.get();
      if (!privSnap.exists) {
        await privRef.set({
          userId: ownerUid,
          companyId,
          grossSalary: 0,
          standardHours: 8,
          disableOvertime: true,
          disableDeductions: false,
          isOnLeave: false,
          updatedAt: nowIso,
        });
      }

      // Initialize default company settings if missing (idempotent)
      const settingsRef = this.db.collection('settings').doc(`config_${companyId}`);
      const settingsSnap = await settingsRef.get();
      if (!settingsSnap.exists) {
        await settingsRef.set({
          companyId,
          standardHours: 240,
          reportFromDate: '',
          reportToDate: '',
        });
      }

      // Initialize default approval workflows if company has none (idempotent deterministic IDs)
      const wfExistingSnap = await this.db
        .collection('approval_workflows')
        .where('companyId', '==', companyId)
        .get();
      if (wfExistingSnap.empty) {
        const seeds = buildDefaultWorkflowSeeds(companyId, ownerUid);
        const seedTs = Timestamp.fromDate(this.now());
        for (let i = 0; i < seeds.length; i++) {
          const wfId = `wf_default_${companyId}_${i + 1}`;
          await this.db.collection('approval_workflows').doc(wfId).set({
            ...seeds[i],
            createdAt: seedTs,
            updatedAt: seedTs,
          });
        }
      }

      // 3. Send password-setup / welcome activation email (NEVER plaintext passwords!)
      let activationEmailSent = false;
      let activationEmailError: string | null = null;
      try {
        let setupLink: string | null = null;
        // Skip reset link if buyer already set their password during checkout
        if (isNewAuthUser && !intent.authAccountCreated && this.auth) {
          setupLink = await this.auth.generatePasswordResetLink(intent.ownerEmail, {
            url: `${params.appOrigin}/#/login`,
          });
        }
        const rendered = renderWelcomeActivationEmail({
          lang: intent.preferredLanguage,
          ownerName: intent.ownerName,
          companyName: intent.companyName,
          companyId,
          planId: plan.id,
          billingInterval: intent.billingInterval,
          maxActiveUsers: plan.maxActiveUsers,
          loginUrl: `${params.appOrigin}/#/login`,
          passwordSetupLink: setupLink,
        });
        const emailResult = await this.sendEmails({
          recipients: [{ email: intent.ownerEmail, name: intent.ownerName }],
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
        });
        activationEmailSent = emailResult.sent > 0;
        if (!activationEmailSent && emailResult.error) {
          activationEmailError = emailResult.error;
        } else if (emailResult.provider === 'none') {
          activationEmailError = 'Email provider not configured on server.';
        }
      } catch (emailErr: any) {
        activationEmailError = emailErr?.message || 'Failed sending welcome email.';
      }

      await intentRef.update({
        status: 'provisioned',
        provisioningStatus: 'completed',
        provisionedCompanyId: companyId,
        provisionedOwnerUid: ownerUid,
        provisioningError: null,
        activationEmailSent,
        activationEmailError,
        updatedAt: nowIso,
      });

      await this.writeAuditLog({
        intentId: intent.id,
        companyId,
        action: 'company_provisioned',
        actorUid: params.actorUid,
        actorEmail: intent.ownerEmail,
        actorType: params.actorType,
        details: {
          source: params.source,
          planId: plan.id,
          billingInterval: intent.billingInterval,
          maxActiveUsers: plan.maxActiveUsers,
          ownerUid,
          isNewAuthUser,
          paypalSubscriptionId: subRecord.paypalSubscriptionId,
          paidTxId: params.paidTxId,
          activationEmailSent,
        },
      });

      return {
        status: 'provisioned',
        companyId,
        companyName: intent.companyName,
        ownerEmail: intent.ownerEmail,
        planId: plan.id,
        billingInterval: intent.billingInterval,
        maxActiveUsers: plan.maxActiveUsers,
        activationEmailSent,
        message: 'Company workspace provisioned successfully.',
      };
    } catch (err: any) {
      const errorMsg = err?.message || String(err);
      await intentRef.update({
        status: 'paid_verified',
        provisioningStatus: 'retry_pending',
        provisioningError: errorMsg.slice(0, 500),
        retryCount: Number(intent.retryCount || 0) + 1,
        updatedAt: this.nowIso(),
      });
      await this.writeAuditLog({
        intentId: intent.id,
        companyId: null,
        action: 'company_provisioning_failed_retryable',
        actorUid: params.actorUid,
        actorEmail: intent.ownerEmail,
        actorType: params.actorType,
        details: {
          source: params.source,
          error: errorMsg.slice(0, 500),
        },
      });
      return {
        status: 'retry_pending',
        message: 'Payment verified. Workspace provisioning encountered a temporary error and is queued for safe retry.',
      };
    }
  }

  /**
   * Handles incoming PayPal webhooks with official signature verification,
   * durable retryable processing states (processing/processed/ignored/failed),
   * lease-based concurrency protection, and out-of-order event guards.
   */
  async handlePayPalWebhook(params: {
    headers: Record<string, string | string[] | undefined>;
    event: Record<string, any>;
    appOrigin: string;
  }): Promise<{
    ok: boolean;
    duplicate?: boolean;
    inProgress?: boolean;
    ignored?: boolean;
    retried?: boolean;
    eventId: string;
    eventType: string;
  }> {
    const event = params.event || {};
    const eventId = String(event.id || '').trim();
    const eventType = String(event.event_type || '').trim();
    if (!eventId || !eventType || !SAFE_DOC_ID_REGEX.test(eventId)) {
      throw new SaasServiceError('Invalid PayPal webhook event payload.', 400, 'INVALID_WEBHOOK');
    }

    // 1. Official PayPal signature verification (ALWAYS required!)
    const verified = await this.paypal.verifyWebhookSignature({
      headers: params.headers,
      webhookEvent: event,
    });
    if (!verified) {
      await this.writeAuditLog({
        action: 'paypal_webhook_signature_rejected',
        actorUid: 'paypal_webhook',
        actorType: 'webhook',
        details: { eventId, eventType },
      });
      throw new SaasServiceError('Invalid PayPal webhook signature.', 401, 'INVALID_SIGNATURE');
    }

    const resource = event.resource || {};
    const paypalSubId = String(
      resource.billing_agreement_id || resource.subscription_id || resource.id || ''
    ).trim();
    const nowDate = this.now();
    const nowMs = nowDate.getTime();
    const nowIso = nowDate.toISOString();
    const leaseExpiresAt = new Date(nowMs + WEBHOOK_LEASE_MS).toISOString();
    const eventCreatedAtRaw =
      typeof event.create_time === 'string' && parseIsoMs(event.create_time) > 0
        ? event.create_time
        : typeof resource.create_time === 'string' && parseIsoMs(resource.create_time) > 0
          ? resource.create_time
          : nowIso;
    const eventCreatedAtMs = parseIsoMs(eventCreatedAtRaw) || nowMs;

    // 2. Durable transactional claim lock supporting safe retries of failed/abandoned events
    const evtRef = this.db.collection('paypal_webhook_events').doc(eventId);
    const claim = await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(evtRef);
      if (!snap.exists) {
        const rec: PayPalWebhookEvent = {
          eventId,
          eventType,
          resourceId: String(resource.id || '') || null,
          paypalSubscriptionId: paypalSubId || null,
          companyId: null,
          signatureVerified: true,
          processingStatus: 'processing',
          attemptCount: 1,
          leaseExpiresAt,
          eventCreatedAt: eventCreatedAtRaw,
          error: null,
          receivedAt: nowIso,
        };
        tx.set(evtRef, rec);
        return { mode: 'claimed' as const, retried: false };
      }

      const existing = snap.data() as PayPalWebhookEvent;
      if (existing.processingStatus === 'processed' || existing.processingStatus === 'ignored') {
        return { mode: 'duplicate' as const, retried: false };
      }

      if (existing.processingStatus === 'processing') {
        const existingLeaseMs = parseIsoMs(existing.leaseExpiresAt);
        if (existingLeaseMs > nowMs) {
          return { mode: 'in_progress' as const, retried: false };
        }
        // Abandoned/stale lease expired -> reclaim safely
      }

      const nextAttempts = Math.max(0, Math.floor(Number(existing.attemptCount || 1))) + 1;
      tx.update(evtRef, {
        processingStatus: 'processing',
        attemptCount: nextAttempts,
        leaseExpiresAt,
        eventCreatedAt: existing.eventCreatedAt || eventCreatedAtRaw,
        error: null,
      });
      return { mode: 'claimed' as const, retried: true };
    });

    if (claim.mode === 'duplicate') {
      return { ok: true, duplicate: true, eventId, eventType };
    }
    if (claim.mode === 'in_progress') {
      return { ok: true, duplicate: true, inProgress: true, eventId, eventType };
    }

    try {
      let companyId: string | null = null;
      let summary = '';

      if (eventType === 'BILLING.SUBSCRIPTION.ACTIVATED') {
        const result = await this.verifyCheckoutAndProvision({
          intentId: typeof resource.custom_id === 'string' ? resource.custom_id : undefined,
          paypalSubscriptionId: paypalSubId,
          appOrigin: params.appOrigin,
          source: 'webhook',
          actorUid: 'paypal_webhook',
          actorType: 'webhook',
        });
        companyId = result.companyId || null;
        summary = `Activated -> ${result.status}`;
        if (result.status === 'retry_pending') {
          await evtRef.update({
            companyId,
            processingStatus: 'failed',
            leaseExpiresAt: null,
            summary,
            error: result.message.slice(0, 500),
            processedAt: this.nowIso(),
          });
          throw new SaasServiceError(result.message, 503, 'WEBHOOK_RETRY_REQUIRED');
        }
      } else {
        // Locate subscription by paypalSubscriptionId
        const subSnap = await this.findSubscriptionByPayPalId(paypalSubId);
        if (!subSnap) {
          // If it's a delayed initial payment sale event, trigger checkout verification directly!
          if (eventType === 'PAYMENT.SALE.COMPLETED' && paypalSubId) {
            try {
              const provisioned = await this.verifyCheckoutAndProvision({
                paypalSubscriptionId: paypalSubId,
                appOrigin: params.appOrigin,
                source: 'webhook',
                actorUid: 'paypal_webhook',
                actorType: 'webhook',
              });
              companyId = provisioned.companyId || null;
              summary = `Delayed initial sale -> ${provisioned.status}`;
              if (provisioned.status === 'retry_pending') {
                await evtRef.update({
                  companyId,
                  processingStatus: 'failed',
                  leaseExpiresAt: null,
                  summary,
                  error: provisioned.message.slice(0, 500),
                  processedAt: this.nowIso(),
                });
                throw new SaasServiceError(provisioned.message, 503, 'WEBHOOK_RETRY_REQUIRED');
              }
            } catch (delayErr: any) {
              if (delayErr instanceof SaasServiceError && delayErr.code === 'WEBHOOK_RETRY_REQUIRED') {
                throw delayErr;
              }
              summary = 'No matching subscription or checkout intent found.';
            }
          } else {
            summary = 'Ignored: no matching TeamFlow subscription found.';
          }
          await evtRef.update({
            companyId,
            processingStatus: companyId ? 'processed' : 'ignored',
            leaseExpiresAt: null,
            summary,
            processedAt: this.nowIso(),
          });
          return { ok: true, ignored: !companyId, retried: claim.retried, eventId, eventType };
        }

        const initialSub = subSnap.data() as SubscriptionRecord;
        companyId = initialSub.companyId;
        const subRef = this.db.collection('subscriptions').doc(initialSub.companyId);
        const compRef = this.db.collection('companies').doc(initialSub.companyId);

        // NEVER alter ABSAR or approved internal entitlements from webhooks
        if (isInternalCompanySub(initialSub.companyId, initialSub)) {
          summary = 'Skipped: internal company protected.';
          await evtRef.update({
            companyId,
            processingStatus: 'ignored',
            leaseExpiresAt: null,
            summary,
            processedAt: nowIso,
          });
          return { ok: true, ignored: true, retried: claim.retried, eventId, eventType };
        }

        const billingUrl = `${params.appOrigin}/#/admin/billing`;
        const compSnap = await compRef.get();
        const lang: 'en' | 'ar' = compSnap.data()?.preferredLanguage === 'ar' ? 'ar' : 'en';

        const saleAmount = parseMoney(resource?.amount?.total ?? resource?.amount?.value ?? initialSub.priceUsd);
        const saleId = String(resource.id || eventId);
        const saleTimeIso =
          typeof resource.create_time === 'string' && parseIsoMs(resource.create_time) > 0
            ? resource.create_time
            : eventCreatedAtRaw;
        const saleTimeMs = parseIsoMs(saleTimeIso) || eventCreatedAtMs;

        switch (eventType) {
          case 'PAYMENT.SALE.COMPLETED': {
            const txOutcome = await this.db.runTransaction(async (tx) => {
              const freshSubSnap = await tx.get(subRef);
              if (!freshSubSnap.exists) throw new Error(`Subscription ${companyId} missing during webhook update`);
              const sub = freshSubSnap.data() as SubscriptionRecord;
              const interval: BillingInterval = sub.billingInterval === 'yearly' ? 'yearly' : 'monthly';
              const candidatePaidThrough = calculatePaidThrough(saleTimeIso, interval);
              const candidateMs = parseIsoMs(candidatePaidThrough);
              const existingPaidThroughMs = parseIsoMs(sub.paidThrough);
              const lastPaymentMs = parseIsoMs(sub.lastPaymentEventTime || sub.lastPaymentAt);

              // Out-of-order guard: NEVER shorten an existing later paidThrough date!
              const nextPaidThrough =
                existingPaidThroughMs > candidateMs ? sub.paidThrough! : candidatePaidThrough;
              const isNewerOrEqualPayment = saleTimeMs >= lastPaymentMs;
              const patch: Partial<SubscriptionRecord> = {
                lastWebhookEventId: eventId,
                updatedAt: nowIso,
              };

              if (candidateMs > existingPaidThroughMs) {
                patch.paidThrough = nextPaidThrough;
                patch.paidThroughTs = toTimestampOrNull(nextPaidThrough);
                patch.currentPeriodEnd = nextPaidThrough;
                patch.nextBillingDate = nextPaidThrough;
              }
              if (isNewerOrEqualPayment) {
                patch.status = 'active';
                patch.gracePeriodEnd = null;
                patch.gracePeriodEndTs = null;
                patch.lastPaymentAt = saleTimeIso;
                patch.lastPaymentEventTime = saleTimeIso;
                patch.lastPaymentAmountUsd = saleAmount;
              }

              tx.update(subRef, patch);
              if (isNewerOrEqualPayment) {
                tx.update(compRef, { subscriptionStatus: 'active', updatedAt: nowIso });
              }
              return {
                sub,
                nextPaidThrough,
                isNewerOrEqualPayment,
                extended: candidateMs > existingPaidThroughMs,
              };
            });

            await this.db.collection('billing_transactions').doc(`tx_${saleId}`.slice(0, 120)).set({
              id: `tx_${saleId}`.slice(0, 120),
              companyId: txOutcome.sub.companyId,
              subscriptionId: txOutcome.sub.companyId,
              paypalSubscriptionId: paypalSubId,
              paypalTransactionId: saleId,
              paypalEventId: eventId,
              type: 'renewal',
              status: 'completed',
              amountUsd: saleAmount,
              currency: 'USD',
              planId: txOutcome.sub.planId,
              billingInterval: txOutcome.sub.billingInterval,
              description: txOutcome.extended
                ? 'Recurring subscription payment completed'
                : 'Historical recurring subscription payment recorded (out-of-order; period preserved)',
              occurredAt: saleTimeIso,
              createdAt: nowIso,
            } as BillingTransaction);

            if (txOutcome.isNewerOrEqualPayment) {
              await this.sendBillingEmail(txOutcome.sub.ownerEmail, {
                lang,
                event: 'subscription_confirmed',
                companyName: txOutcome.sub.companyName,
                planId: txOutcome.sub.planId,
                billingInterval: txOutcome.sub.billingInterval,
                amountUsd: saleAmount,
                paidThrough: txOutcome.nextPaidThrough,
                billingUrl,
              });
            }
            summary = txOutcome.extended
              ? `Renewal recorded; paidThrough=${txOutcome.nextPaidThrough}`
              : `Out-of-order renewal recorded; preserved paidThrough=${txOutcome.nextPaidThrough}`;
            break;
          }

          case 'PAYMENT.SALE.DENIED':
          case 'BILLING.SUBSCRIPTION.PAYMENT.FAILED': {
            const failOutcome = await this.db.runTransaction(async (tx) => {
              const freshSubSnap = await tx.get(subRef);
              if (!freshSubSnap.exists) throw new Error(`Subscription ${companyId} missing during webhook update`);
              const sub = freshSubSnap.data() as SubscriptionRecord;
              const lastPaymentMs = parseIsoMs(sub.lastPaymentEventTime || sub.lastPaymentAt);
              // Out-of-order guard: ignore stale payment failure older than latest completed payment
              if (lastPaymentMs > 0 && saleTimeMs < lastPaymentMs) {
                return { sub, staleIgnored: true as const, graceEnd: sub.gracePeriodEnd || null };
              }
              const candidateGrace = calculateGracePeriodEnd(nowIso, DEFAULT_GRACE_PERIOD_DAYS);
              const existingGraceMs = parseIsoMs(sub.gracePeriodEnd);
              const graceEnd =
                sub.status === 'grace_period' && existingGraceMs > parseIsoMs(candidateGrace)
                  ? sub.gracePeriodEnd!
                  : candidateGrace;

              tx.update(subRef, {
                status: 'grace_period',
                gracePeriodEnd: graceEnd,
                gracePeriodEndTs: toTimestampOrNull(graceEnd),
                lastWebhookEventId: eventId,
                updatedAt: nowIso,
              });
              tx.update(compRef, { subscriptionStatus: 'grace_period', updatedAt: nowIso });
              return { sub, staleIgnored: false as const, graceEnd };
            });

            if (failOutcome.staleIgnored) {
              summary = 'Ignored stale payment failure older than latest completed payment.';
              await evtRef.update({
                companyId,
                processingStatus: 'ignored',
                leaseExpiresAt: null,
                summary,
                processedAt: this.nowIso(),
              });
              return { ok: true, ignored: true, retried: claim.retried, eventId, eventType };
            }

            await this.db.collection('billing_transactions').doc(`tx_fail_${saleId}`.slice(0, 120)).set({
              id: `tx_fail_${saleId}`.slice(0, 120),
              companyId: failOutcome.sub.companyId,
              subscriptionId: failOutcome.sub.companyId,
              paypalSubscriptionId: paypalSubId,
              paypalTransactionId: saleId,
              paypalEventId: eventId,
              type: 'payment_failed',
              status: 'failed',
              amountUsd: saleAmount,
              currency: 'USD',
              planId: failOutcome.sub.planId,
              billingInterval: failOutcome.sub.billingInterval,
              description: `Payment failed (${eventType}); grace period until ${String(failOutcome.graceEnd).slice(0, 10)}`,
              occurredAt: saleTimeIso,
              createdAt: nowIso,
            } as BillingTransaction);
            await this.sendBillingEmail(failOutcome.sub.ownerEmail, {
              lang,
              event: 'payment_failed',
              companyName: failOutcome.sub.companyName,
              planId: failOutcome.sub.planId,
              billingInterval: failOutcome.sub.billingInterval,
              gracePeriodEnd: failOutcome.graceEnd,
              billingUrl,
            });
            summary = `Entered grace_period until ${failOutcome.graceEnd}`;
            break;
          }

          case 'BILLING.SUBSCRIPTION.SUSPENDED': {
            const suspOutcome = await this.db.runTransaction(async (tx) => {
              const freshSubSnap = await tx.get(subRef);
              if (!freshSubSnap.exists) throw new Error(`Subscription ${companyId} missing during webhook update`);
              const sub = freshSubSnap.data() as SubscriptionRecord;
              const lastPaymentMs = parseIsoMs(sub.lastPaymentEventTime || sub.lastPaymentAt);
              if (lastPaymentMs > 0 && eventCreatedAtMs < lastPaymentMs) {
                return { staleIgnored: true as const };
              }
              tx.update(subRef, {
                status: 'suspended',
                gracePeriodEndTs: null,
                lastWebhookEventId: eventId,
                updatedAt: nowIso,
              });
              tx.update(compRef, { subscriptionStatus: 'suspended', updatedAt: nowIso });
              return { staleIgnored: false as const };
            });

            if (suspOutcome.staleIgnored) {
              summary = 'Ignored stale suspension event older than latest completed payment.';
              await evtRef.update({
                companyId,
                processingStatus: 'ignored',
                leaseExpiresAt: null,
                summary,
                processedAt: this.nowIso(),
              });
              return { ok: true, ignored: true, retried: claim.retried, eventId, eventType };
            }
            summary = 'Subscription suspended';
            break;
          }

          case 'BILLING.SUBSCRIPTION.CANCELLED': {
            const cancelOutcome = await this.db.runTransaction(async (tx) => {
              const freshSubSnap = await tx.get(subRef);
              if (!freshSubSnap.exists) throw new Error(`Subscription ${companyId} missing during webhook update`);
              const sub = freshSubSnap.data() as SubscriptionRecord;
              const lastPaymentMs = parseIsoMs(sub.lastPaymentEventTime || sub.lastPaymentAt);
              if (lastPaymentMs > 0 && eventCreatedAtMs < lastPaymentMs) {
                return { sub, staleIgnored: true as const, nextStatus: sub.status };
              }
              const nextStatus: SubscriptionStatus = hasPaidAccessRemaining(sub.paidThrough, nowMs)
                ? 'cancelled'
                : 'expired';
              tx.update(subRef, {
                status: nextStatus,
                paidThroughTs: toTimestampOrNull(sub.paidThrough),
                cancelAtPeriodEnd: true,
                cancelledAt: nowIso,
                lastWebhookEventId: eventId,
                updatedAt: nowIso,
              });
              tx.update(compRef, { subscriptionStatus: nextStatus, updatedAt: nowIso });
              return { sub, staleIgnored: false as const, nextStatus };
            });

            if (cancelOutcome.staleIgnored) {
              summary = 'Ignored stale cancellation event older than latest completed payment.';
              await evtRef.update({
                companyId,
                processingStatus: 'ignored',
                leaseExpiresAt: null,
                summary,
                processedAt: this.nowIso(),
              });
              return { ok: true, ignored: true, retried: claim.retried, eventId, eventType };
            }
            await this.sendBillingEmail(cancelOutcome.sub.ownerEmail, {
              lang,
              event: cancelOutcome.nextStatus === 'expired' ? 'subscription_expired' : 'subscription_cancelled',
              companyName: cancelOutcome.sub.companyName,
              planId: cancelOutcome.sub.planId,
              billingInterval: cancelOutcome.sub.billingInterval,
              paidThrough: cancelOutcome.sub.paidThrough,
              billingUrl,
            });
            summary = `Subscription marked ${cancelOutcome.nextStatus}`;
            break;
          }

          case 'BILLING.SUBSCRIPTION.EXPIRED': {
            const sub = await this.db.runTransaction(async (tx) => {
              const freshSubSnap = await tx.get(subRef);
              if (!freshSubSnap.exists) throw new Error(`Subscription ${companyId} missing during webhook update`);
              const freshSub = freshSubSnap.data() as SubscriptionRecord;
              tx.update(subRef, {
                status: 'expired',
                gracePeriodEndTs: null,
                lastWebhookEventId: eventId,
                updatedAt: nowIso,
              });
              tx.update(compRef, { subscriptionStatus: 'expired', updatedAt: nowIso });
              return freshSub;
            });
            await this.sendBillingEmail(sub.ownerEmail, {
              lang,
              event: 'subscription_expired',
              companyName: sub.companyName,
              planId: sub.planId,
              billingInterval: sub.billingInterval,
              paidThrough: sub.paidThrough,
              billingUrl,
            });
            summary = 'Subscription expired';
            break;
          }

          case 'PAYMENT.SALE.REFUNDED':
          case 'PAYMENT.SALE.REVERSED': {
            const txType = eventType === 'PAYMENT.SALE.REFUNDED' ? 'refund' : 'reversal';
            const sub = await this.db.runTransaction(async (tx) => {
              const freshSubSnap = await tx.get(subRef);
              if (!freshSubSnap.exists) throw new Error(`Subscription ${companyId} missing during webhook update`);
              const freshSub = freshSubSnap.data() as SubscriptionRecord;
              tx.update(subRef, {
                status: 'suspended',
                paidThrough: nowIso,
                paidThroughTs: toTimestampOrNull(nowIso),
                gracePeriodEnd: null,
                gracePeriodEndTs: null,
                lastWebhookEventId: eventId,
                updatedAt: nowIso,
              });
              tx.update(compRef, { subscriptionStatus: 'suspended', updatedAt: nowIso });
              return freshSub;
            });
            await this.db.collection('billing_transactions').doc(`tx_rev_${saleId}`.slice(0, 120)).set({
              id: `tx_rev_${saleId}`.slice(0, 120),
              companyId: sub.companyId,
              subscriptionId: sub.companyId,
              paypalSubscriptionId: paypalSubId,
              paypalTransactionId: saleId,
              paypalEventId: eventId,
              type: txType,
              status: txType === 'refund' ? 'refunded' : 'reversed',
              amountUsd: saleAmount,
              currency: 'USD',
              planId: sub.planId,
              billingInterval: sub.billingInterval,
              description: `PayPal ${txType} received; entitlement suspended pending review`,
              occurredAt: saleTimeIso,
              createdAt: nowIso,
            } as BillingTransaction);
            summary = `Processed ${txType}; entitlement suspended`;
            break;
          }

          default:
            summary = `Ignored event type: ${eventType}`;
            await evtRef.update({
              companyId,
              processingStatus: 'ignored',
              leaseExpiresAt: null,
              summary,
              processedAt: nowIso,
            });
            return { ok: true, ignored: true, retried: claim.retried, eventId, eventType };
        }

        await this.writeAuditLog({
          companyId,
          action: `webhook_${eventType.toLowerCase()}`,
          actorUid: 'paypal_webhook',
          actorType: 'webhook',
          details: { eventId, paypalSubId, summary, retried: claim.retried },
        });
      }

      await evtRef.update({
        companyId,
        processingStatus: 'processed',
        leaseExpiresAt: null,
        error: null,
        summary,
        processedAt: this.nowIso(),
      });
      return { ok: true, retried: claim.retried, eventId, eventType };
    } catch (err: any) {
      if (!(err instanceof SaasServiceError && err.code === 'WEBHOOK_RETRY_REQUIRED')) {
        await evtRef.update({
          processingStatus: 'failed',
          leaseExpiresAt: null,
          error: (err?.message || String(err)).slice(0, 500),
          processedAt: this.nowIso(),
        });
      }
      throw err;
    }
  }

  private async findSubscriptionByPayPalId(paypalSubId: string) {
    if (!paypalSubId) return null;
    const snap = await this.db
      .collection('subscriptions')
      .where('paypalSubscriptionId', '==', paypalSubId)
      .get();
    return snap.empty ? null : snap.docs[0];
  }

  private async sendBillingEmail(
    toEmail: string,
    params: Parameters<typeof renderBillingLifecycleEmail>[0]
  ) {
    if (!EMAIL_REGEX.test(toEmail)) return;
    try {
      const rendered = renderBillingLifecycleEmail(params);
      await this.sendEmails({
        recipients: [{ email: toEmail }],
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
      });
    } catch (err: any) {
      console.warn('[SaaS] Billing email send warning:', err?.message || err);
    }
  }

  async getCompanyBillingSummary(companyId: string) {
    const cid = normalizeCompanyCode(companyId);
    const syncedSub = await this.syncSubscriptionExpiration(cid);
    const [compSnap, subSnap, txSnap, activeUserCount] = await Promise.all([
      this.db.collection('companies').doc(cid).get(),
      syncedSub ? Promise.resolve(null) : this.db.collection('subscriptions').doc(cid).get(),
      this.db.collection('billing_transactions').where('companyId', '==', cid).get(),
      this.countCompanyActiveUsers(cid),
    ]);

    const sub = syncedSub
      ? syncedSub
      : subSnap?.exists
        ? (subSnap.data() as SubscriptionRecord)
        : cid === INTERNAL_ABSAR_COMPANY_ID
          ? buildAbsarInternalSubscription({ nowIso: this.nowIso() })
          : null;

    const transactions = txSnap.docs
      .map((d) => d.data() as BillingTransaction)
      .sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());

    return {
      company: compSnap.exists ? { id: compSnap.id, ...(compSnap.data() || {}) } : null,
      subscription: sub,
      activeUserCount,
      availableSeats: sub?.isInternal
        ? INTERNAL_UNLIMITED_SEATS
        : Math.max(0, Number(sub?.maxActiveUsers || 0) - activeUserCount),
      transactions,
      paypalConfigured: this.paypal.isConfigured(),
      paypalEnv: this.paypal.getConfig().env,
    };
  }

  async reconcileCompanySubscription(params: {
    companyId: string;
    actorUid: string;
    actorType: BillingAuditLog['actorType'];
  }) {
    const cid = normalizeCompanyCode(params.companyId);
    const subRef = this.db.collection('subscriptions').doc(cid);
    const subSnap = await subRef.get();
    if (!subSnap.exists) {
      throw new SaasServiceError('Subscription record not found.', 404, 'SUB_NOT_FOUND');
    }
    const sub = subSnap.data() as SubscriptionRecord;
    if (sub.isInternal || cid === INTERNAL_ABSAR_COMPANY_ID) {
      return { subscription: sub, reconciled: false, note: 'Internal workspace is exempt from PayPal sync.' };
    }
    if (isFreeCompanySub(sub)) {
      return { subscription: sub, reconciled: false, note: 'Free workspace does not use PayPal billing.' };
    }
    if (!sub.paypalSubscriptionId) {
      throw new SaasServiceError('No PayPal subscription linked to this company.', 400, 'NO_PAYPAL_SUB');
    }
    if (!this.paypal.isConfigured()) {
      throw new SaasServiceError('PayPal is not configured on the server.', 503, 'PAYPAL_NOT_CONFIGURED');
    }

    const ppSub = await this.paypal.getSubscription(sub.paypalSubscriptionId);
    const ppStatus = String(ppSub.status || '').toUpperCase();
    const resolvedPlan = this.paypal.resolveTeamFlowPlanFromPayPalPlanId(ppSub.plan_id);
    const nowIso = this.nowIso();

    let nextStatus: SubscriptionStatus = sub.status;
    if (ppStatus === 'ACTIVE') nextStatus = 'active';
    else if (ppStatus === 'SUSPENDED') nextStatus = 'suspended';
    else if (ppStatus === 'EXPIRED') nextStatus = 'expired';
    else if (ppStatus === 'CANCELLED') {
      nextStatus = hasPaidAccessRemaining(sub.paidThrough, this.now().getTime()) ? 'cancelled' : 'expired';
    }

    const nextBillingIso = ppSub.billing_info?.next_billing_time || sub.nextBillingDate || null;
    const candidatePaidThrough =
      ppStatus === 'ACTIVE' && nextBillingIso && parseIsoMs(nextBillingIso) > parseIsoMs(sub.paidThrough)
        ? nextBillingIso
        : sub.paidThrough || null;

    const patch: Partial<SubscriptionRecord> = {
      status: nextStatus,
      nextBillingDate: nextBillingIso,
      paidThrough: candidatePaidThrough,
      paidThroughTs: toTimestampOrNull(candidatePaidThrough),
      lastReconciledAt: nowIso,
      updatedAt: nowIso,
    };
    if (nextStatus === 'active') {
      patch.gracePeriodEnd = null;
      patch.gracePeriodEndTs = null;
    } else if (nextStatus === 'suspended' || nextStatus === 'expired') {
      patch.gracePeriodEndTs = null;
    }
    if (resolvedPlan) {
      if (resolvedPlan.isLegacy) {
        // Preserve legacy subscriber pricing & seat limits untouched
        patch.planId = resolvedPlan.planId;
        patch.billingInterval = resolvedPlan.billingInterval;
        patch.maxActiveUsers = resolvedPlan.maxActiveUsers ?? sub.maxActiveUsers;
        patch.priceUsd = resolvedPlan.priceUsd ?? sub.priceUsd;
      } else {
        const plan = getPlan(resolvedPlan.planId);
        patch.planId = plan.id;
        patch.billingInterval = resolvedPlan.billingInterval;
        patch.maxActiveUsers = plan.maxActiveUsers;
        patch.priceUsd = getPlanPriceUsd(plan.id, resolvedPlan.billingInterval);
      }
      patch.isFree = false;
      patch.pendingPlanId = null;
      patch.pendingBillingInterval = null;
    }

    await subRef.update(patch);
    await this.db.collection('companies').doc(cid).update({
      subscriptionStatus: nextStatus,
      ...(resolvedPlan
        ? {
            planId: patch.planId,
            billingInterval: patch.billingInterval,
            maxActiveUsers: patch.maxActiveUsers,
            isFree: false,
          }
        : {}),
      updatedAt: nowIso,
    });

    await this.writeAuditLog({
      companyId: cid,
      action: 'subscription_reconciled',
      actorUid: params.actorUid,
      actorType: params.actorType,
      details: { paypalStatus: ppStatus, nextStatus, resolvedPlan },
    });

    return { subscription: { ...sub, ...patch }, reconciled: true };
  }

  async changeCompanyPlan(params: {
    companyId: string;
    newPlanId: unknown;
    newBillingInterval: unknown;
    appOrigin: string;
    actorUid: string;
    actorEmail?: string;
  }) {
    const cid = normalizeCompanyCode(params.companyId);
    if (!isPaidPlanId(params.newPlanId) || !isValidBillingInterval(params.newBillingInterval)) {
      throw new SaasServiceError(
        params.newPlanId === 'free'
          ? 'Automatic downgrade to Free is not supported through PayPal checkout. Please contact support.'
          : 'Invalid target plan or billing interval.',
        400,
        'INVALID_PLAN'
      );
    }

    const subRef = this.db.collection('subscriptions').doc(cid);
    const subSnap = await subRef.get();
    if (!subSnap.exists) {
      throw new SaasServiceError('Subscription record not found.', 404, 'SUB_NOT_FOUND');
    }
    const sub = subSnap.data() as SubscriptionRecord;
    if (sub.isInternal || cid === INTERNAL_ABSAR_COMPANY_ID) {
      throw new SaasServiceError('Internal ABSAR workspace cannot be changed via PayPal.', 400, 'INTERNAL_PROTECTED');
    }
    // Seamless upgrade from Free (or any non-internal workspace without an active PayPal subscription)
    if (isFreeCompanySub(sub) || !sub.paypalSubscriptionId) {
      const upgrade = await this.startUpgradeFromFree({
        companyId: cid,
        newPlanId: params.newPlanId,
        newBillingInterval: params.newBillingInterval,
        appOrigin: params.appOrigin,
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
      });
      return {
        requiresApproval: true,
        approvalUrl: upgrade.approvalUrl,
        intentId: upgrade.intentId,
        message: 'Please approve your subscription in PayPal to complete the upgrade.',
      };
    }
    if (!this.paypal.isConfigured()) {
      throw new SaasServiceError('PayPal is not configured on the server.', 503, 'PAYPAL_NOT_CONFIGURED');
    }

    const newPayPalPlanId = this.paypal.getPayPalPlanId(params.newPlanId, params.newBillingInterval);
    const returnUrl = `${params.appOrigin}/#/admin/billing?reconcile=1`;
    const cancelUrl = `${params.appOrigin}/#/admin/billing`;

    const revised = await this.paypal.reviseSubscription(
      sub.paypalSubscriptionId,
      newPayPalPlanId,
      returnUrl,
      cancelUrl
    );
    const nowIso = this.nowIso();

    // Do NOT grant new plan limit until PayPal confirms (especially when buyer reapproval is required!)
    if (revised.approvalUrl) {
      await subRef.update({
        pendingPlanId: params.newPlanId,
        pendingBillingInterval: params.newBillingInterval,
        updatedAt: nowIso,
      });
      await this.writeAuditLog({
        companyId: cid,
        action: 'plan_change_pending_approval',
        actorUid: params.actorUid,
        actorEmail: params.actorEmail || null,
        actorType: 'company_owner',
        details: { fromPlan: sub.planId, toPlan: params.newPlanId, toInterval: params.newBillingInterval },
      });
      return {
        requiresApproval: true,
        approvalUrl: revised.approvalUrl,
        message: 'Please approve the updated subscription in PayPal to complete your plan change.',
      };
    }

    // Immediate verified revision without reapproval -> reconcile from PayPal API
    const synced = await this.reconcileCompanySubscription({
      companyId: cid,
      actorUid: params.actorUid,
      actorType: 'company_owner',
    });
    return {
      requiresApproval: false,
      subscription: synced.subscription,
      message: 'Plan updated and verified with PayPal.',
    };
  }

  async cancelCompanySubscription(params: {
    companyId: string;
    reason?: string;
    actorUid: string;
    actorEmail?: string;
  }) {
    const cid = normalizeCompanyCode(params.companyId);
    const subRef = this.db.collection('subscriptions').doc(cid);
    const subSnap = await subRef.get();
    if (!subSnap.exists) {
      throw new SaasServiceError('Subscription not found.', 404, 'SUB_NOT_FOUND');
    }
    const sub = subSnap.data() as SubscriptionRecord;
    if (sub.isInternal || cid === INTERNAL_ABSAR_COMPANY_ID) {
      throw new SaasServiceError('Internal ABSAR workspace cannot be cancelled.', 400, 'INTERNAL_PROTECTED');
    }
    if (isFreeCompanySub(sub)) {
      throw new SaasServiceError('Free workspaces do not have a PayPal subscription to cancel.', 400, 'FREE_PLAN_NO_PAYPAL');
    }
    if (!sub.paypalSubscriptionId) {
      throw new SaasServiceError('No PayPal subscription to cancel.', 400, 'NO_PAYPAL_SUB');
    }
    if (!this.paypal.isConfigured()) {
      throw new SaasServiceError('PayPal is not configured on the server.', 503, 'PAYPAL_NOT_CONFIGURED');
    }

    await this.paypal.cancelSubscription(
      sub.paypalSubscriptionId,
      String(params.reason || 'Cancelled from TeamFlow Billing Dashboard').slice(0, 128)
    );

    const nowIso = this.nowIso();
    const keepAccess = hasPaidAccessRemaining(sub.paidThrough, this.now().getTime());
    const nextStatus: SubscriptionStatus = keepAccess ? 'cancelled' : 'expired';

    await subRef.update({
      status: nextStatus,
      cancelAtPeriodEnd: true,
      cancelledAt: nowIso,
      cancellationReason: String(params.reason || '').slice(0, 300) || null,
      updatedAt: nowIso,
    });
    await this.db.collection('companies').doc(cid).update({
      subscriptionStatus: nextStatus,
      updatedAt: nowIso,
    });

    await this.writeAuditLog({
      companyId: cid,
      action: 'subscription_cancelled_by_owner',
      actorUid: params.actorUid,
      actorEmail: params.actorEmail || null,
      actorType: 'company_owner',
      details: { reason: params.reason || '', paidThrough: sub.paidThrough || null, nextStatus },
    });

    return {
      status: nextStatus,
      paidThrough: sub.paidThrough || null,
      message: keepAccess
        ? `Subscription cancelled. Paid access continues until ${sub.paidThrough?.slice(0, 10)}.`
        : 'Subscription cancelled.',
    };
  }

  async ensureAbsarInternalEntitlement(actorUid: string, actorEmail?: string) {
    const absarRef = this.db.collection('subscriptions').doc(INTERNAL_ABSAR_COMPANY_ID);
    const compRef = this.db.collection('companies').doc(INTERNAL_ABSAR_COMPANY_ID);
    const existing = await absarRef.get();
    const compSnap = await compRef.get();

    const nowIso = this.nowIso();
    const record = buildAbsarInternalSubscription({
      ownerUid: compSnap.data()?.ownerId || existing.data()?.ownerUid || '',
      ownerEmail: compSnap.data()?.ownerEmail || existing.data()?.ownerEmail || '',
      nowIso: existing.exists ? existing.data()?.createdAt || nowIso : nowIso,
    });
    record.updatedAt = nowIso;

    await absarRef.set(record, { merge: true });
    if (compSnap.exists) {
      await compRef.update({
        subscriptionStatus: 'internal',
        planId: 'internal',
        billingInterval: 'internal',
        maxActiveUsers: INTERNAL_UNLIMITED_SEATS,
        isInternal: true,
        updatedAt: nowIso,
      });
    }

    await this.writeAuditLog({
      companyId: INTERNAL_ABSAR_COMPANY_ID,
      action: 'absar_internal_entitlement_ensured',
      actorUid,
      actorEmail: actorEmail || null,
      actorType: 'platform_owner',
      details: { preservedExistingCompany: compSnap.exists },
    });

    return record;
  }

  async getPlatformDashboardData() {
    const [companiesSnap, subsSnap, intentsSnap, usersSnap, webhooksSnap, auditSnap] =
      await Promise.all([
        this.db.collection('companies').get(),
        this.db.collection('subscriptions').get(),
        this.db.collection('checkout_intents').get(),
        this.db.collection('users').get(),
        this.db.collection('paypal_webhook_events').get(),
        this.db.collection('billing_audit_logs').get(),
      ]);

    const activeCountByCompany = new Map<string, number>();
    let totalActiveUsers = 0;
    for (const uDoc of usersSnap.docs) {
      const data = uDoc.data() || {};
      if (!usesPlace(data)) continue;
      const cid = normalizeCompanyCode(data.companyId || '');
      if (cid) {
        activeCountByCompany.set(cid, (activeCountByCompany.get(cid) || 0) + 1);
      }
      totalActiveUsers++;
    }

    const subsByCompany = new Map<string, SubscriptionRecord>();
    for (const sDoc of subsSnap.docs) {
      const rawSub = sDoc.data() as SubscriptionRecord;
      if (!isInternalCompanySub(sDoc.id, rawSub)) {
        const synced = await this.syncSubscriptionExpiration(sDoc.id);
        subsByCompany.set(sDoc.id, synced || rawSub);
      } else {
        subsByCompany.set(sDoc.id, rawSub);
      }
    }

    const metrics: PlatformDashboardMetrics = {
      totalCompanies: companiesSnap.size,
      internalCompanies: 0,
      commercialCompanies: 0,
      activeSubscriptions: 0,
      gracePeriodSubscriptions: 0,
      pastDueSubscriptions: 0,
      pendingCheckouts: 0,
      failedProvisioning: 0,
      suspendedSubscriptions: 0,
      cancelledSubscriptions: 0,
      expiredSubscriptions: 0,
      totalActiveUsers,
      estimatedMrrUsd: 0,
      estimatedArrUsd: 0,
      planBreakdown: { free: 0, starter: 0, basic: 0, standard: 0, pro: 0, business: 0, growth: 0, internal: 0 },
    };

    const companies = companiesSnap.docs.map((cDoc) => {
      const c = cDoc.data() || {};
      const sub = subsByCompany.get(cDoc.id) || null;
      const isInternal = cDoc.id === INTERNAL_ABSAR_COMPANY_ID || Boolean(sub?.isInternal) || Boolean(c.isInternal);
      const isFree = !isInternal && (sub?.planId === 'free' || sub?.isFree === true || c.isFree === true);
      const status: SubscriptionStatus = isInternal ? 'internal' : sanitizeStatus(sub?.status || c.subscriptionStatus || 'active');
      const planId: PlanId | 'internal' = isInternal ? 'internal' : (sub?.planId || c.planId || 'free');
      const billingInterval: BillingInterval | 'free' | 'internal' = isInternal
        ? 'internal'
        : isFree
          ? 'free'
          : (sub?.billingInterval || 'monthly');

      if (isInternal) metrics.internalCompanies++;
      else metrics.commercialCompanies++;

      metrics.planBreakdown[planId] = (metrics.planBreakdown[planId] || 0) + 1;

      if (status === 'active') {
        if (sub && !isInternal) {
          metrics.activeSubscriptions++;
          metrics.estimatedMrrUsd += getPlanMonthlyEquivalentUsd(planId, billingInterval, sub.priceUsd);
        }
      } else if (status === 'grace_period') {
        metrics.gracePeriodSubscriptions++;
      } else if (status === 'past_due') {
        metrics.pastDueSubscriptions++;
      } else if (status === 'suspended') {
        metrics.suspendedSubscriptions++;
      } else if (status === 'cancelled') {
        metrics.cancelledSubscriptions++;
      } else if (status === 'expired') {
        metrics.expiredSubscriptions++;
      }

      return {
        companyId: cDoc.id,
        companyName: c.name || c.companyName || cDoc.id,
        ownerId: c.ownerId || sub?.ownerUid || '',
        ownerEmail: c.ownerEmail || sub?.ownerEmail || '',
        country: c.country || '',
        isInternal,
        isFree,
        status,
        planId,
        billingInterval,
        maxActiveUsers: isInternal ? INTERNAL_UNLIMITED_SEATS : Number(sub?.maxActiveUsers ?? c.maxActiveUsers ?? 0),
        activeUserCount: activeCountByCompany.get(cDoc.id) || 0,
        paypalSubscriptionId: sub?.paypalSubscriptionId || null,
        paidThrough: sub?.paidThrough || null,
        nextBillingDate: sub?.nextBillingDate || null,
        lastPaymentAt: sub?.lastPaymentAt || null,
        createdAt: c.createdAt || sub?.createdAt || null,
      };
    });

    metrics.estimatedMrrUsd = Number(metrics.estimatedMrrUsd.toFixed(2));
    metrics.estimatedArrUsd = Number((metrics.estimatedMrrUsd * 12).toFixed(2));

    const intents = intentsSnap.docs
      .map((d) => d.data() as CheckoutIntent)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

    for (const intent of intents) {
      if (intent.status === 'created' || intent.status === 'awaiting_payment') {
        metrics.pendingCheckouts++;
      }
      if (intent.provisioningStatus === 'retry_pending' || intent.provisioningStatus === 'failed') {
        metrics.failedProvisioning++;
      }
    }

    const webhookEvents = webhooksSnap.docs
      .map((d) => d.data() as PayPalWebhookEvent)
      .sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime())
      .slice(0, 50);

    const auditLogs = auditSnap.docs
      .map((d) => d.data() as BillingAuditLog)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 50);

    return {
      metrics,
      companies: companies.sort((a, b) => (a.isInternal === b.isInternal ? a.companyName.localeCompare(b.companyName) : a.isInternal ? -1 : 1)),
      provisioningQueue: intents.filter((i) => i.status !== 'provisioned').slice(0, 50),
      webhookEvents,
      auditLogs,
      paypalConfig: {
        env: this.paypal.getConfig().env,
        configured: this.paypal.isConfigured(),
        missingVars: this.paypal.getConfig().missingVars,
      },
    };
  }

  async setManualEntitlement(params: {
    companyId: string;
    status: SubscriptionStatus;
    planId: PlanId | 'internal';
    maxActiveUsers: number;
    isInternal: boolean;
    notes?: string;
    actorUid: string;
    actorEmail?: string;
  }) {
    const cid = normalizeCompanyCode(params.companyId);
    if (!cid) throw new SaasServiceError('Invalid companyId.', 400, 'INVALID_COMPANY');

    const compRef = this.db.collection('companies').doc(cid);
    const compSnap = await compRef.get();
    if (!compSnap.exists) {
      throw new SaasServiceError('Company not found.', 404, 'COMPANY_NOT_FOUND');
    }

    const safeStatus = sanitizeStatus(params.status);
    const safeMax = params.isInternal
      ? INTERNAL_UNLIMITED_SEATS
      : Math.max(1, Math.min(100_000, Math.floor(Number(params.maxActiveUsers || 20))));
    const safePlan: PlanId | 'internal' =
      params.planId === 'internal' || isValidPlanId(params.planId) ? params.planId : 'starter';
    const nowIso = this.nowIso();

    const subRef = this.db.collection('subscriptions').doc(cid);
    const subSnap = await subRef.get();
    const prev = subSnap.exists ? (subSnap.data() as SubscriptionRecord) : null;

    const isFree = !params.isInternal && safePlan === 'free';
    const resolvedInterval: BillingInterval | 'free' | 'internal' = params.isInternal
      ? 'internal'
      : isFree
        ? 'free'
        : prev?.billingInterval === 'yearly'
          ? 'yearly'
          : 'monthly';

    const resolvedPaidThrough =
      params.isInternal || isFree
        ? null
        : safeStatus === 'active'
          ? hasPaidAccessRemaining(prev?.paidThrough, this.now().getTime())
            ? prev!.paidThrough!
            : calculatePaidThrough(nowIso, resolvedInterval === 'yearly' ? 'yearly' : 'monthly')
          : prev?.paidThrough || null;
    const resolvedGraceEnd =
      !params.isInternal && !isFree && safeStatus === 'grace_period'
        ? isGraceActive(prev?.gracePeriodEnd, this.now().getTime())
          ? prev!.gracePeriodEnd!
          : calculateGracePeriodEnd(nowIso, DEFAULT_GRACE_PERIOD_DAYS)
        : null;

    const updated: SubscriptionRecord = {
      companyId: cid,
      companyName: compSnap.data()?.name || compSnap.data()?.companyName || cid,
      ownerUid: prev?.ownerUid || compSnap.data()?.ownerId || '',
      ownerEmail: prev?.ownerEmail || compSnap.data()?.ownerEmail || '',
      planId: safePlan,
      billingInterval: resolvedInterval,
      status: safeStatus,
      isInternal: Boolean(params.isInternal),
      isFree,
      maxActiveUsers: safeMax,
      priceUsd:
        params.isInternal || isFree
          ? 0
          : safePlan !== 'internal'
            ? prev && prev.planId === safePlan && typeof prev.priceUsd === 'number' && prev.priceUsd > 0
              ? prev.priceUsd
              : getPlanPriceUsd(safePlan, resolvedInterval === 'yearly' ? 'yearly' : 'monthly')
            : 0,
      currency: 'USD',
      paypalSubscriptionId: prev?.paypalSubscriptionId || null,
      paypalPlanId: prev?.paypalPlanId || null,
      paidThrough: resolvedPaidThrough,
      paidThroughTs: params.isInternal || isFree ? null : toTimestampOrNull(resolvedPaidThrough),
      gracePeriodEnd: resolvedGraceEnd,
      gracePeriodEndTs: params.isInternal || isFree ? null : toTimestampOrNull(resolvedGraceEnd),
      notes: String(params.notes || '').slice(0, 500) || null,
      createdAt: prev?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    await subRef.set(updated, { merge: true });
    await compRef.update({
      subscriptionStatus: safeStatus,
      planId: safePlan,
      billingInterval: resolvedInterval,
      maxActiveUsers: safeMax,
      isInternal: Boolean(params.isInternal),
      isFree,
      updatedAt: nowIso,
    });

    await this.writeAuditLog({
      companyId: cid,
      action: 'platform_manual_entitlement_updated',
      actorUid: params.actorUid,
      actorEmail: params.actorEmail || null,
      actorType: 'platform_owner',
      details: {
        previousStatus: prev?.status || null,
        nextStatus: safeStatus,
        planId: safePlan,
        maxActiveUsers: safeMax,
        isInternal: Boolean(params.isInternal),
        notes: params.notes || '',
      },
    });

    return updated;
  }

  /**
   * Sends a secure TeamFlow password-setup link to an already-paid (or existing) account.
   * Always returns a generic success message to prevent email enumeration.
   */
  async requestAccountActivation(params: {
    email: string;
    companyId?: string;
    appOrigin: string;
  }): Promise<{ ok: true; message: string; emailDelivered: boolean; useClientResetFallback: boolean }> {
    const email = String(params.email || '').trim().toLowerCase();
    const genericMessage =
      'If an account exists for that email address, a secure password-setup link has been sent. Please check your inbox and spam folder.';

    if (!EMAIL_REGEX.test(email)) {
      throw new SaasServiceError('Please enter a valid email address.', 400, 'INVALID_EMAIL');
    }

    if (!this.auth) {
      return {
        ok: true,
        message: genericMessage,
        emailDelivered: false,
        useClientResetFallback: true,
      };
    }

    try {
      const authUser = await this.auth.getUserByEmail(email);
      if (!authUser?.uid) {
        return {
          ok: true,
          message: genericMessage,
          emailDelivered: false,
          useClientResetFallback: false,
        };
      }

      // Resolve company context without disclosing existence if mismatched
      const userSnap = await this.db.collection('users').doc(authUser.uid).get();
      const userData = userSnap.exists ? userSnap.data() || {} : {};
      let resolvedCompanyId = normalizeCompanyCode(userData.companyId || '');
      let companyName = String(userData.company || resolvedCompanyId || 'TeamFlow Workspace');
      let lang: 'en' | 'ar' = 'en';

      if (params.companyId) {
        const ownedSnap = await this.db
          .collection('companies')
          .where('ownerId', '==', authUser.uid)
          .get();
        const candidateIds = [
          resolvedCompanyId,
          ...(Array.isArray(userData.allowedCompanies) ? userData.allowedCompanies : []),
          ...ownedSnap.docs.map((d) => d.id),
        ];
        const matched = resolveMatchingCompanyId(params.companyId, candidateIds);
        if (matched) {
          resolvedCompanyId = matched;
        }
      }

      if (resolvedCompanyId) {
        const compSnap = await this.db.collection('companies').doc(resolvedCompanyId).get();
        if (compSnap.exists) {
          const cd = compSnap.data() || {};
          companyName = String(cd.name || cd.companyName || companyName);
          if (cd.preferredLanguage === 'ar') lang = 'ar';
        }
      }

      const setupLink = await this.auth.generatePasswordResetLink(email, {
        url: `${params.appOrigin}/#/login`,
      });

      const subSnap = resolvedCompanyId
        ? await this.db.collection('subscriptions').doc(resolvedCompanyId).get()
        : null;
      const subData = subSnap?.exists ? (subSnap.data() as SubscriptionRecord) : null;

      const rendered = renderWelcomeActivationEmail({
        lang,
        ownerName: String(userData.name || authUser.email || email),
        companyName,
        companyId: resolvedCompanyId || 'TEAMFLOW',
        planId: subData && subData.planId !== 'internal' ? subData.planId : 'starter',
        billingInterval:
          subData && subData.billingInterval !== 'internal' ? subData.billingInterval : 'monthly',
        maxActiveUsers: Number(subData?.maxActiveUsers || 20),
        loginUrl: `${params.appOrigin}/#/login`,
        passwordSetupLink: setupLink,
      });

      const emailResult = await this.sendEmails({
        recipients: [{ email, name: String(userData.name || '') || undefined }],
        subject:
          lang === 'ar'
            ? `تعيين كلمة المرور لحسابك في تيم فلو — ${companyName}`
            : `Set your TeamFlow password — ${companyName}`,
        html: rendered.html,
        text: rendered.text,
      });

      const delivered = emailResult.sent > 0;
      await this.writeAuditLog({
        companyId: resolvedCompanyId || null,
        action: 'account_activation_link_requested',
        actorUid: authUser.uid,
        actorEmail: email,
        actorType: 'system',
        details: {
          emailDelivered: delivered,
          provider: emailResult.provider,
        },
      });

      return {
        ok: true,
        message: genericMessage,
        emailDelivered: delivered,
        useClientResetFallback: !delivered,
      };
    } catch (err: any) {
      if (mapAuthNotFound(err)) {
        return {
          ok: true,
          message: genericMessage,
          emailDelivered: false,
          useClientResetFallback: false,
        };
      }
      console.warn('[SaaS] Account activation email warning:', err?.message || err);
      return {
        ok: true,
        message: genericMessage,
        emailDelivered: false,
        useClientResetFallback: true,
      };
    }
  }

  /**
   * Idempotent, dry-run-by-default repair and verification for provisioned SaaS companies.
   * Checks owner association, users/{uid}, allowedCompanies, company_memberships,
   * employee_private, settings/config_{cid}, and default approval_workflows.
   * NEVER deletes data or modifies financial records, subscriptions, or existing employees.
   */
  async repairCompanyWorkspace(params: {
    companyId: string;
    apply?: boolean;
    actorUid?: string;
    actorEmail?: string;
  }): Promise<{
    companyId: string;
    dryRun: boolean;
    applied: boolean;
    checks: Record<string, boolean>;
    plannedFixes: string[];
    appliedFixes: string[];
    warnings: string[];
  }> {
    const rawInput = String(params.companyId || '').trim();
    if (!rawInput) {
      throw new SaasServiceError('Missing companyId.', 400, 'INVALID_COMPANY');
    }

    const dryRun = params.apply !== true;
    const nowIso = this.nowIso();
    const plannedFixes: string[] = [];
    const appliedFixes: string[] = [];
    const warnings: string[] = [];

    // Resolve exact stored company ID (handles hyphenless input like TFCODH06UW -> TFCO-DH06UW)
    let resolvedCompanyId = normalizeCompanyCode(rawInput);
    let compRef = this.db.collection('companies').doc(resolvedCompanyId);
    let compSnap = await compRef.get();

    if (!compSnap.exists) {
      const targetKey = canonicalCompanyCodeKey(rawInput);
      const allCompaniesSnap = await this.db.collection('companies').get();
      const matchedDoc = allCompaniesSnap.docs.find(
        (d) => canonicalCompanyCodeKey(d.id) === targetKey
      );
      if (matchedDoc) {
        resolvedCompanyId = matchedDoc.id;
        compRef = this.db.collection('companies').doc(resolvedCompanyId);
        compSnap = matchedDoc;
      }
    }

    if (!compSnap.exists) {
      throw new SaasServiceError(`Company "${rawInput}" was not found.`, 404, 'COMPANY_NOT_FOUND');
    }

    const compData = compSnap.data() || {};
    const companyName = String(compData.name || compData.companyName || resolvedCompanyId);
    const ownerEmail = String(compData.ownerEmail || '').trim().toLowerCase();
    let ownerUid = String(compData.ownerId || '').trim();

    const subSnap = await this.db.collection('subscriptions').doc(resolvedCompanyId).get();
    const subData = subSnap.exists ? (subSnap.data() as SubscriptionRecord) : null;

    if (!ownerUid && subData?.ownerUid) {
      ownerUid = String(subData.ownerUid).trim();
    }
    if (!ownerUid && ownerEmail && this.auth) {
      try {
        const authUser = await this.auth.getUserByEmail(ownerEmail);
        ownerUid = authUser.uid;
      } catch (err: any) {
        if (!mapAuthNotFound(err)) {
          warnings.push(`Auth lookup warning for ${ownerEmail}: ${err?.message || err}`);
        }
      }
    }

    const checks: Record<string, boolean> = {
      companyExists: compSnap.exists,
      hasOwnerId: Boolean(ownerUid),
      subscriptionExists: subSnap.exists,
      ownerUserExists: false,
      ownerAllowedCompanyLinked: false,
      ownerMembershipValid: false,
      ownerPrivateProfileExists: false,
      settingsDocExists: false,
      workflowsExist: false,
    };

    if (!subSnap.exists) {
      warnings.push(
        `No subscriptions/${resolvedCompanyId} record exists. Financial/subscription records are not auto-invented by repair.`
      );
    }

    if (!ownerUid) {
      warnings.push(
        `Unable to resolve owner UID for ${resolvedCompanyId}. Check companies/${resolvedCompanyId}.ownerId and ownerEmail.`
      );
      return {
        companyId: resolvedCompanyId,
        dryRun,
        applied: false,
        checks,
        plannedFixes,
        appliedFixes,
        warnings,
      };
    }

    const ownerWorkflowRoles: Array<'admin' | 'hr_manager' | 'finance_manager' | 'ceo'> = [
      'admin',
      'hr_manager',
      'finance_manager',
      'ceo',
    ];

    if (compData.ownerId !== ownerUid) {
      plannedFixes.push(`Set companies/${resolvedCompanyId}.ownerId = "${ownerUid}"`);
      if (!dryRun) {
        await compRef.set({ ownerId: ownerUid, updatedAt: nowIso }, { merge: true });
        appliedFixes.push(`Updated companies/${resolvedCompanyId}.ownerId`);
      }
    }

    // 1. Check users/{ownerUid}
    const userRef = this.db.collection('users').doc(ownerUid);
    const userSnap = await userRef.get();
    if (userSnap.exists) {
      checks.ownerUserExists = true;
      const uData = userSnap.data() || {};
      const prevAllowed: string[] = Array.isArray(uData.allowedCompanies)
        ? uData.allowedCompanies.map((c: any) => String(c))
        : uData.companyId
          ? [String(uData.companyId)]
          : [];
      const hasLinked = prevAllowed.some(
        (c) => canonicalCompanyCodeKey(c) === canonicalCompanyCodeKey(resolvedCompanyId)
      );
      const needsExactId = !prevAllowed.includes(resolvedCompanyId);
      checks.ownerAllowedCompanyLinked = hasLinked && !needsExactId;

      const patch: Record<string, any> = {};
      if (!uData.companyId) {
        patch.companyId = resolvedCompanyId;
        patch.company = companyName;
        patch.role = 'admin';
        patch.workflowRoles = ownerWorkflowRoles;
        patch.disabled = false;
        patch.activationStatus = 'active';
      }
      if (!hasLinked || needsExactId) {
        patch.allowedCompanies = Array.from(new Set([...prevAllowed, resolvedCompanyId]));
      }
      if (Object.keys(patch).length > 0) {
        plannedFixes.push(
          `Merge users/${ownerUid} fields (${Object.keys(patch).join(', ')}) without altering any other company's role`
        );
        if (!dryRun) {
          await userRef.set(patch, { merge: true });
          appliedFixes.push(`Updated users/${ownerUid} (${Object.keys(patch).join(', ')})`);
        }
      }
    } else {
      plannedFixes.push(`Create active admin profile users/${ownerUid} for ${resolvedCompanyId}`);
      if (!dryRun) {
        await userRef.set({
          email: ownerEmail || subData?.ownerEmail || '',
          name: String(compData.ownerName || ownerEmail || 'Company Admin'),
          employeeId: 'OWN-001',
          department: 'Management',
          role: 'admin',
          workflowRoles: ownerWorkflowRoles,
          disabled: false,
          activationStatus: 'active',
          company: companyName,
          companyId: resolvedCompanyId,
          allowedCompanies: [resolvedCompanyId],
          avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(String(compData.ownerName || 'Admin'))}&background=142D4E&color=ffffff`,
        });
        appliedFixes.push(`Created users/${ownerUid}`);
      }
    }

    // 2. Check company_memberships/{companyId}_{ownerUid}
    const membershipId = getCompanyMembershipDocId(resolvedCompanyId, ownerUid);
    const membershipRef = this.db.collection('company_memberships').doc(membershipId);
    const membershipSnap = await membershipRef.get();
    const mData = membershipSnap.exists ? membershipSnap.data() || {} : null;
    const isMembershipValid = Boolean(
      mData &&
        mData.companyId === resolvedCompanyId &&
        mData.userId === ownerUid &&
        mData.role === 'admin' &&
        mData.status === 'active'
    );
    checks.ownerMembershipValid = isMembershipValid;
    if (!isMembershipValid) {
      plannedFixes.push(
        `${membershipSnap.exists ? 'Update' : 'Create'} company_memberships/${membershipId} (role=admin, status=active, isOwner=true)`
      );
      if (!dryRun) {
        await membershipRef.set(
          {
            id: membershipId,
            companyId: resolvedCompanyId,
            userId: ownerUid,
            role: 'admin',
            status: 'active',
            isOwner: true,
            workflowRoles: ownerWorkflowRoles,
            createdAt: mData?.createdAt || nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );
        appliedFixes.push(`Ensured company_memberships/${membershipId}`);
      }
    }

    // 3. Check employee_private/{ownerUid} (never overwrite existing payroll!)
    const privRef = this.db.collection('employee_private').doc(ownerUid);
    const privSnap = await privRef.get();
    checks.ownerPrivateProfileExists = privSnap.exists;
    if (!privSnap.exists) {
      plannedFixes.push(`Create default employee_private/${ownerUid} for ${resolvedCompanyId}`);
      if (!dryRun) {
        await privRef.set({
          userId: ownerUid,
          companyId: resolvedCompanyId,
          grossSalary: 0,
          standardHours: 8,
          disableOvertime: true,
          disableDeductions: false,
          isOnLeave: false,
          updatedAt: nowIso,
        });
        appliedFixes.push(`Created employee_private/${ownerUid}`);
      }
    }

    // 4. Check settings/config_{companyId}
    const settingsRef = this.db.collection('settings').doc(`config_${resolvedCompanyId}`);
    const settingsSnap = await settingsRef.get();
    checks.settingsDocExists = settingsSnap.exists;
    if (!settingsSnap.exists) {
      plannedFixes.push(`Create default settings/config_${resolvedCompanyId}`);
      if (!dryRun) {
        await settingsRef.set({
          companyId: resolvedCompanyId,
          standardHours: 240,
          reportFromDate: '',
          reportToDate: '',
        });
        appliedFixes.push(`Created settings/config_${resolvedCompanyId}`);
      }
    }

    // 5. Check default approval_workflows
    const wfSnap = await this.db
      .collection('approval_workflows')
      .where('companyId', '==', resolvedCompanyId)
      .get();
    checks.workflowsExist = !wfSnap.empty;
    if (wfSnap.empty) {
      const seeds = buildDefaultWorkflowSeeds(resolvedCompanyId, ownerUid);
      plannedFixes.push(`Seed ${seeds.length} default approval_workflows for ${resolvedCompanyId}`);
      if (!dryRun) {
        const seedTs = Timestamp.fromDate(this.now());
        for (let i = 0; i < seeds.length; i++) {
          const wfId = `wf_default_${resolvedCompanyId}_${i + 1}`;
          await this.db.collection('approval_workflows').doc(wfId).set({
            ...seeds[i],
            createdAt: seedTs,
            updatedAt: seedTs,
          });
        }
        appliedFixes.push(`Seeded ${seeds.length} default approval_workflows`);
      }
    }

    if (!dryRun && appliedFixes.length > 0) {
      await this.writeAuditLog({
        companyId: resolvedCompanyId,
        action: 'company_workspace_repaired',
        actorUid: params.actorUid || 'admin_script',
        actorEmail: params.actorEmail || null,
        actorType: params.actorUid ? 'platform_owner' : 'system',
        details: {
          appliedFixes,
          warnings,
        },
      });
    }

    return {
      companyId: resolvedCompanyId,
      dryRun,
      applied: !dryRun && appliedFixes.length > 0,
      checks,
      plannedFixes,
      appliedFixes,
      warnings,
    };
  }
}
