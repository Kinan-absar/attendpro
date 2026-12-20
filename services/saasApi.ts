import { auth } from '../firebase';
import type {
  BillingInterval,
  BillingTransaction,
  PlanId,
  PlatformDashboardMetrics,
  SaasPlanDefinition,
  SubscriptionRecord,
  SubscriptionStatus,
} from '../types';

export interface PlansApiResponse {
  plans: SaasPlanDefinition[];
  currency: 'USD';
  freeTrial: boolean;
  paypalEnv: 'sandbox' | 'live';
  paypalConfigured: boolean;
}

export interface BillingSummaryResponse {
  company: Record<string, any> | null;
  subscription: SubscriptionRecord | null;
  activeUserCount: number;
  availableSeats: number;
  transactions: BillingTransaction[];
  paypalConfigured: boolean;
  paypalEnv: 'sandbox' | 'live';
}

export interface PlatformOverviewResponse {
  metrics: PlatformDashboardMetrics;
  companies: Array<{
    companyId: string;
    companyName: string;
    ownerId: string;
    ownerEmail: string;
    country: string;
    isInternal: boolean;
    isFree?: boolean;
    status: SubscriptionStatus;
    planId: PlanId | 'internal';
    billingInterval: BillingInterval | 'free' | 'internal';
    maxActiveUsers: number;
    activeUserCount: number;
    paypalSubscriptionId: string | null;
    paidThrough: string | null;
    nextBillingDate: string | null;
    lastPaymentAt: string | null;
    createdAt: string | null;
  }>;
  provisioningQueue: Array<{
    id: string;
    companyName: string;
    ownerEmail: string;
    planId: PlanId;
    billingInterval: BillingInterval;
    status: string;
    provisioningStatus: string;
    provisioningError?: string | null;
    paypalSubscriptionId?: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
  webhookEvents: Array<{
    eventId: string;
    eventType: string;
    companyId?: string | null;
    signatureVerified: boolean;
    processingStatus: string;
    summary?: string | null;
    error?: string | null;
    receivedAt: string;
  }>;
  auditLogs: Array<{
    id: string;
    companyId?: string | null;
    action: string;
    actorUid: string;
    actorEmail?: string | null;
    actorType: string;
    details: Record<string, any>;
    createdAt: string;
  }>;
  paypalConfig: {
    env: 'sandbox' | 'live';
    configured: boolean;
    missingVars: string[];
  };
}

class SaasApiClient {
  private async waitForAuthToken(forceRefresh = false): Promise<{ token: string | null; reason?: 'signed_out' | 'token_error'; errorMessage?: string }> {
    try {
      if (typeof (auth as any).authStateReady === 'function') {
        await (auth as any).authStateReady();
      }
    } catch {
      // Proceed to inspect auth.currentUser directly
    }

    const user = auth.currentUser;
    if (!user) {
      return { token: null, reason: 'signed_out' };
    }

    try {
      const token = await user.getIdToken(forceRefresh);
      if (!token) {
        return { token: null, reason: 'token_error', errorMessage: 'Unable to obtain a valid session token.' };
      }
      return { token };
    } catch (err: any) {
      if (!forceRefresh) {
        try {
          const retryToken = await user.getIdToken(true);
          if (retryToken) return { token: retryToken };
        } catch (retryErr: any) {
          return {
            token: null,
            reason: 'token_error',
            errorMessage: retryErr?.message || err?.message || 'Session token refresh failed.',
          };
        }
      }
      return {
        token: null,
        reason: 'token_error',
        errorMessage: err?.message || 'Session token refresh failed.',
      };
    }
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    opts?: { authRequired?: boolean; includeOptionalAuth?: boolean },
    isRetry = false
  ): Promise<T> {
    const headers = new Headers(init.headers || {});
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    if (opts?.authRequired || opts?.includeOptionalAuth) {
      const tokenResult = await this.waitForAuthToken(isRetry);
      if (tokenResult.token) {
        headers.set('X-Firebase-Auth', tokenResult.token);
        headers.set('Authorization', `Bearer ${tokenResult.token}`);
      } else if (opts?.authRequired) {
        const err: any = new Error(
          tokenResult.reason === 'token_error'
            ? `Your login session could not be refreshed (${tokenResult.errorMessage}). Please sign in again.`
            : 'Your session has expired. Please sign in again to access billing.'
        );
        err.status = 401;
        err.code = tokenResult.reason === 'token_error' ? 'TOKEN_REFRESH_FAILED' : 'AUTH_REQUIRED';
        throw err;
      }
    }

    const resp = await fetch(path, { ...init, headers });
    const rawText = await resp.text().catch(() => '');
    let data: any = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }
    }

    // Retry once on HTTP 401 with a freshly refreshed Firebase ID token
    if (resp.status === 401 && opts?.authRequired && !isRetry && auth.currentUser) {
      return this.request<T>(path, init, opts, true);
    }

    if (!resp.ok) {
      const err: any = new Error(data?.error || rawText || `Request failed (${resp.status})`);
      err.status = resp.status;
      err.code = data?.code;
      err.details = data?.details;
      throw err;
    }

    return data as T;
  }

  getPlans() {
    return this.request<PlansApiResponse>('/api/billing/plans');
  }

  createCheckoutIntent(payload: {
    companyName: string;
    ownerName: string;
    ownerEmail: string;
    password?: string;
    country: string;
    preferredLanguage: 'en' | 'ar';
    planId: PlanId;
    billingInterval: BillingInterval;
    acceptedTerms: boolean;
    acceptedPrivacy: boolean;
  }) {
    return this.request<{
      intentId: string;
      planId: PlanId;
      billingInterval: BillingInterval;
      amountUsd: number;
      currency: 'USD';
      maxActiveUsers: number;
      companyName: string;
      ownerEmail: string;
      existingAccountFound: boolean;
      authAccountCreated: boolean;
      requiresLoginToLink: boolean;
    }>(
      '/api/billing/checkout-intent',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { includeOptionalAuth: true }
    );
  }

  registerFreeCompany(payload: {
    companyName: string;
    ownerName: string;
    ownerEmail: string;
    password?: string;
    country: string;
    preferredLanguage: 'en' | 'ar';
    acceptedTerms: boolean;
    acceptedPrivacy: boolean;
  }) {
    return this.request<{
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
    }>(
      '/api/billing/register-free',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { includeOptionalAuth: true }
    );
  }

  requestActivation(payload: { email: string; companyId?: string }) {
    return this.request<{
      ok: boolean;
      message: string;
      emailDelivered: boolean;
      useClientResetFallback: boolean;
    }>('/api/billing/request-activation', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  createPayPalSubscription(intentId: string) {
    return this.request<{
      intentId: string;
      paypalSubscriptionId: string;
      approvalUrl: string;
      env: 'sandbox' | 'live';
    }>(
      '/api/billing/create-subscription',
      {
        method: 'POST',
        body: JSON.stringify({ intentId }),
      },
      { includeOptionalAuth: true }
    );
  }

  verifyCheckout(params: { intentId?: string; subscriptionId?: string }) {
    return this.request<{
      status: 'provisioned' | 'pending_payment' | 'retry_pending' | 'failed';
      companyId?: string;
      companyName?: string;
      ownerEmail?: string;
      planId?: PlanId;
      billingInterval?: BillingInterval;
      maxActiveUsers?: number;
      activationEmailSent?: boolean;
      message: string;
    }>('/api/billing/verify-checkout', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  }

  getBillingSummary(companyId?: string) {
    const qs = companyId ? `?companyId=${encodeURIComponent(companyId)}` : '';
    return this.request<BillingSummaryResponse>(`/api/billing/subscription${qs}`, {}, { authRequired: true });
  }

  checkSeat(companyId: string, delta = 1) {
    return this.request<{
      allowed: boolean;
      operational: boolean;
      activeUserCount: number;
      reservedSeats: number;
      maxActiveUsers: number;
      availableSeats: number;
      isInternal: boolean;
      planId: PlanId | 'internal';
      subscriptionStatus: SubscriptionStatus;
    }>(
      '/api/billing/check-seat',
      {
        method: 'POST',
        body: JSON.stringify({ companyId, delta }),
      },
      { authRequired: true }
    );
  }

  adminCreateUser(payload: {
    companyId: string;
    userData: Record<string, any>;
    password?: string;
    sendPasswordSetupEmail?: boolean;
  }) {
    return this.request<{
      uid: string;
      invitationSent: boolean;
      invitationError?: string;
      activeUserCount: number;
    }>(
      '/api/billing/user-create',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { authRequired: true }
    );
  }

  adminActivateUser(payload: { companyId: string; userId: string }) {
    return this.request<{
      userId: string;
      disabled: boolean;
      activationStatus: 'active' | 'pending' | 'suspended';
      activeUserCount: number;
    }>(
      '/api/billing/user-activate',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { authRequired: true }
    );
  }

  adminSetUserStatus(payload: {
    companyId: string;
    userId: string;
    disabled?: boolean;
    activationStatus?: 'active' | 'pending' | 'suspended';
  }) {
    return this.request<{
      userId: string;
      disabled: boolean;
      activationStatus: 'active' | 'pending' | 'suspended';
      activeUserCount: number;
    }>(
      '/api/billing/user-status',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { authRequired: true }
    );
  }

  changePlan(params: { companyId?: string; planId: PlanId; billingInterval: BillingInterval }) {
    return this.request<{
      requiresApproval: boolean;
      approvalUrl?: string;
      intentId?: string;
      subscription?: SubscriptionRecord;
      message: string;
    }>(
      '/api/billing/change-plan',
      {
        method: 'POST',
        body: JSON.stringify(params),
      },
      { authRequired: true }
    );
  }

  upgradeFromFree(params: { companyId?: string; planId: PlanId; billingInterval: BillingInterval }) {
    return this.request<{
      intentId: string;
      paypalSubscriptionId: string;
      approvalUrl: string;
      env: 'sandbox' | 'live';
    }>(
      '/api/billing/upgrade-from-free',
      {
        method: 'POST',
        body: JSON.stringify(params),
      },
      { authRequired: true }
    );
  }

  cancelSubscription(params: { companyId?: string; reason?: string }) {
    return this.request<{
      status: SubscriptionStatus;
      paidThrough: string | null;
      message: string;
    }>(
      '/api/billing/cancel',
      {
        method: 'POST',
        body: JSON.stringify(params),
      },
      { authRequired: true }
    );
  }

  reconcileSubscription(companyId?: string) {
    return this.request<{ subscription: SubscriptionRecord; reconciled: boolean; note?: string }>(
      '/api/billing/reconcile',
      {
        method: 'POST',
        body: JSON.stringify({ companyId }),
      },
      { authRequired: true }
    );
  }

  checkPlatformOwnerStatus() {
    return this.request<{ authorized: boolean }>('/api/platform/status', {}, { authRequired: true });
  }

  getPlatformOverview() {
    return this.request<PlatformOverviewResponse>('/api/platform/overview', {}, { authRequired: true });
  }

  retryProvisioning(intentId: string) {
    return this.request<{ status: string; companyId?: string; message: string }>(
      '/api/platform/retry-provisioning',
      {
        method: 'POST',
        body: JSON.stringify({ intentId }),
      },
      { authRequired: true }
    );
  }

  updateManualEntitlement(payload: {
    companyId: string;
    status: SubscriptionStatus;
    planId: PlanId | 'internal';
    maxActiveUsers: number;
    isInternal: boolean;
    notes?: string;
  }) {
    return this.request<{ ok: boolean; subscription: SubscriptionRecord }>(
      '/api/platform/entitlement',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { authRequired: true }
    );
  }

  platformReconcile(companyId: string) {
    return this.request<{ subscription: SubscriptionRecord; reconciled: boolean }>(
      '/api/platform/reconcile',
      {
        method: 'POST',
        body: JSON.stringify({ companyId }),
      },
      { authRequired: true }
    );
  }

  seedAbsarInternal() {
    return this.request<{ ok: boolean; subscription: SubscriptionRecord }>(
      '/api/platform/seed-absar-internal',
      { method: 'POST' },
      { authRequired: true }
    );
  }

  repairCompany(companyId: string, apply = false) {
    return this.request<{
      companyId: string;
      dryRun: boolean;
      applied: boolean;
      checks: Record<string, boolean>;
      plannedFixes: string[];
      appliedFixes: string[];
      warnings: string[];
    }>(
      '/api/platform/repair-company',
      {
        method: 'POST',
        body: JSON.stringify({ companyId, apply }),
      },
      { authRequired: true }
    );
  }
}

export const saasApi = new SaasApiClient();
