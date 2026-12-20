import crypto from 'crypto';
import express from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { SaasService, SaasServiceError, isActiveCompanyUserDoc } from './saasService.js';
import {
  getCompanyMembershipDocId,
  normalizeCompanyCode,
  resolveMatchingCompanyId,
} from '../utils/saasPlans.js';

export interface SaasRouterDeps {
  getService: () => SaasService | null;
  db: Firestore | null;
  verifyBearerUser: (
    req: express.Request,
    res: express.Response
  ) => Promise<DecodedIdToken | null>;
  tryVerifyBearerUser: (req: express.Request) => Promise<DecodedIdToken | null>;
  resolveOrigin: (req: express.Request) => string;
  platformOwnerUids?: Set<string>;
  platformOwnerEmail?: string;
}

/**
 * Strictly server-side Platform Owner check.
 * Checks Firebase custom claim `platformOwner === true`, OR server-configured
 * `PLATFORM_OWNER_UIDS`, OR verified `PLATFORM_OWNER_EMAIL` env var.
 * NEVER trusts client-supplied role fields.
 */
export function isPlatformOwnerToken(
  decoded: DecodedIdToken | null,
  overrides?: { uids?: Set<string>; email?: string }
): boolean {
  if (!decoded) return false;
  if ((decoded as any).platformOwner === true) return true;

  const envUids =
    overrides?.uids ??
    new Set(
      String(process.env.PLATFORM_OWNER_UIDS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );
  if (envUids.size > 0 && envUids.has(decoded.uid)) return true;

  const envEmail = String(
    overrides?.email !== undefined ? overrides.email : process.env.PLATFORM_OWNER_EMAIL || ''
  )
    .trim()
    .toLowerCase();
  if (
    envEmail &&
    decoded.email_verified === true &&
    typeof decoded.email === 'string' &&
    decoded.email.trim().toLowerCase() === envEmail
  ) {
    return true;
  }

  return false;
}

function handleSaasError(res: express.Response, err: any) {
  if (err instanceof SaasServiceError) {
    return res.status(err.status).json({
      error: err.message,
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
    });
  }
  console.error('[SaaS Route Error]', err?.message || err);
  return res.status(500).json({ error: err?.message || 'Unexpected billing error.' });
}

export function createSaasRouter(deps: SaasRouterDeps): express.Router {
  const router = express.Router();

  // Lightweight sliding-window rate limiter for public checkout endpoints
  const publicHits = new Map<string, number[]>();
  const PUBLIC_WINDOW_MS = 60_000;
  const PUBLIC_MAX_HITS = 25;

  // Dedicated stricter limiter for permanent Free workspace signups (abuse protection)
  const freeHits = new Map<string, number[]>();
  const FREE_WINDOW_MS = 15 * 60_000;
  const FREE_MAX_HITS = 5;

  const getClientIp = (req: express.Request): string =>
    String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
    req.socket.remoteAddress ||
    'unknown';

  const checkFreeRateLimit = (req: express.Request, res: express.Response): string | null => {
    const rawIp = getClientIp(req);
    const now = Date.now();
    const hits = (freeHits.get(rawIp) || []).filter((t) => now - t < FREE_WINDOW_MS);
    if (hits.length >= FREE_MAX_HITS) {
      res.status(429).json({
        error: 'Too many Free workspace registration attempts from this network. Please wait a few minutes and try again.',
        code: 'FREE_RATE_LIMITED',
      });
      return null;
    }
    hits.push(now);
    if (freeHits.size > 5000) freeHits.clear();
    freeHits.set(rawIp, hits);
    const dayBucket = new Date(now).toISOString().slice(0, 10);
    return crypto.createHash('sha256').update(`${rawIp}:${dayBucket}`).digest('hex').slice(0, 16);
  };

  const checkPublicRateLimit = (req: express.Request, res: express.Response): boolean => {
    const rawIp = getClientIp(req);
    const now = Date.now();
    const hits = (publicHits.get(rawIp) || []).filter((t) => now - t < PUBLIC_WINDOW_MS);
    if (hits.length >= PUBLIC_MAX_HITS) {
      res.status(429).json({ error: 'Too many requests. Please try again in a minute.' });
      return false;
    }
    hits.push(now);
    if (publicHits.size > 5000) publicHits.clear();
    publicHits.set(rawIp, hits);
    return true;
  };

  const requireService = (res: express.Response): SaasService | null => {
    const svc = deps.getService();
    if (!svc) {
      res.status(503).json({
        error: 'Billing service unavailable: Firebase Admin Firestore is not configured on the server.',
        code: 'ADMIN_DB_UNAVAILABLE',
      });
      return null;
    }
    return svc;
  };

  const requireCompanyAdminOrOwner = async (
    req: express.Request,
    res: express.Response,
    requestedCompanyId?: string
  ): Promise<{ decoded: DecodedIdToken; companyId: string; isOwner: boolean } | null> => {
    const decoded = await deps.verifyBearerUser(req, res);
    if (!decoded) return null;
    if (!deps.db) {
      res.status(503).json({ error: 'Admin Firestore unavailable.' });
      return null;
    }

    const userSnap = await deps.db.collection('users').doc(decoded.uid).get();
    if (!userSnap.exists) {
      res.status(403).json({ error: 'Forbidden: User profile not found.' });
      return null;
    }
    const userData = userSnap.data() || {};
    if (!isActiveCompanyUserDoc(userData)) {
      res.status(403).json({ error: 'Forbidden: Active account required.' });
      return null;
    }

    const userCompanyId = normalizeCompanyCode(userData.companyId);
    const allowedCompanies = Array.isArray(userData.allowedCompanies)
      ? userData.allowedCompanies.map((c: any) => normalizeCompanyCode(c)).filter(Boolean)
      : [];

    // Resolve separator-insensitive Company ID (e.g. TFCODH06UW -> TFCO-DH06UW) against authorized docs
    let targetCompanyId = normalizeCompanyCode(requestedCompanyId || userCompanyId);
    if (!targetCompanyId) {
      res.status(400).json({ error: 'Missing companyId.' });
      return null;
    }

    let compSnap = await deps.db.collection('companies').doc(targetCompanyId).get();
    if (!compSnap.exists) {
      const ownedSnap = await deps.db
        .collection('companies')
        .where('ownerId', '==', decoded.uid)
        .get();
      const matched = resolveMatchingCompanyId(targetCompanyId, [
        userCompanyId,
        ...allowedCompanies,
        ...ownedSnap.docs.map((d) => d.id),
      ]);
      if (matched) {
        targetCompanyId = matched;
        compSnap = await deps.db.collection('companies').doc(targetCompanyId).get();
      }
    }

    const isPlatform = isPlatformOwnerToken(decoded, {
      uids: deps.platformOwnerUids,
      email: deps.platformOwnerEmail,
    });
    const isOwner = Boolean(compSnap.exists && compSnap.data()?.ownerId === decoded.uid);
    const isSameCompanyAdmin =
      targetCompanyId === userCompanyId && userData.role === 'admin';

    const membershipSnap = await deps.db
      .collection('company_memberships')
      .doc(getCompanyMembershipDocId(targetCompanyId, decoded.uid))
      .get();
    const membershipData = membershipSnap.exists ? membershipSnap.data() || {} : null;
    const isMembershipAdmin = Boolean(
      membershipData &&
        membershipData.companyId === targetCompanyId &&
        membershipData.userId === decoded.uid &&
        membershipData.status === 'active' &&
        membershipData.role === 'admin'
    );

    const isAuthorizedMultiCompanyAdmin =
      userData.role === 'admin' && allowedCompanies.includes(targetCompanyId);

    if (!isPlatform && !isOwner && !isSameCompanyAdmin && !isMembershipAdmin && !isAuthorizedMultiCompanyAdmin) {
      res.status(403).json({
        error: 'Forbidden: Only the company owner or authorized billing admin can access billing for this company.',
      });
      return null;
    }

    return { decoded, companyId: targetCompanyId, isOwner };
  };

  const requirePlatformOwner = async (
    req: express.Request,
    res: express.Response
  ): Promise<DecodedIdToken | null> => {
    const decoded = await deps.verifyBearerUser(req, res);
    if (!decoded) return null;
    if (
      !isPlatformOwnerToken(decoded, {
        uids: deps.platformOwnerUids,
        email: deps.platformOwnerEmail,
      })
    ) {
      res.status(403).json({ error: 'Forbidden: Platform owner authorization required.' });
      return null;
    }
    return decoded;
  };

  // ── PUBLIC ENDPOINTS ──────────────────────────────────────────────────────
  router.get('/billing/plans', (_req, res) => {
    const svc = deps.getService();
    if (svc) {
      return res.json(svc.getPublicPlansCatalog());
    }
    // Still return canonical catalog metadata safely even when DB isn't attached
    return res.json({
      plans: [],
      currency: 'USD',
      freeTrial: false,
      paypalEnv: process.env.PAYPAL_ENV === 'live' ? 'live' : 'sandbox',
      paypalConfigured: Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET),
    });
  });

  router.post('/billing/checkout-intent', async (req, res) => {
    if (!checkPublicRateLimit(req, res)) return;
    const svc = requireService(res);
    if (!svc) return;
    try {
      const maybeUser = await deps.tryVerifyBearerUser(req);
      const { intent, existingAccountFound, authAccountCreated } = await svc.createCheckoutIntent({
        companyName: req.body?.companyName,
        ownerName: req.body?.ownerName,
        ownerEmail: req.body?.ownerEmail,
        password: req.body?.password,
        country: req.body?.country,
        preferredLanguage: req.body?.preferredLanguage,
        planId: req.body?.planId,
        billingInterval: req.body?.billingInterval,
        acceptedTerms: req.body?.acceptedTerms,
        acceptedPrivacy: req.body?.acceptedPrivacy,
        authenticatedUid: maybeUser?.uid || null,
        authenticatedEmail: maybeUser?.email || null,
      });
      return res.status(201).json({
        intentId: intent.id,
        planId: intent.planId,
        billingInterval: intent.billingInterval,
        amountUsd: intent.amountUsd,
        currency: intent.currency,
        maxActiveUsers: intent.maxActiveUsers,
        companyName: intent.companyName,
        ownerEmail: intent.ownerEmail,
        existingAccountFound,
        authAccountCreated,
        requiresLoginToLink: Boolean(intent.requiresLoginToLink),
      });
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  // Server-authoritative permanent Free workspace signup (no PayPal, max 5 active users)
  router.post('/billing/register-free', async (req, res) => {
    const ipHash = checkFreeRateLimit(req, res);
    if (!ipHash) return;
    const svc = requireService(res);
    if (!svc) return;
    try {
      const maybeUser = await deps.tryVerifyBearerUser(req);
      const result = await svc.registerFreeCompany({
        companyName: req.body?.companyName,
        ownerName: req.body?.ownerName,
        ownerEmail: req.body?.ownerEmail,
        password: req.body?.password,
        country: req.body?.country,
        preferredLanguage: req.body?.preferredLanguage,
        acceptedTerms: req.body?.acceptedTerms,
        acceptedPrivacy: req.body?.acceptedPrivacy,
        authenticatedUid: maybeUser?.uid || null,
        authenticatedEmail: maybeUser?.email || null,
        ipHash,
        appOrigin: deps.resolveOrigin(req),
      });
      return res.status(201).json(result);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.post('/billing/request-activation', async (req, res) => {
    if (!checkPublicRateLimit(req, res)) return;
    const svc = requireService(res);
    if (!svc) return;
    try {
      const result = await svc.requestAccountActivation({
        email: String(req.body?.email || ''),
        companyId: typeof req.body?.companyId === 'string' ? req.body.companyId : undefined,
        appOrigin: deps.resolveOrigin(req),
      });
      return res.json(result);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.post('/billing/create-subscription', async (req, res) => {
    if (!checkPublicRateLimit(req, res)) return;
    const svc = requireService(res);
    if (!svc) return;
    try {
      const maybeUser = await deps.tryVerifyBearerUser(req);
      const result = await svc.startPayPalCheckout({
        intentId: String(req.body?.intentId || ''),
        appOrigin: deps.resolveOrigin(req),
        authenticatedUid: maybeUser?.uid || null,
        authenticatedEmail: maybeUser?.email || null,
      });
      return res.json(result);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.post('/billing/verify-checkout', async (req, res) => {
    if (!checkPublicRateLimit(req, res)) return;
    const svc = requireService(res);
    if (!svc) return;
    try {
      const result = await svc.verifyCheckoutAndProvision({
        intentId: typeof req.body?.intentId === 'string' ? req.body.intentId : undefined,
        paypalSubscriptionId:
          typeof req.body?.subscriptionId === 'string' ? req.body.subscriptionId : undefined,
        appOrigin: deps.resolveOrigin(req),
        source: 'checkout_return',
      });
      return res.json(result);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  // Official PayPal Webhook receiver (signature verified inside SaasService!)
  router.post('/paypal/webhook', async (req, res) => {
    const svc = requireService(res);
    if (!svc) return;
    try {
      const result = await svc.handlePayPalWebhook({
        headers: req.headers,
        event: req.body || {},
        appOrigin: deps.resolveOrigin(req),
      });
      if (result.inProgress) {
        return res.status(409).json({
          ...result,
          code: 'WEBHOOK_IN_PROGRESS',
          error: 'Webhook event is currently being processed by another worker.',
        });
      }
      return res.status(200).json(result);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  // ── AUTHENTICATED COMPANY BILLING ENDPOINTS ───────────────────────────────
  router.get('/billing/subscription', async (req, res) => {
    const svc = requireService(res);
    if (!svc) return;
    const requested = typeof req.query.companyId === 'string' ? req.query.companyId : undefined;
    const ctx = await requireCompanyAdminOrOwner(req, res, requested);
    if (!ctx) return;
    try {
      const summary = await svc.getCompanyBillingSummary(ctx.companyId);
      return res.json(summary);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.get('/billing/transactions', async (req, res) => {
    const svc = requireService(res);
    if (!svc) return;
    const requested = typeof req.query.companyId === 'string' ? req.query.companyId : undefined;
    const ctx = await requireCompanyAdminOrOwner(req, res, requested);
    if (!ctx) return;
    try {
      const summary = await svc.getCompanyBillingSummary(ctx.companyId);
      return res.json({ companyId: ctx.companyId, transactions: summary.transactions });
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.post('/billing/check-seat', async (req, res) => {
    const svc = requireService(res);
    if (!svc) return;
    const requested = typeof req.body?.companyId === 'string' ? req.body.companyId : undefined;
    const ctx = await requireCompanyAdminOrOwner(req, res, requested);
    if (!ctx) return;
    try {
      const delta = Math.max(0, Math.min(500, Math.floor(Number(req.body?.delta ?? 1))));
      const status = await svc.checkSeatAvailability(ctx.companyId, delta);
      return res.json(status);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  // Server-authoritative atomic employee seat endpoints (single-segment for Vercel api/billing/[action])
  router.post('/billing/user-create', async (req, res) => {
    const svc = requireService(res);
    if (!svc) return;
    const requested = typeof req.body?.companyId === 'string' ? req.body.companyId : undefined;
    const ctx = await requireCompanyAdminOrOwner(req, res, requested);
    if (!ctx) return;
    try {
      const result = await svc.adminCreateCompanyUser({
        companyId: ctx.companyId,
        actorUid: ctx.decoded.uid,
        actorEmail: ctx.decoded.email,
        userData: req.body?.userData || {},
        password: typeof req.body?.password === 'string' ? req.body.password : undefined,
        sendPasswordSetupEmail: Boolean(req.body?.sendPasswordSetupEmail),
        appOrigin: deps.resolveOrigin(req),
      });
      return res.status(201).json(result);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.post('/billing/user-activate', async (req, res) => {
    const svc = requireService(res);
    if (!svc) return;
    const requested = typeof req.body?.companyId === 'string' ? req.body.companyId : undefined;
    const ctx = await requireCompanyAdminOrOwner(req, res, requested);
    if (!ctx) return;
    try {
      const result = await svc.adminSetCompanyUserStatus({
        companyId: ctx.companyId,
        targetUserId: String(req.body?.userId || ''),
        actorUid: ctx.decoded.uid,
        actorEmail: ctx.decoded.email,
        disabled: false,
        activationStatus: 'active',
      });
      return res.json(result);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.post('/billing/user-status', async (req, res) => {
    const svc = requireService(res);
    if (!svc) return;
    const requested = typeof req.body?.companyId === 'string' ? req.body.companyId : undefined;
    const ctx = await requireCompanyAdminOrOwner(req, res, requested);
    if (!ctx) return;
    try {
      const rawStatus = req.body?.activationStatus;
      const activationStatus =
        rawStatus === 'active' || rawStatus === 'pending' || rawStatus === 'suspended'
          ? rawStatus
          : undefined;
      const result = await svc.adminSetCompanyUserStatus({
        companyId: ctx.companyId,
        targetUserId: String(req.body?.userId || ''),
        actorUid: ctx.decoded.uid,
        actorEmail: ctx.decoded.email,
        disabled: typeof req.body?.disabled === 'boolean' ? req.body.disabled : undefined,
        activationStatus,
      });
      return res.json(result);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.post('/billing/change-plan', async (req, res) => {
    const svc = requireService(res);
    if (!svc) return;
    const requested = typeof req.body?.companyId === 'string' ? req.body.companyId : undefined;
    const ctx = await requireCompanyAdminOrOwner(req, res, requested);
    if (!ctx) return;
    try {
      const result = await svc.changeCompanyPlan({
        companyId: ctx.companyId,
        newPlanId: req.body?.planId,
        newBillingInterval: req.body?.billingInterval,
        appOrigin: deps.resolveOrigin(req),
        actorUid: ctx.decoded.uid,
        actorEmail: ctx.decoded.email,
      });
      return res.json(result);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.post('/billing/upgrade-from-free', async (req, res) => {
    const svc = requireService(res);
    if (!svc) return;
    const requested = typeof req.body?.companyId === 'string' ? req.body.companyId : undefined;
    const ctx = await requireCompanyAdminOrOwner(req, res, requested);
    if (!ctx) return;
    try {
      const result = await svc.startUpgradeFromFree({
        companyId: ctx.companyId,
        newPlanId: req.body?.planId,
        newBillingInterval: req.body?.billingInterval,
        appOrigin: deps.resolveOrigin(req),
        actorUid: ctx.decoded.uid,
        actorEmail: ctx.decoded.email,
      });
      return res.json(result);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.post('/billing/cancel', async (req, res) => {
    const svc = requireService(res);
    if (!svc) return;
    const requested = typeof req.body?.companyId === 'string' ? req.body.companyId : undefined;
    const ctx = await requireCompanyAdminOrOwner(req, res, requested);
    if (!ctx) return;
    try {
      const result = await svc.cancelCompanySubscription({
        companyId: ctx.companyId,
        reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
        actorUid: ctx.decoded.uid,
        actorEmail: ctx.decoded.email,
      });
      return res.json(result);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.post('/billing/reconcile', async (req, res) => {
    const svc = requireService(res);
    if (!svc) return;
    const requested = typeof req.body?.companyId === 'string' ? req.body.companyId : undefined;
    const ctx = await requireCompanyAdminOrOwner(req, res, requested);
    if (!ctx) return;
    try {
      const result = await svc.reconcileCompanySubscription({
        companyId: ctx.companyId,
        actorUid: ctx.decoded.uid,
        actorType: 'company_owner',
      });
      return res.json(result);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  // ── PLATFORM OWNER ENDPOINTS (STRICT SERVER-SIDE AUTH!) ──────────────────
  router.get('/platform/status', async (req, res) => {
    const decoded = await deps.tryVerifyBearerUser(req);
    const authorized = isPlatformOwnerToken(decoded, {
      uids: deps.platformOwnerUids,
      email: deps.platformOwnerEmail,
    });
    return res.json({ authorized });
  });

  router.get('/platform/overview', async (req, res) => {
    const decoded = await requirePlatformOwner(req, res);
    if (!decoded) return;
    const svc = requireService(res);
    if (!svc) return;
    try {
      const data = await svc.getPlatformDashboardData();
      return res.json(data);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.post('/platform/retry-provisioning', async (req, res) => {
    const decoded = await requirePlatformOwner(req, res);
    if (!decoded) return;
    const svc = requireService(res);
    if (!svc) return;
    try {
      const result = await svc.verifyCheckoutAndProvision({
        intentId: String(req.body?.intentId || ''),
        appOrigin: deps.resolveOrigin(req),
        source: 'platform_retry',
        actorUid: decoded.uid,
        actorType: 'platform_owner',
      });
      return res.json(result);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.post('/platform/entitlement', async (req, res) => {
    const decoded = await requirePlatformOwner(req, res);
    if (!decoded) return;
    const svc = requireService(res);
    if (!svc) return;
    try {
      const updated = await svc.setManualEntitlement({
        companyId: String(req.body?.companyId || ''),
        status: req.body?.status,
        planId: req.body?.planId,
        maxActiveUsers: Number(req.body?.maxActiveUsers || 20),
        isInternal: Boolean(req.body?.isInternal),
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
        actorUid: decoded.uid,
        actorEmail: decoded.email,
      });
      return res.json({ ok: true, subscription: updated });
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.post('/platform/reconcile', async (req, res) => {
    const decoded = await requirePlatformOwner(req, res);
    if (!decoded) return;
    const svc = requireService(res);
    if (!svc) return;
    try {
      const result = await svc.reconcileCompanySubscription({
        companyId: String(req.body?.companyId || ''),
        actorUid: decoded.uid,
        actorType: 'platform_owner',
      });
      return res.json(result);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.post('/platform/seed-absar-internal', async (req, res) => {
    const decoded = await requirePlatformOwner(req, res);
    if (!decoded) return;
    const svc = requireService(res);
    if (!svc) return;
    try {
      const record = await svc.ensureAbsarInternalEntitlement(decoded.uid, decoded.email);
      return res.json({ ok: true, subscription: record });
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  router.post('/platform/repair-company', async (req, res) => {
    const decoded = await requirePlatformOwner(req, res);
    if (!decoded) return;
    const svc = requireService(res);
    if (!svc) return;
    try {
      const report = await svc.repairCompanyWorkspace({
        companyId: String(req.body?.companyId || ''),
        apply: req.body?.apply === true,
        actorUid: decoded.uid,
        actorEmail: decoded.email,
      });
      return res.json(report);
    } catch (err) {
      return handleSaasError(res, err);
    }
  });

  return router;
}
