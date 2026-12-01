import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApps, initializeApp, cert } from 'firebase-admin/app';
import { getAuth, DecodedIdToken } from 'firebase-admin/auth';
import { GoogleGenAI, Type } from '@google/genai';
import nodemailer from 'nodemailer';
import { setVapidDetails, sendNotification, generateVAPIDKeys } from 'web-push';
import {
  buildRequestAbsoluteUrl,
  buildRequestDeepLinkPath,
  renderAlertEmailContent,
} from './utils/notificationEngine.js';
import type { NotificationType, RequestCategory } from './types.js';

const projectId = process.env.PROJECT_ID || 'attendance-pro-a9257';
let authInstance: ReturnType<typeof getAuth> | null = null;
let adminReady = false;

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
        if (!getApps().length) {
          initializeApp({
            credential: cert(parsedKey),
            projectId: projectId,
          });
        }
        authInstance = getAuth();
        adminReady = true;
        return;
      }
    } catch (err: any) {
      console.error('[Firebase Admin] Failed to parse FIREBASE_SERVICE_ACCOUNT_KEY:', err?.message || err);
    }
  }

  // Fallback: verifyIdToken() requires no IAM or service account key
  try {
    if (!getApps().length) {
      initializeApp({ projectId });
    }
    authInstance = getAuth();
  } catch (err: any) {
    console.error('[Firebase Auth Verifier] Initialization failed:', err?.message || err);
    authInstance = null;
  }
}

initFirebaseAdmin();

export function isFirebaseAdminReady(): boolean {
  return adminReady && authInstance !== null;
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

function resolveTrustedOrigin(req: express.Request): string {
  const reqOriginHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim().replace(/\/+$/, '') : '';
  if (reqOriginHeader && /^https:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(reqOriginHeader)) {
    return reqOriginHeader;
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const proto = forwardedProto === 'http' ? 'http' : 'https';
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim();
  if (rawHost && /^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawHost) && !rawHost.startsWith('localhost')) {
    return `${proto}://${rawHost}`;
  }
  const configured = process.env.APP_URL?.trim().replace(/\/+$/, '');
  if (configured && /^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(configured)) {
    return configured;
  }
  const safeHost = rawHost && /^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawHost) ? rawHost : 'localhost:3000';
  return `${proto}://${safeHost}`;
}

async function verifyBearerUser(req: express.Request, res: express.Response): Promise<DecodedIdToken | null> {
  const customHeader = req.headers['x-firebase-auth'];
  const customToken = Array.isArray(customHeader) ? customHeader[0]?.trim() : typeof customHeader === 'string' ? customHeader.trim() : '';

  const authHeader = req.headers.authorization;
  const bearerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';

  const token = customToken || bearerToken;
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Missing auth token.' });
    return null;
  }
  if (!authInstance) {
    res.status(401).json({ error: 'Unauthorized: Token verifier unavailable.' });
    return null;
  }
  try {
    return await authInstance.verifyIdToken(token);
  } catch (err: any) {
    console.warn('[Firebase Auth] verifyIdToken failed:', err?.code || err?.message || 'unknown');
    res.status(401).json({ error: `Unauthorized: Invalid Firebase token (${err?.code || 'invalid'}).` });
    return null;
  }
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

export async function createApp(options?: { includeFrontend?: boolean }): Promise<express.Express> {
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
    const decoded = await verifyBearerUser(req, res);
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
      const decoded = await verifyBearerUser(req, res);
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

  // Dispatch Primary Email Alert + Optional Web Push for Request Workflow Events
  app.post('/api/notifications/dispatch', async (req, res) => {
    const decoded = await verifyBearerUser(req, res);
    if (!decoded) return;

    const {
      type,
      title,
      message,
      requestId,
      requestCode,
      requestCategory,
      requestTitle,
      stepTitle,
      actorName,
      recipients,
      pushSubscriptions,
    } = req.body || {};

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
    if (typeof title !== 'string' || !title.trim() || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'Notification title and message are required.' });
    }

    const origin = resolveTrustedOrigin(req);
    const requestUrl =
      type === 'account_activation_needed'
        ? `${origin}/#/admin/users?activate=${encodeURIComponent(requestId)}`
        : buildRequestAbsoluteUrl(origin, requestCategory as RequestCategory, requestId);

    const safeRecipients = (Array.isArray(recipients) ? recipients : [])
      .slice(0, 20)
      .map((r: any) => ({
        email: typeof r?.email === 'string' ? r.email.trim() : '',
        name: typeof r?.name === 'string' ? r.name.trim().slice(0, 120) : '',
      }))
      .filter((r) => EMAIL_REGEX.test(r.email));

    const emailContent = renderAlertEmailContent({
      type,
      title: title.trim().slice(0, 200),
      message: message.trim().slice(0, 500),
      requestCode: typeof requestCode === 'string' ? requestCode.trim().slice(0, 32) : requestId,
      requestCategory,
      requestTitle: typeof requestTitle === 'string' ? requestTitle.trim().slice(0, 160) : title.trim().slice(0, 160),
      stepTitle: typeof stepTitle === 'string' ? stepTitle.trim().slice(0, 120) : undefined,
      actorName: typeof actorName === 'string' && actorName.trim() ? actorName.trim().slice(0, 120) : (decoded.email || 'User'),
      requestUrl,
    });

    const emailResult = await deliverEmails({
      recipients: safeRecipients,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
    });

    // Optional Web Push delivery (never fails the request)
    let pushSent = 0;
    let pushFailed = 0;
    const staleEndpoints: string[] = [];
    const pushCfg = getPushConfig();
    if (pushCfg.configured && Array.isArray(pushSubscriptions) && pushSubscriptions.length > 0) {
      const vapidSubject = process.env.VAPID_SUBJECT?.trim() || 'mailto:notifications@teamflow.app';
      setVapidDetails(vapidSubject, pushCfg.publicKey, pushCfg.privateKey);

      const pushRelativeUrl =
        type === 'account_activation_needed'
          ? `/#/admin/users?activate=${encodeURIComponent(requestId)}`
          : `/#${buildRequestDeepLinkPath(requestCategory as RequestCategory, requestId)}`;

      const pushPayload = JSON.stringify({
        title: title.trim().slice(0, 160),
        body: message.trim().slice(0, 240),
        tag: `req-${requestId}`,
        url: pushRelativeUrl,
      });

      const validSubs = pushSubscriptions
        .slice(0, 30)
        .filter(
          (s: any) =>
            typeof s?.endpoint === 'string' &&
            s.endpoint.startsWith('https://') &&
            s.endpoint.length <= 1000 &&
            typeof s?.p256dh === 'string' &&
            s.p256dh.length > 0 &&
            s.p256dh.length <= 300 &&
            typeof s?.auth === 'string' &&
            s.auth.length > 0 &&
            s.auth.length <= 200
        );

      const pushResults = await Promise.allSettled(
        validSubs.map((s: any) =>
          sendNotification(
            {
              endpoint: s.endpoint,
              keys: { p256dh: s.p256dh, auth: s.auth },
            },
            pushPayload,
            { TTL: 86400, urgency: 'high' }
          )
        )
      );
      pushResults.forEach((r, idx) => {
        if (r.status === 'fulfilled') {
          pushSent++;
        } else {
          pushFailed++;
          const err: any = r.reason;
          const statusCode = Number(err?.statusCode || 0);
          if (statusCode === 404 || statusCode === 410) {
            staleEndpoints.push(validSubs[idx].endpoint);
          }
          console.warn('[Web Push] Delivery error:', statusCode || err?.message || err);
        }
      });
    }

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
      staleEndpoints,
      ...(emailResult.error ? { emailError: emailResult.error } : {}),
    });
  });

  // Self-test email endpoint (only sends to caller's verified Firebase email)
  app.post('/api/notifications/test-email', async (req, res) => {
    const decoded = await verifyBearerUser(req, res);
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

    const origin = resolveTrustedOrigin(req);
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
    const decoded = await verifyBearerUser(req, res);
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

  // Ensure /api/* errors always return structured JSON
  app.use('/api', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[API Error]', err?.message || err);
    if (res.headersSent) return;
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
