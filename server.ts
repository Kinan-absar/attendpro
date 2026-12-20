import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApps, initializeApp, cert } from 'firebase-admin/app';
import { getAuth, DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { GoogleGenAI, Type } from '@google/genai';
import nodemailer from 'nodemailer';
import { setVapidDetails, sendNotification, generateVAPIDKeys } from 'web-push';
import {
  buildCancellationNotifications,
  buildDecisionNotifications,
  buildNewRequestNotifications,
  buildNewUserActivationNotifications,
  buildRequestAbsoluteUrl,
  buildRequestDeepLinkPath,
  buildResubmittedForCorrectionNotifications,
  buildReturnForCorrectionNotifications,
  renderAlertEmailContent,
  type NotificationDispatchPlan,
} from './utils/notificationEngine.js';
import { PayPalRestClient, type PayPalClientLike } from './server/paypalClient.js';
import { SaasService, type AuthAdminLike } from './server/saasService.js';
import { createSaasRouter } from './server/saasRoutes.js';
import { createPayrollRouter } from './server/payrollRoutes.js';
import type {
  ApprovalRole,
  BaseRequestRecord,
  NotificationType,
  RequestApprovalStep,
  RequestCategory,
  User,
} from './types.js';

const projectId = process.env.PROJECT_ID || 'attendance-pro-a9257';
let authInstance: ReturnType<typeof getAuth> | null = null;
let firestoreInstance: Firestore | null = null;
let adminReady = false;
let firestoreReady = false;

function initFirebaseAdmin() {
  const rawKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (rawKey && rawKey.trim()) {
    try {
      let cleaned = rawKey.trim();
      if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
        cleaned = cleaned.slice(1, -1);
      }
      const parsedKey = JSON.parse(cleaned);
      if (parsedKey && typeof parsedKey === 'object' && parsedKey.client_email && parsedKey.private_key) {
        const normalizedKey = {
          ...parsedKey,
          private_key: String(parsedKey.private_key).replace(/\\n/g, '\n'),
        };
        const resolvedProjectId =
          typeof parsedKey.project_id === 'string' && parsedKey.project_id.trim()
            ? parsedKey.project_id.trim()
            : projectId;
        if (!getApps().length) {
          initializeApp({
            credential: cert(normalizedKey),
            projectId: resolvedProjectId,
          });
        }
        authInstance = getAuth();
        firestoreInstance = getFirestore();
        adminReady = true;
        firestoreReady = true;
        return;
      }
    } catch (err: any) {
      console.error('[Firebase Admin] Failed to parse FIREBASE_SERVICE_ACCOUNT_KEY:', err?.message || err);
    }
  }

  // Fallback: verifyIdToken() requires no IAM; Firestore Admin works automatically
  // with FIRESTORE_EMULATOR_HOST or GCP Application Default Credentials.
  try {
    if (!getApps().length) {
      initializeApp({ projectId });
    }
    authInstance = getAuth();
    if (
      process.env.FIRESTORE_EMULATOR_HOST?.trim() ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim() ||
      process.env.K_SERVICE?.trim()
    ) {
      firestoreInstance = getFirestore();
      firestoreReady = true;
    }
  } catch (err: any) {
    console.error('[Firebase Auth Verifier] Initialization failed:', err?.message || err);
    authInstance = null;
    firestoreInstance = null;
    firestoreReady = false;
  }
}

initFirebaseAdmin();

export function isFirebaseAdminReady(): boolean {
  return adminReady && authInstance !== null;
}

export function isAdminFirestoreReady(): boolean {
  return firestoreReady && firestoreInstance !== null;
}

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getEmailProvider(): 'smtp' | 'resend' | 'none' {
  const hasSmtp = Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );
  if (hasSmtp) return 'smtp';
  if (process.env.RESEND_API_KEY?.trim()) return 'resend';
  return 'none';
}

let ephemeralVapidKeys: { publicKey: string; privateKey: string } | null = null;

function getPushConfig(): {
  configured: boolean;
  persistent: boolean;
  publicKey: string;
  privateKey: string;
} {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim() || '';
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() || '';
  if (publicKey && privateKey) {
    return { configured: true, persistent: true, publicKey, privateKey };
  }
  if (!ephemeralVapidKeys) {
    ephemeralVapidKeys = generateVAPIDKeys();
  }
  return {
    configured: true,
    persistent: false,
    publicKey: ephemeralVapidKeys.publicKey,
    privateKey: ephemeralVapidKeys.privateKey,
  };
}

const DEFAULT_PRODUCTION_APP_URL = 'https://teamflow-absar.vercel.app';
const DISPATCH_RATE_WINDOW_MS = 60_000;
const DISPATCH_RATE_MAX_PER_WINDOW = 20;
const DISPATCH_IDEMPOTENCY_WINDOW_MS = 30_000;
const MAX_TRACKED_KEYS = 5_000;

function normalizeHttpOrigin(raw: string | undefined | null, requireHttps: boolean): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return null;
    if (parsed.pathname !== '/' && parsed.pathname !== '') return null;
    if (parsed.search || parsed.hash) return null;
    if (requireHttps && parsed.protocol !== 'https:') return null;
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function resolveTrustedOrigin(
  req: express.Request,
  overrides?: { appUrl?: string; allowedOrigins?: string[]; isProduction?: boolean }
): string {
  const isProd =
    overrides?.isProduction ??
    (process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL));

  const configuredPrimary =
    normalizeHttpOrigin(overrides?.appUrl ?? process.env.APP_URL, isProd) ||
    (isProd ? DEFAULT_PRODUCTION_APP_URL : 'http://localhost:3000');

  const extraAllowedRaw = overrides?.allowedOrigins
    ? overrides.allowedOrigins
    : String(process.env.ALLOWED_APP_ORIGINS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  const allowlist = new Set<string>([configuredPrimary]);
  for (const item of extraAllowedRaw) {
    const normalized = normalizeHttpOrigin(item, isProd);
    if (normalized) allowlist.add(normalized);
  }

  // Strictly match against the configured allowlist; NEVER trust arbitrary Origin or forwarded-host headers.
  const reqOrigin = normalizeHttpOrigin(
    typeof req.headers.origin === 'string' ? req.headers.origin : undefined,
    isProd
  );
  if (reqOrigin && allowlist.has(reqOrigin)) {
    return reqOrigin;
  }

  if (!isProd) {
    const rawHost = String(req.headers.host || '')
      .split(',')[0]
      .trim();
    if (/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawHost)) {
      return `http://${rawHost}`;
    }
  }

  return configuredPrimary;
}

function pruneExpiredMapEntries(map: Map<string, number>, now: number, windowMs: number) {
  if (map.size < MAX_TRACKED_KEYS) return;
  for (const [k, ts] of map) {
    if (now - ts >= windowMs) {
      map.delete(k);
    }
  }
  if (map.size >= MAX_TRACKED_KEYS) {
    map.clear();
  }
}

async function verifyBearerUser(
  req: express.Request,
  res: express.Response,
  tokenVerifier?: (token: string) => Promise<DecodedIdToken>
): Promise<DecodedIdToken | null> {
  const customHeader = req.headers['x-firebase-auth'];
  const customToken = Array.isArray(customHeader) ? customHeader[0]?.trim() : typeof customHeader === 'string' ? customHeader.trim() : '';

  const authHeader = req.headers.authorization;
  const bearerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';

  const token = customToken || bearerToken;
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Missing auth token.' });
    return null;
  }
  const verifyFn = tokenVerifier || (authInstance ? (t: string) => authInstance!.verifyIdToken(t) : null);
  if (!verifyFn) {
    res.status(401).json({ error: 'Unauthorized: Token verifier unavailable.' });
    return null;
  }
  try {
    return await verifyFn(token);
  } catch (err: any) {
    console.warn('[Firebase Auth] verifyIdToken failed:', err?.code || err?.message || 'unknown');
    res.status(401).json({ error: `Unauthorized: Invalid Firebase token (${err?.code || 'invalid'}).` });
    return null;
  }
}

function normalizeCompanyId(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function isUserActive(u: Partial<User> | null | undefined): boolean {
  if (!u) return false;
  if (u.disabled === true) return false;
  if (u.activationStatus === 'pending' || u.activationStatus === 'suspended') return false;
  return true;
}

function mapAdminUserDoc(id: string, data: Record<string, any>): User {
  return {
    id,
    email: typeof data.email === 'string' ? data.email.trim() : '',
    name: typeof data.name === 'string' ? data.name.trim() : '',
    employeeId: typeof data.employeeId === 'string' ? data.employeeId.trim() : '',
    department: typeof data.department === 'string' ? data.department.trim() : '',
    role: data.role === 'admin' ? 'admin' : 'employee',
    workflowRoles: Array.isArray(data.workflowRoles) ? data.workflowRoles : [],
    disabled: data.disabled === true,
    activationStatus:
      data.activationStatus === 'pending' || data.activationStatus === 'suspended' || data.activationStatus === 'active'
        ? data.activationStatus
        : undefined,
    companyId: normalizeCompanyId(data.companyId),
    company: typeof data.company === 'string' ? data.company : undefined,
  } as User;
}

function mapAdminRequestDoc(
  id: string,
  category: RequestCategory,
  data: Record<string, any>
): BaseRequestRecord & {
  resubmissionNote?: string;
  resubmittedAt?: string;
  returnedByUid?: string;
  rejectionReason?: string;
  returnReason?: string;
} {
  const steps: RequestApprovalStep[] = Array.isArray(data.steps) ? data.steps : [];
  return {
    id,
    requestCode: typeof data.requestCode === 'string' ? data.requestCode.trim() : id,
    companyId: normalizeCompanyId(data.companyId),
    category,
    requesterId: typeof data.requesterId === 'string' ? data.requesterId.trim() : '',
    requesterName: typeof data.requesterName === 'string' ? data.requesterName.trim() : '',
    requesterEmployeeId: typeof data.requesterEmployeeId === 'string' ? data.requesterEmployeeId.trim() : '',
    requesterDepartment: typeof data.requesterDepartment === 'string' ? data.requesterDepartment.trim() : '',
    workflowId: typeof data.workflowId === 'string' ? data.workflowId.trim() : '',
    workflowName: typeof data.workflowName === 'string' ? data.workflowName.trim() : '',
    title: typeof data.title === 'string' ? data.title.trim() : '',
    description: typeof data.description === 'string' ? data.description : '',
    priority:
      data.priority === 'low' || data.priority === 'high' || data.priority === 'urgent'
        ? data.priority
        : 'normal',
    status: data.status,
    currentStepIndex: typeof data.currentStepIndex === 'number' ? data.currentStepIndex : -1,
    currentStepTitle: typeof data.currentStepTitle === 'string' ? data.currentStepTitle : '',
    currentStepRole: typeof data.currentStepRole === 'string' ? (data.currentStepRole as ApprovalRole) : null,
    currentStepSpecificUserId:
      typeof data.currentStepSpecificUserId === 'string' ? data.currentStepSpecificUserId : null,
    currentStepAllowAdminOverride: Boolean(data.currentStepAllowAdminOverride),
    steps,
    viewerUids: Array.isArray(data.viewerUids) ? data.viewerUids : [],
    rejectionReason: typeof data.rejectionReason === 'string' ? data.rejectionReason : undefined,
    returnReason: typeof data.returnReason === 'string' ? data.returnReason : undefined,
    returnedByUid: typeof data.returnedByUid === 'string' ? data.returnedByUid : undefined,
    resubmissionNote: typeof data.resubmissionNote === 'string' ? data.resubmissionNote : undefined,
    resubmittedAt: typeof data.resubmittedAt === 'string' ? data.resubmittedAt : undefined,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

async function fetchAuthorizedPushSubscriptions(
  db: Firestore,
  companyId: string,
  recipientUids: string[]
): Promise<Array<{ id: string; endpoint: string; p256dh: string; auth: string; ref: FirebaseFirestore.DocumentReference }>> {
  const uniqueUids = Array.from(new Set(recipientUids.filter((uid) => SAFE_ID_REGEX.test(uid))));
  if (uniqueUids.length === 0) return [];

  const results: Array<{ id: string; endpoint: string; p256dh: string; auth: string; ref: FirebaseFirestore.DocumentReference }> = [];
  const seenEndpoints = new Set<string>();

  for (let i = 0; i < uniqueUids.length; i += 30) {
    const chunk = uniqueUids.slice(i, i + 30);
    const snap = await db
      .collection('push_subscriptions')
      .where('userId', 'in', chunk)
      .get();

    for (const docSnap of snap.docs) {
      const s = docSnap.data() || {};
      if (normalizeCompanyId(s.companyId) !== companyId) continue;
      if (s.enabled === false) continue;
      if (
        typeof s.endpoint !== 'string' ||
        !s.endpoint.startsWith('https://') ||
        s.endpoint.length > 1000 ||
        typeof s.p256dh !== 'string' ||
        s.p256dh.length === 0 ||
        s.p256dh.length > 300 ||
        typeof s.auth !== 'string' ||
        s.auth.length === 0 ||
        s.auth.length > 200
      ) {
        continue;
      }
      if (seenEndpoints.has(s.endpoint)) continue;
      seenEndpoints.add(s.endpoint);
      results.push({
        id: docSnap.id,
        endpoint: s.endpoint,
        p256dh: s.p256dh,
        auth: s.auth,
        ref: docSnap.ref,
      });
      if (results.length >= 50) return results;
    }
  }
  return results;
}

async function deliverEmails(params: {
  recipients: Array<{ email: string; name?: string }>;
  subject: string;
  html: string;
  text: string;
}): Promise<{ provider: 'smtp' | 'resend' | 'none'; sent: number; failed: number; error?: string }> {
  const provider = getEmailProvider();
  if (provider === 'none' || params.recipients.length === 0) {
    return { provider, sent: 0, failed: 0 };
  }

  const fromAddress =
    process.env.SMTP_FROM?.trim() ||
    process.env.SMTP_USER?.trim() ||
    'TeamFlow <notifications@teamflow.app>';

  if (provider === 'smtp') {
    const port = Number(process.env.SMTP_PORT) || 587;
    const secure = process.env.SMTP_SECURE === 'true' || port === 465;
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST!.trim(),
      port,
      secure,
      auth: {
        user: process.env.SMTP_USER!.trim(),
        pass: process.env.SMTP_PASS!.trim(),
      },
    });

    let sent = 0;
    let failed = 0;
    let lastErr: string | undefined;

    for (const recipient of params.recipients) {
      try {
        await transporter.sendMail({
          from: fromAddress,
          to: recipient.name ? `"${recipient.name.replace(/"/g, '')}" <${recipient.email}>` : recipient.email,
          subject: params.subject,
          text: params.text,
          html: params.html,
        });
        sent++;
      } catch (err: any) {
        failed++;
        lastErr = err?.message || 'SMTP send failed';
      }
    }
    return { provider, sent, failed, ...(lastErr ? { error: lastErr } : {}) };
  }

  // Resend HTTPS API
  const apiKey = process.env.RESEND_API_KEY!.trim();
  let sent = 0;
  let failed = 0;
  let lastErr: string | undefined;

  for (const recipient of params.recipients) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromAddress,
          to: [recipient.email],
          subject: params.subject,
          html: params.html,
          text: params.text,
        }),
      });
      if (!resp.ok) {
        const bodyText = await resp.text();
        throw new Error(`Resend HTTP ${resp.status}: ${bodyText.slice(0, 200)}`);
      }
      sent++;
    } catch (err: any) {
      failed++;
      lastErr = err?.message || 'Resend send failed';
    }
  }

  return { provider, sent, failed, ...(lastErr ? { error: lastErr } : {}) };
}

export interface CreateAppOptions {
  includeFrontend?: boolean;
  firestoreDb?: Firestore | null;
  tokenVerifier?: (token: string) => Promise<DecodedIdToken>;
  emailSender?: typeof deliverEmails;
  pushSender?: (
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options?: Record<string, any>
  ) => Promise<any>;
  trustedAppUrl?: string;
  allowedOrigins?: string[];
  isProduction?: boolean;
  dispatchRateMaxPerWindow?: number;
  dispatchRateWindowMs?: number;
  dispatchIdempotencyWindowMs?: number;
  paypalClient?: PayPalClientLike;
  authAdmin?: AuthAdminLike | null;
  platformOwnerUids?: Set<string>;
  platformOwnerEmail?: string;
}

export async function createApp(options?: CreateAppOptions): Promise<express.Express> {
  const activeDb = options?.firestoreDb !== undefined ? options.firestoreDb : firestoreInstance;
  const tokenVerifier = options?.tokenVerifier;
  const sendEmails = options?.emailSender || deliverEmails;
  const sendPush =
    options?.pushSender ||
    ((sub, payload, pushOptions) => sendNotification(sub, payload, pushOptions));
  const originOverrides =
    options?.trustedAppUrl !== undefined ||
    options?.allowedOrigins !== undefined ||
    options?.isProduction !== undefined
      ? {
          appUrl: options?.trustedAppUrl,
          allowedOrigins: options?.allowedOrigins,
          isProduction: options?.isProduction,
        }
      : undefined;
  const rateMax = options?.dispatchRateMaxPerWindow ?? DISPATCH_RATE_MAX_PER_WINDOW;
  const rateWindowMs = options?.dispatchRateWindowMs ?? DISPATCH_RATE_WINDOW_MS;
  const idempotencyWindowMs = options?.dispatchIdempotencyWindowMs ?? DISPATCH_IDEMPOTENCY_WINDOW_MS;
  const dispatchHitsByUid = new Map<string, number[]>();
  const recentDispatchEvents = new Map<string, number>();

  const app = express();
  app.use((req, _res, next) => {
    if (req.body && typeof req.body === 'object') {
      (req as any)._body = true;
    }
    next();
  });
  app.use(express.json({ limit: '512kb' }));

  // AI Attendance Analysis Endpoint (Server-Side Gemini Key)
  app.post('/api/ai/analyze-attendance', async (req, res) => {
    const decoded = await verifyBearerUser(req, res, tokenVerifier);
    if (!decoded) return;

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return res.status(503).json({ error: 'AI analysis is not configured (GEMINI_API_KEY missing on server).' });
    }

    const history = Array.isArray(req.body?.history) ? req.body.history : [];
    const historySummary = history
      .slice(0, 15)
      .filter((r: any) => r && r.checkOut && r.checkIn)
      .map((r: any) => ({
        date: new Date(r.checkIn).toLocaleDateString(),
        duration: r.duration,
      }));

    if (historySummary.length === 0) {
      return res.json(null);
    }

    try {
      const ai = new GoogleGenAI({ apiKey });
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: `Analyze these recent employee attendance duration records and provide a professional, encouraging work habit summary.
Data (Durations in minutes): ${JSON.stringify(historySummary)}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              suggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
              trend: { type: Type.STRING, description: 'positive, neutral, or negative' },
            },
            required: ['summary', 'suggestions', 'trend'],
          },
        },
      });

      const text = response.text;
      if (!text) return res.json(null);
      return res.json(JSON.parse(text));
    } catch (err: any) {
      return res.status(502).json({ error: err?.message || 'AI analysis failed.' });
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, ts: Date.now() });
  });

  // Notification Capabilities (Email primary status + Optional Web Push status)
  app.get('/api/notifications/capabilities', async (req, res) => {
    try {
      const decoded = await verifyBearerUser(req, res, tokenVerifier);
      if (!decoded) return;

      const emailProvider = getEmailProvider();
      const pushCfg = getPushConfig();
      return res.json({
        emailConfigured: emailProvider !== 'none',
        emailProvider,
        pushConfigured: pushCfg.configured,
        pushPersistent: pushCfg.persistent,
        vapidPublicKey: pushCfg.publicKey,
      });
    } catch (err: any) {
      console.error('[Capabilities] Unexpected error:', err?.message || err);
      return res.status(500).json({ error: err?.message || 'Capabilities check failed.' });
    }
  });

  // Dispatch Primary Email Alert + Optional Web Push for Request Workflow Events.
  // Strictly server-authorized: ignores client-supplied recipients, pushSubscriptions,
  // companyId, title, message, or actor details; derives everything from Admin Firestore.
  app.post('/api/notifications/dispatch', async (req, res) => {
    const decoded = await verifyBearerUser(req, res, tokenVerifier);
    if (!decoded) return;

    const { type, requestId, requestCategory } = req.body || {};

    const validTypes: NotificationType[] = [
      'approval_needed',
      'step_approved',
      'request_returned',
      'request_approved',
      'request_rejected',
      'request_cancelled',
      'account_activation_needed',
    ];
    if (!validTypes.includes(type)) {
      return res.status(400).json({ error: 'Invalid notification type.' });
    }
    if (requestCategory !== 'employee' && requestCategory !== 'material') {
      return res.status(400).json({ error: 'Invalid request category.' });
    }
    if (typeof requestId !== 'string' || !SAFE_ID_REGEX.test(requestId)) {
      return res.status(400).json({ error: 'Invalid requestId.' });
    }

    if (!activeDb) {
      return res.status(503).json({
        error: 'Notification dispatch unavailable: Firebase Admin Firestore is not configured on the server.',
      });
    }

    // Per-user sliding-window rate limit against repeated-event abuse
    const nowMs = Date.now();
    const uidHistory = (dispatchHitsByUid.get(decoded.uid) || []).filter(
      (ts) => nowMs - ts < rateWindowMs
    );
    if (uidHistory.length >= rateMax) {
      res.setHeader('Retry-After', String(Math.ceil(rateWindowMs / 1000)));
      return res.status(429).json({
        error: 'Too many notification dispatch requests. Please wait before trying again.',
      });
    }
    uidHistory.push(nowMs);
    if (dispatchHitsByUid.size >= MAX_TRACKED_KEYS) {
      dispatchHitsByUid.clear();
    }
    dispatchHitsByUid.set(decoded.uid, uidHistory);

    let plan: NotificationDispatchPlan | null = null;
    let callerCompanyId = '';
    let actorDisplayName = '';

    try {
      // 1. Load trusted caller profile from Admin Firestore
      const callerSnap = await activeDb.collection('users').doc(decoded.uid).get();
      if (!callerSnap.exists) {
        return res.status(403).json({ error: 'Forbidden: Caller profile not found.' });
      }
      const callerUser = mapAdminUserDoc(callerSnap.id, callerSnap.data() || {});
      callerCompanyId = callerUser.companyId || '';
      if (!callerCompanyId) {
        return res.status(403).json({ error: 'Forbidden: Caller account lacks company membership.' });
      }
      actorDisplayName = callerUser.name || callerUser.email || 'User';

      // 2. Authorize event type, request state, and compute authorized recipients from Firestore
      if (type === 'account_activation_needed') {
        if (requestId !== decoded.uid) {
          return res.status(403).json({ error: 'Forbidden: Activation alerts can only be triggered for your own account.' });
        }
        if (callerUser.activationStatus !== 'pending') {
          return res.status(403).json({ error: 'Forbidden: Caller account is not pending activation.' });
        }
        const adminsSnap = await activeDb
          .collection('users')
          .where('companyId', '==', callerCompanyId)
          .get();
        const admins = adminsSnap.docs
          .map((d) => mapAdminUserDoc(d.id, d.data() || {}))
          .filter((u) => u.role === 'admin');
        plan = buildNewUserActivationNotifications(callerUser, admins)[0] || null;
      } else {
        if (!isUserActive(callerUser)) {
          return res.status(403).json({ error: 'Forbidden: Active company membership required.' });
        }

        const collName = requestCategory === 'employee' ? 'employee_requests' : 'material_requests';
        const reqSnap = await activeDb.collection(collName).doc(requestId).get();
        if (!reqSnap.exists) {
          return res.status(404).json({ error: 'Referenced request not found.' });
        }
        const reqData = reqSnap.data() || {};
        const reqRecord = mapAdminRequestDoc(reqSnap.id, requestCategory as RequestCategory, reqData);

        if (!reqRecord.companyId || reqRecord.companyId !== callerCompanyId) {
          return res.status(403).json({ error: 'Forbidden: Request belongs to another company.' });
        }

        const loadCompanyStaff = async (): Promise<User[]> => {
          const staffSnap = await activeDb
            .collection('users')
            .where('companyId', '==', callerCompanyId)
            .get();
          return staffSnap.docs.map((d) => mapAdminUserDoc(d.id, d.data() || {}));
        };

        const steps = reqRecord.steps;
        const idx = reqRecord.currentStepIndex;

        if (type === 'approval_needed') {
          if (reqRecord.status !== 'pending' || idx < 0 || idx >= steps.length) {
            return res.status(403).json({ error: 'Forbidden: Request is not awaiting approval.' });
          }
          const prevStep = idx > 0 ? steps[idx - 1] : null;
          const isRequester = reqRecord.requesterId === decoded.uid;
          const isPrevApprover = Boolean(
            prevStep && prevStep.status === 'approved' && prevStep.actorUid === decoded.uid
          );
          const isAdmin = callerUser.role === 'admin';
          if (!isRequester && !isPrevApprover && !isAdmin) {
            return res.status(403).json({ error: 'Forbidden: Not authorized to trigger approval alert for this request.' });
          }
          const staff = await loadCompanyStaff();
          if (reqRecord.resubmittedAt && isRequester) {
            plan = buildResubmittedForCorrectionNotifications(reqRecord, callerUser, staff)[0] || null;
          } else if (idx === 0 && isRequester) {
            plan = buildNewRequestNotifications(reqRecord, staff)[0] || null;
          } else if (isPrevApprover) {
            const plans = buildDecisionNotifications(
              { ...reqRecord, currentStepIndex: idx - 1 },
              {
                status: 'pending',
                currentStepIndex: idx,
                currentStepTitle: reqRecord.currentStepTitle || steps[idx].title,
                steps,
              },
              callerUser,
              staff
            );
            plan = plans.find((p) => p.type === 'approval_needed') || null;
          } else {
            plan = buildNewRequestNotifications(reqRecord, staff)[0] || null;
          }
        } else if (type === 'step_approved') {
          const prevStep = idx > 0 && idx < steps.length ? steps[idx - 1] : null;
          if (
            reqRecord.status !== 'pending' ||
            !prevStep ||
            prevStep.status !== 'approved' ||
            prevStep.actorUid !== decoded.uid
          ) {
            return res.status(403).json({ error: 'Forbidden: Caller did not approve the completed step.' });
          }
          const staff = await loadCompanyStaff();
          const plans = buildDecisionNotifications(
            { ...reqRecord, currentStepIndex: idx - 1 },
            {
              status: 'pending',
              currentStepIndex: idx,
              currentStepTitle: reqRecord.currentStepTitle || steps[idx].title,
              steps,
            },
            callerUser,
            staff
          );
          plan = plans.find((p) => p.type === 'step_approved') || null;
        } else if (type === 'request_approved') {
          const lastStep = steps.length > 0 ? steps[steps.length - 1] : null;
          if (
            reqRecord.status !== 'approved' ||
            !lastStep ||
            lastStep.status !== 'approved' ||
            lastStep.actorUid !== decoded.uid
          ) {
            return res.status(403).json({ error: 'Forbidden: Caller did not issue final approval for this request.' });
          }
          const staff = await loadCompanyStaff();
          const plans = buildDecisionNotifications(
            { ...reqRecord, currentStepIndex: steps.length - 1 },
            {
              status: 'approved',
              currentStepIndex: -1,
              currentStepTitle: 'Completed',
              steps,
            },
            callerUser,
            staff
          );
          plan = plans.find((p) => p.type === 'request_approved') || null;
        } else if (type === 'request_rejected') {
          const rejectedStepIdx = steps.findIndex((s) => s.status === 'rejected');
          const rejectedStep = rejectedStepIdx >= 0 ? steps[rejectedStepIdx] : null;
          if (
            reqRecord.status !== 'rejected' ||
            !rejectedStep ||
            rejectedStep.actorUid !== decoded.uid
          ) {
            return res.status(403).json({ error: 'Forbidden: Caller did not reject this request.' });
          }
          const staff = await loadCompanyStaff();
          const plans = buildDecisionNotifications(
            { ...reqRecord, currentStepIndex: rejectedStepIdx },
            {
              status: 'rejected',
              currentStepIndex: -1,
              currentStepTitle: 'Rejected',
              steps,
              rejectionReason: reqRecord.rejectionReason,
            },
            callerUser,
            staff
          );
          plan = plans.find((p) => p.type === 'request_rejected') || null;
        } else if (type === 'request_returned') {
          if (reqRecord.status !== 'returned' || reqRecord.returnedByUid !== decoded.uid) {
            return res.status(403).json({ error: 'Forbidden: Caller did not return this request for correction.' });
          }
          const staff = await loadCompanyStaff();
          plan =
            buildReturnForCorrectionNotifications(
              reqRecord,
              {
                currentStepTitle: reqRecord.currentStepTitle || steps[idx]?.title || '',
                returnReason: reqRecord.returnReason || '',
              },
              callerUser,
              staff
            )[0] || null;
        } else if (type === 'request_cancelled') {
          const isRequester = reqRecord.requesterId === decoded.uid;
          const isAdmin = callerUser.role === 'admin';
          if (reqRecord.status !== 'cancelled' || (!isRequester && !isAdmin)) {
            return res.status(403).json({ error: 'Forbidden: Caller is not authorized to dispatch cancellation alert.' });
          }
          const staff = await loadCompanyStaff();
          const cancelStepIdx =
            idx >= 0 && idx < steps.length
              ? idx
              : steps.findIndex((s) => s.status === 'pending' || s.status === 'skipped');
          plan =
            buildCancellationNotifications(
              { ...reqRecord, currentStepIndex: cancelStepIdx },
              callerUser,
              staff
            )[0] || null;
        }
      }
    } catch (err: any) {
      console.error('[Dispatch Auth] Firestore validation failed:', err?.message || err);
      return res.status(503).json({ error: 'Failed to validate notification authorization.' });
    }

    const origin = resolveTrustedOrigin(req, originOverrides);
    const requestUrl =
      type === 'account_activation_needed'
        ? `${origin}/#/admin/users?activate=${encodeURIComponent(requestId)}`
        : buildRequestAbsoluteUrl(origin, requestCategory as RequestCategory, requestId);

    // Event-level idempotency check prevents duplicate emails/pushes from repeated retries
    const dedupKey = `${decoded.uid}:${callerCompanyId}:${type}:${requestCategory}:${requestId}`;
    const lastSentAt = recentDispatchEvents.get(dedupKey);
    const pushCfg = getPushConfig();
    if (lastSentAt !== undefined && nowMs - lastSentAt < idempotencyWindowMs) {
      return res.json({
        ok: true,
        deduplicated: true,
        requestUrl,
        emailConfigured: getEmailProvider() !== 'none',
        emailProvider: getEmailProvider(),
        emailSent: 0,
        emailFailed: 0,
        pushConfigured: pushCfg.configured,
        pushPersistent: pushCfg.persistent,
        pushSent: 0,
        pushFailed: 0,
      });
    }
    pruneExpiredMapEntries(recentDispatchEvents, nowMs, idempotencyWindowMs);
    recentDispatchEvents.set(dedupKey, nowMs);

    if (!plan || plan.recipients.length === 0) {
      return res.json({
        ok: true,
        requestUrl,
        emailConfigured: getEmailProvider() !== 'none',
        emailProvider: getEmailProvider(),
        emailSent: 0,
        emailFailed: 0,
        pushConfigured: pushCfg.configured,
        pushPersistent: pushCfg.persistent,
        pushSent: 0,
        pushFailed: 0,
      });
    }

    const safeRecipients = plan.recipients
      .slice(0, 25)
      .map((r) => ({ email: r.email.trim(), name: (r.name || '').trim().slice(0, 120) }))
      .filter((r) => EMAIL_REGEX.test(r.email));

    const emailContent = renderAlertEmailContent({
      type: plan.type,
      title: plan.title.trim().slice(0, 200),
      message: plan.message.trim().slice(0, 500),
      requestCode: plan.requestCode.trim().slice(0, 32),
      requestCategory: plan.requestCategory,
      requestTitle: plan.requestTitle.trim().slice(0, 160),
      stepTitle: plan.stepTitle ? plan.stepTitle.trim().slice(0, 120) : undefined,
      actorName: actorDisplayName.slice(0, 120),
      requestUrl,
    });

    const emailResult = await sendEmails({
      recipients: safeRecipients,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
    });

    // Fetch recipient Web Push subscriptions strictly server-side via Admin Firestore
    let pushSent = 0;
    let pushFailed = 0;
    if (pushCfg.configured) {
      let authorizedSubs: Awaited<ReturnType<typeof fetchAuthorizedPushSubscriptions>> = [];
      try {
        authorizedSubs = await fetchAuthorizedPushSubscriptions(
          activeDb,
          callerCompanyId,
          plan.recipients.map((r) => r.uid)
        );
      } catch (err: any) {
        console.warn('[Web Push] Failed retrieving authorized subscriptions:', err?.message || err);
        authorizedSubs = [];
      }

      if (authorizedSubs.length > 0) {
        const vapidSubject = process.env.VAPID_SUBJECT?.trim() || 'mailto:notifications@teamflow.app';
        setVapidDetails(vapidSubject, pushCfg.publicKey, pushCfg.privateKey);

        const pushRelativeUrl =
          type === 'account_activation_needed'
            ? `/#/admin/users?activate=${encodeURIComponent(requestId)}`
            : `/#${buildRequestDeepLinkPath(requestCategory as RequestCategory, requestId)}`;

        const pushPayload = JSON.stringify({
          title: plan.title.trim().slice(0, 160),
          body: plan.message.trim().slice(0, 240),
          tag: `req-${requestId}`,
          url: pushRelativeUrl,
        });

        const pushResults = await Promise.allSettled(
          authorizedSubs.map((s) =>
            sendPush(
              {
                endpoint: s.endpoint,
                keys: { p256dh: s.p256dh, auth: s.auth },
              },
              pushPayload,
              { TTL: 86400, urgency: 'high' }
            )
          )
        );

        const cleanupTasks: Array<Promise<any>> = [];
        pushResults.forEach((r, idx) => {
          if (r.status === 'fulfilled') {
            pushSent++;
          } else {
            pushFailed++;
            const err: any = r.reason;
            const statusCode = Number(err?.statusCode || 0);
            if (statusCode === 404 || statusCode === 410) {
              cleanupTasks.push(authorizedSubs[idx].ref.delete().catch(() => {}));
            }
            console.warn('[Web Push] Delivery error:', statusCode || err?.message || err);
          }
        });
        if (cleanupTasks.length > 0) {
          await Promise.allSettled(cleanupTasks);
        }
      }
    }

    // Never leak recipient emails, UIDs, or push subscription endpoints to the caller
    return res.json({
      ok: true,
      requestUrl,
      emailConfigured: emailResult.provider !== 'none',
      emailProvider: emailResult.provider,
      emailSent: emailResult.sent,
      emailFailed: emailResult.failed,
      pushConfigured: pushCfg.configured,
      pushPersistent: pushCfg.persistent,
      pushSent,
      pushFailed,
      ...(emailResult.error ? { emailError: emailResult.error } : {}),
    });
  });

  // Self-test email endpoint (only sends to caller's verified Firebase email)
  app.post('/api/notifications/test-email', async (req, res) => {
    const decoded = await verifyBearerUser(req, res, tokenVerifier);
    if (!decoded) return;

    const targetEmail = decoded.email?.trim() || '';
    if (!EMAIL_REGEX.test(targetEmail)) {
      return res.status(400).json({ error: 'Signed-in account does not have a valid email address.' });
    }

    const emailProvider = getEmailProvider();
    if (emailProvider === 'none') {
      return res.status(400).json({
        error: 'Email delivery is not configured on the server yet. Set SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY.',
      });
    }

    const origin = resolveTrustedOrigin(req, originOverrides);
    const requestUrl = `${origin}/#/requests`;
    const emailContent = renderAlertEmailContent({
      type: 'approval_needed',
      title: 'Test Request Alert Email',
      message: 'This test confirms your primary email alert pipeline is active and linking directly to Requests & Approvals.',
      requestCode: 'TEST-001',
      requestCategory: 'employee',
      requestTitle: 'Email Notification Verification',
      stepTitle: 'Verification Check',
      actorName: decoded.email || 'System',
      requestUrl,
    });

    const result = await deliverEmails({
      recipients: [{ email: targetEmail }],
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
    });

    if (result.sent === 0) {
      return res.status(502).json({ error: result.error || 'Failed to send test email.' });
    }

    return res.json({
      ok: true,
      emailProvider: result.provider,
      sentTo: targetEmail,
    });
  });

  // Self-test Web Push endpoint (verifies background/closed delivery to caller's subscription)
  app.post('/api/notifications/test-push', async (req, res) => {
    const decoded = await verifyBearerUser(req, res, tokenVerifier);
    if (!decoded) return;

    const sub = req.body?.subscription;
    const rawDelay = Number(req.body?.delaySeconds ?? 0);
    const delaySeconds = Number.isFinite(rawDelay) ? Math.max(0, Math.min(8, Math.round(rawDelay))) : 0;

    if (
      !sub ||
      typeof sub.endpoint !== 'string' ||
      !sub.endpoint.startsWith('https://') ||
      sub.endpoint.length > 1000 ||
      typeof sub.p256dh !== 'string' ||
      !sub.p256dh ||
      sub.p256dh.length > 300 ||
      typeof sub.auth !== 'string' ||
      !sub.auth ||
      sub.auth.length > 200
    ) {
      return res.status(400).json({ error: 'Valid HTTPS push subscription keys are required.' });
    }

    if (delaySeconds > 0) {
      await new Promise((resolve) => setTimeout(resolve, delaySeconds * 1000));
    }

    const pushCfg = getPushConfig();
    const vapidSubject = process.env.VAPID_SUBJECT?.trim() || 'mailto:notifications@teamflow.app';
    setVapidDetails(vapidSubject, pushCfg.publicKey, pushCfg.privateKey);

    const payload = JSON.stringify({
      title: 'TeamFlow Background Push Active',
      body: 'Background & closed-app push notifications are working on this device.',
      tag: `test-push-${Date.now()}`,
      url: '/#/requests',
    });

    try {
      await sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        payload,
        { TTL: 86400, urgency: 'high' }
      );
      return res.json({ ok: true, pushPersistent: pushCfg.persistent });
    } catch (err: any) {
      const statusCode = Number(err?.statusCode || 0);
      return res.status(502).json({
        error: err?.message || 'Push service rejected the notification.',
        statusCode: statusCode || undefined,
        stale: statusCode === 404 || statusCode === 410,
      });
    }
  });

  // Commercial SaaS, PayPal Subscriptions, Webhooks & Platform Owner routes
  const activeAuthAdmin: AuthAdminLike | null =
    options?.authAdmin !== undefined
      ? options.authAdmin
      : adminReady && authInstance
        ? {
            getUserByEmail: (email: string) => authInstance!.getUserByEmail(email),
            createUser: (props) => authInstance!.createUser(props),
            deleteUser: (uid: string) => authInstance!.deleteUser(uid),
            generatePasswordResetLink: (email: string, actionCodeSettings?: { url: string }) =>
              authInstance!.generatePasswordResetLink(email, actionCodeSettings),
          }
        : null;
  const activePayPalClient = options?.paypalClient || new PayPalRestClient();
  const saasService = activeDb
    ? new SaasService({
        db: activeDb,
        paypal: activePayPalClient,
        auth: activeAuthAdmin,
        sendEmails,
      })
    : null;

  const tryVerifyBearerUser = async (req: express.Request): Promise<DecodedIdToken | null> => {
    const customHeader = req.headers['x-firebase-auth'];
    const customToken = Array.isArray(customHeader)
      ? customHeader[0]?.trim()
      : typeof customHeader === 'string'
        ? customHeader.trim()
        : '';
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    const token = customToken || bearerToken;
    if (!token) return null;
    const verifyFn = tokenVerifier || (authInstance ? (t: string) => authInstance!.verifyIdToken(t) : null);
    if (!verifyFn) return null;
    try {
      return await verifyFn(token);
    } catch {
      return null;
    }
  };

  app.use(
    '/api',
    createSaasRouter({
      getService: () => saasService,
      db: activeDb,
      verifyBearerUser: (req, res) => verifyBearerUser(req, res, tokenVerifier),
      tryVerifyBearerUser,
      resolveOrigin: (req) => resolveTrustedOrigin(req, originOverrides),
      platformOwnerUids: options?.platformOwnerUids,
      platformOwnerEmail: options?.platformOwnerEmail,
    })
  );

  app.use(
    '/api/payroll',
    createPayrollRouter({
      db: activeDb,
      verifyBearerUser: (req, res) => verifyBearerUser(req, res, tokenVerifier),
      platformOwnerUids: options?.platformOwnerUids,
      platformOwnerEmail: options?.platformOwnerEmail,
    })
  );

  // Ensure /api/* errors always return structured JSON
  app.use('/api', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[API Error]', err?.message || err);
    if (res.headersSent) return;
    // gRPC code 7 = PERMISSION_DENIED from the Firebase Admin SDK. It means the
    // server's own credentials cannot access Firestore (not the signed-in user's
    // rules). Give an actionable message instead of the raw gRPC text.
    const isAdminPermissionDenied =
      err?.code === 7 || /^7 PERMISSION_DENIED/.test(String(err?.message || ''));
    if (isAdminPermissionDenied) {
      console.error(
        '[API Error] The server cannot access Firestore. Set FIREBASE_SERVICE_ACCOUNT_KEY ' +
          '(a service account JSON for the same Firebase project as the web app) ' +
          'or grant this runtime\'s service account the "Cloud Datastore User" role.'
      );
      res.status(503).json({
        error: 'The billing service is not configured to access the database. Please contact the platform administrator.',
      });
      return;
    }
    res.status(err?.status || 500).json({ error: err?.message || 'Internal API error.' });
  });

  // Frontend / Vite Middleware (Port 3000 Dev & Express 5 Prod Fallback)
  const includeFrontend = options?.includeFrontend !== false;
  if (includeFrontend) {
    if (process.env.NODE_ENV !== 'production') {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distPath = path.join(process.cwd(), 'dist');
      app.use(express.static(distPath));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  return app;
}

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;
  const app = await createApp({ includeFrontend: true });
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Server] running on http://0.0.0.0:${PORT} in ${process.env.NODE_ENV || 'development'} mode.`);
  });
}

const currentModuleUrl = typeof import.meta !== 'undefined' && import.meta.url ? import.meta.url : null;
const entryArg = process.argv[1] ? path.resolve(process.argv[1]) : '';
const isMain = Boolean(
  entryArg &&
    ((currentModuleUrl && entryArg === path.resolve(fileURLToPath(currentModuleUrl))) ||
      entryArg.endsWith(`${path.sep}server.ts`) ||
      entryArg.endsWith(`${path.sep}server.js`) ||
      entryArg.endsWith(`${path.sep}server.cjs`))
);

if (isMain) {
  startServer().catch((err) => {
    console.error('[Server] Fatal startup exception:', err);
    process.exit(1);
  });
}