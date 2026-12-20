import type { BillingInterval, PaidPlanId, PlanId } from '../types.js';
import { LEGACY_PAYPAL_PLAN_SPECS, isPaidPlanId } from '../utils/saasPlans.js';

export type PayPalEnv = 'sandbox' | 'live';

export type LegacyPayPalPlanKey = `${'starter' | 'growth' | 'business'}_${BillingInterval}`;

export interface PayPalConfig {
  env: PayPalEnv;
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  webhookId: string;
  planIds: Record<`${PaidPlanId}_${BillingInterval}`, string>;
  legacyPlanIds: Partial<Record<LegacyPayPalPlanKey, string>>;
  configured: boolean;
  missingVars: string[];
}

export interface PayPalSubscriptionDetails {
  id: string;
  plan_id: string;
  status: string;
  status_update_time?: string;
  custom_id?: string;
  start_time?: string;
  subscriber?: {
    email_address?: string;
    payer_id?: string;
    name?: { given_name?: string; surname?: string };
  };
  billing_info?: {
    next_billing_time?: string;
    failed_payments_count?: number;
    last_payment?: {
      time?: string;
      amount?: { currency_code?: string; value?: string };
    };
  };
  links?: Array<{ href: string; rel: string; method?: string }>;
}

export interface PayPalTransactionItem {
  id: string;
  status: string;
  time: string;
  amount_with_breakdown?: {
    gross_amount?: { currency_code?: string; value?: string };
  };
}

export interface PayPalCreateSubscriptionInput {
  paypalPlanId: string;
  customId: string;
  returnUrl: string;
  cancelUrl: string;
  brandName?: string;
  subscriber?: {
    email?: string;
    givenName?: string;
    surname?: string;
  };
}

export interface PayPalClientLike {
  getConfig(): PayPalConfig;
  isConfigured(): boolean;
  getPayPalPlanId(planId: PaidPlanId | PlanId, interval: BillingInterval): string;
  resolveTeamFlowPlanFromPayPalPlanId(
    paypalPlanId: string
  ): {
    planId: PlanId;
    billingInterval: BillingInterval;
    isLegacy?: boolean;
    maxActiveUsers?: number;
    priceUsd?: number;
  } | null;
  createSubscription(input: PayPalCreateSubscriptionInput): Promise<{
    id: string;
    status: string;
    approvalUrl: string | null;
    raw: PayPalSubscriptionDetails;
  }>;
  getSubscription(paypalSubscriptionId: string): Promise<PayPalSubscriptionDetails>;
  getSubscriptionTransactions(
    paypalSubscriptionId: string,
    startTimeIso: string,
    endTimeIso: string
  ): Promise<PayPalTransactionItem[]>;
  cancelSubscription(paypalSubscriptionId: string, reason: string): Promise<void>;
  reviseSubscription(
    paypalSubscriptionId: string,
    newPayPalPlanId: string,
    returnUrl: string,
    cancelUrl: string
  ): Promise<{ approvalUrl: string | null; status?: string; raw: any }>;
  verifyWebhookSignature(params: {
    headers: Record<string, string | string[] | undefined>;
    webhookEvent: Record<string, any>;
  }): Promise<boolean>;
}

export function loadPayPalConfig(envSource: NodeJS.ProcessEnv = process.env): PayPalConfig {
  const rawEnv = String(envSource.PAYPAL_ENV || 'sandbox').trim().toLowerCase();
  const env: PayPalEnv = rawEnv === 'live' ? 'live' : 'sandbox';
  const baseUrl =
    env === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';

  const clientId = String(envSource.PAYPAL_CLIENT_ID || '').trim();
  const clientSecret = String(envSource.PAYPAL_CLIENT_SECRET || '').trim();
  const webhookId = String(envSource.PAYPAL_WEBHOOK_ID || '').trim();

  const planIds: Record<`${PaidPlanId}_${BillingInterval}`, string> = {
    starter_monthly: String(envSource.PAYPAL_PLAN_STARTER_MONTHLY || '').trim(),
    starter_yearly: String(envSource.PAYPAL_PLAN_STARTER_YEARLY || '').trim(),
    basic_monthly: String(envSource.PAYPAL_PLAN_BASIC_MONTHLY || '').trim(),
    basic_yearly: String(envSource.PAYPAL_PLAN_BASIC_YEARLY || '').trim(),
    standard_monthly: String(envSource.PAYPAL_PLAN_STANDARD_MONTHLY || '').trim(),
    standard_yearly: String(envSource.PAYPAL_PLAN_STANDARD_YEARLY || '').trim(),
    pro_monthly: String(envSource.PAYPAL_PLAN_PRO_MONTHLY || '').trim(),
    pro_yearly: String(envSource.PAYPAL_PLAN_PRO_YEARLY || '').trim(),
    business_monthly: String(envSource.PAYPAL_PLAN_BUSINESS_MONTHLY || '').trim(),
    business_yearly: String(envSource.PAYPAL_PLAN_BUSINESS_YEARLY || '').trim(),
  };

  // Optional legacy plan IDs strictly for reconciling existing live subscribers
  const legacyPlanIds: Partial<Record<LegacyPayPalPlanKey, string>> = {};
  const addLegacy = (key: LegacyPayPalPlanKey, raw: string | undefined) => {
    const val = String(raw || '').trim();
    if (val) legacyPlanIds[key] = val;
  };
  addLegacy('growth_monthly', envSource.PAYPAL_PLAN_GROWTH_MONTHLY);
  addLegacy('growth_yearly', envSource.PAYPAL_PLAN_GROWTH_YEARLY);
  addLegacy('starter_monthly', envSource.PAYPAL_PLAN_LEGACY_STARTER_MONTHLY);
  addLegacy('starter_yearly', envSource.PAYPAL_PLAN_LEGACY_STARTER_YEARLY);
  addLegacy('business_monthly', envSource.PAYPAL_PLAN_LEGACY_BUSINESS_MONTHLY);
  addLegacy('business_yearly', envSource.PAYPAL_PLAN_LEGACY_BUSINESS_YEARLY);

  const missingVars: string[] = [];
  if (!clientId) missingVars.push('PAYPAL_CLIENT_ID');
  if (!clientSecret) missingVars.push('PAYPAL_CLIENT_SECRET');
  if (!webhookId) missingVars.push('PAYPAL_WEBHOOK_ID');
  for (const [k, v] of Object.entries(planIds)) {
    if (!v) missingVars.push(`PAYPAL_PLAN_${k.toUpperCase()}`);
  }

  return {
    env,
    baseUrl,
    clientId,
    clientSecret,
    webhookId,
    planIds,
    legacyPlanIds,
    configured: Boolean(clientId && clientSecret),
    missingVars,
  };
}

function getHeaderValue(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? String(v[0] || '').trim() : String(v || '').trim();
    }
  }
  return '';
}

function extractApprovalUrl(links: Array<{ href: string; rel: string }> | undefined): string | null {
  if (!Array.isArray(links)) return null;
  const approve = links.find((l) => l && (l.rel === 'approve' || l.rel === 'payer-action'));
  if (!approve?.href) return null;
  try {
    const parsed = new URL(approve.href);
    if (parsed.protocol !== 'https:') return null;
    if (
      !parsed.hostname.endsWith('.paypal.com') &&
      parsed.hostname !== 'paypal.com'
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export class PayPalRestClient implements PayPalClientLike {
  private cachedToken: { token: string; expiresAtMs: number } | null = null;
  private readonly envSource: NodeJS.ProcessEnv;

  constructor(envSource: NodeJS.ProcessEnv = process.env) {
    this.envSource = envSource;
  }

  getConfig(): PayPalConfig {
    return loadPayPalConfig(this.envSource);
  }

  isConfigured(): boolean {
    return this.getConfig().configured;
  }

  getPayPalPlanId(planId: PaidPlanId | PlanId, interval: BillingInterval): string {
    if (!isPaidPlanId(planId)) {
      throw new Error(`Plan "${String(planId)}" does not map to an active PayPal checkout plan.`);
    }
    const cfg = this.getConfig();
    const key = `${planId}_${interval}` as `${PaidPlanId}_${BillingInterval}`;
    const value = cfg.planIds[key] || '';
    if (!value) {
      throw new Error(
        `PayPal plan ID is not configured on the server (missing PAYPAL_PLAN_${key.toUpperCase()}).`
      );
    }
    return value;
  }

  resolveTeamFlowPlanFromPayPalPlanId(
    paypalPlanId: string
  ): {
    planId: PlanId;
    billingInterval: BillingInterval;
    isLegacy?: boolean;
    maxActiveUsers?: number;
    priceUsd?: number;
  } | null {
    const target = String(paypalPlanId || '').trim();
    if (!target) return null;
    const cfg = this.getConfig();
    for (const [key, val] of Object.entries(cfg.planIds)) {
      if (val && val === target) {
        const [planId, billingInterval] = key.split('_') as [PaidPlanId, BillingInterval];
        return { planId, billingInterval, isLegacy: false };
      }
    }
    for (const [key, val] of Object.entries(cfg.legacyPlanIds || {})) {
      if (val && val === target) {
        const legacyKey = key as LegacyPayPalPlanKey;
        const spec = LEGACY_PAYPAL_PLAN_SPECS[legacyKey];
        const billingInterval: BillingInterval = legacyKey.endsWith('_yearly') ? 'yearly' : 'monthly';
        return {
          planId: spec.planId,
          billingInterval,
          isLegacy: true,
          maxActiveUsers: spec.maxActiveUsers,
          priceUsd: billingInterval === 'yearly' ? spec.yearlyPriceUsd : spec.monthlyPriceUsd,
        };
      }
    }
    return null;
  }

  private async getAccessToken(): Promise<string> {
    const cfg = this.getConfig();
    if (!cfg.configured) {
      throw new Error('PayPal credentials are not configured on the server.');
    }
    const now = Date.now();
    if (this.cachedToken && now < this.cachedToken.expiresAtMs - 60_000) {
      return this.cachedToken.token;
    }

    const auth = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64');
    const resp = await fetch(`${cfg.baseUrl}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });

    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error(`PayPal OAuth failed (${resp.status}): ${text.slice(0, 200)}`);
    }

    const data = (await resp.json()) as { access_token: string; expires_in?: number };
    if (!data?.access_token) {
      throw new Error('PayPal OAuth returned an empty access token.');
    }
    const ttlSeconds = Math.max(60, Number(data.expires_in || 300));
    this.cachedToken = {
      token: data.access_token,
      expiresAtMs: now + ttlSeconds * 1000,
    };
    return data.access_token;
  }

  private async requestJson<T>(
    method: string,
    path: string,
    body?: Record<string, any>,
    extraHeaders?: Record<string, string>
  ): Promise<T> {
    const cfg = this.getConfig();
    const token = await this.getAccessToken();
    const resp = await fetch(`${cfg.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(extraHeaders || {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (resp.status === 204) {
      return undefined as T;
    }

    const rawText = await resp.text().catch(() => '');
    let parsed: any = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }

    if (!resp.ok) {
      const detail =
        parsed?.message ||
        parsed?.error_description ||
        rawText.slice(0, 250) ||
        `HTTP ${resp.status}`;
      const err: any = new Error(`PayPal API error (${resp.status}): ${detail}`);
      err.status = resp.status;
      err.paypalDebugId = parsed?.debug_id;
      throw err;
    }

    return parsed as T;
  }

  async createSubscription(input: PayPalCreateSubscriptionInput) {
    const payload: Record<string, any> = {
      plan_id: input.paypalPlanId,
      custom_id: input.customId,
      application_context: {
        brand_name: input.brandName || 'TeamFlow',
        user_action: 'SUBSCRIBE_NOW',
        shipping_preference: 'NO_SHIPPING',
        return_url: input.returnUrl,
        cancel_url: input.cancelUrl,
      },
    };
    if (input.subscriber?.email) {
      payload.subscriber = {
        email_address: input.subscriber.email,
        ...(input.subscriber.givenName || input.subscriber.surname
          ? {
              name: {
                given_name: input.subscriber.givenName || '',
                surname: input.subscriber.surname || '',
              },
            }
          : {}),
      };
    }

    const raw = await this.requestJson<PayPalSubscriptionDetails>(
      'POST',
      '/v1/billing/subscriptions',
      payload,
      { 'PayPal-Request-Id': `tf-sub-${input.customId}`.slice(0, 100) }
    );
    return {
      id: raw.id,
      status: raw.status,
      approvalUrl: extractApprovalUrl(raw.links),
      raw,
    };
  }

  async getSubscription(paypalSubscriptionId: string): Promise<PayPalSubscriptionDetails> {
    if (!paypalSubscriptionId || !/^[A-Z0-9-]{6,64}$/i.test(paypalSubscriptionId)) {
      throw new Error('Invalid PayPal subscription ID format.');
    }
    return this.requestJson<PayPalSubscriptionDetails>(
      'GET',
      `/v1/billing/subscriptions/${encodeURIComponent(paypalSubscriptionId)}`
    );
  }

  async getSubscriptionTransactions(
    paypalSubscriptionId: string,
    startTimeIso: string,
    endTimeIso: string
  ): Promise<PayPalTransactionItem[]> {
    const qs = new URLSearchParams({
      start_time: startTimeIso,
      end_time: endTimeIso,
    });
    const res = await this.requestJson<{ transactions?: PayPalTransactionItem[] }>(
      'GET',
      `/v1/billing/subscriptions/${encodeURIComponent(paypalSubscriptionId)}/transactions?${qs.toString()}`
    );
    return Array.isArray(res?.transactions) ? res.transactions : [];
  }

  async cancelSubscription(paypalSubscriptionId: string, reason: string): Promise<void> {
    await this.requestJson(
      'POST',
      `/v1/billing/subscriptions/${encodeURIComponent(paypalSubscriptionId)}/cancel`,
      { reason: (reason || 'Customer requested cancellation').slice(0, 128) }
    );
  }

  async reviseSubscription(
    paypalSubscriptionId: string,
    newPayPalPlanId: string,
    returnUrl: string,
    cancelUrl: string
  ) {
    const raw = await this.requestJson<any>(
      'POST',
      `/v1/billing/subscriptions/${encodeURIComponent(paypalSubscriptionId)}/revise`,
      {
        plan_id: newPayPalPlanId,
        application_context: {
          brand_name: 'TeamFlow',
          user_action: 'CONTINUE',
          shipping_preference: 'NO_SHIPPING',
          return_url: returnUrl,
          cancel_url: cancelUrl,
        },
      }
    );
    return {
      approvalUrl: extractApprovalUrl(raw?.links),
      status: raw?.status,
      raw,
    };
  }

  async verifyWebhookSignature(params: {
    headers: Record<string, string | string[] | undefined>;
    webhookEvent: Record<string, any>;
  }): Promise<boolean> {
    const cfg = this.getConfig();
    if (!cfg.configured || !cfg.webhookId) {
      throw new Error('PayPal webhook verification is not configured (missing PAYPAL_WEBHOOK_ID or credentials).');
    }

    const transmissionId = getHeaderValue(params.headers, 'paypal-transmission-id');
    const transmissionTime = getHeaderValue(params.headers, 'paypal-transmission-time');
    const certUrl = getHeaderValue(params.headers, 'paypal-cert-url');
    const authAlgo = getHeaderValue(params.headers, 'paypal-auth-algo');
    const transmissionSig = getHeaderValue(params.headers, 'paypal-transmission-sig');

    if (!transmissionId || !transmissionTime || !certUrl || !authAlgo || !transmissionSig) {
      return false;
    }

    // Strict cert URL allowlist defense against SSRF
    try {
      const parsedCert = new URL(certUrl);
      if (parsedCert.protocol !== 'https:' || !parsedCert.hostname.endsWith('.paypal.com')) {
        return false;
      }
    } catch {
      return false;
    }

    const res = await this.requestJson<{ verification_status?: string }>(
      'POST',
      '/v1/notifications/verify-webhook-signature',
      {
        auth_algo: authAlgo,
        cert_url: certUrl,
        transmission_id: transmissionId,
        transmission_sig: transmissionSig,
        transmission_time: transmissionTime,
        webhook_id: cfg.webhookId,
        webhook_event: params.webhookEvent,
      }
    );
    return res?.verification_status === 'SUCCESS';
  }
}
