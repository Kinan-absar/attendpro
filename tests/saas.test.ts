import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import {
  ENTERPRISE_PLAN,
  FREE_PLAN_MAX_USERS,
  INTERNAL_ABSAR_COMPANY_ID,
  INTERNAL_UNLIMITED_SEATS,
  LEGACY_PAYPAL_PLAN_SPECS,
  LEGACY_SAAS_PLANS,
  PAID_SAAS_PLANS,
  SAAS_PLANS,
  buildAbsarInternalSubscription,
  buildFreeSubscription,
  calculateGracePeriodEnd,
  calculatePaidThrough,
  canonicalCompanyCodeKey,
  getCompanyMembershipDocId,
  getPlan,
  getPlanMonthlyEquivalentUsd,
  getPlanPriceUsd,
  getSuggestedUpgradePlan,
  isFreeCompanySub,
  isSeatWithinLimit,
  isSubscriptionOperational,
  resolveMatchingCompanyId,
} from '../utils/saasPlans.js';
import { SaasService, type AuthAdminLike } from '../server/saasService.js';
import {
  PayPalRestClient,
  loadPayPalConfig,
  type PayPalClientLike,
  type PayPalSubscriptionDetails,
  type PayPalTransactionItem,
} from '../server/paypalClient.js';
import { createApp } from '../server.js';

function cloneDoc<T>(val: T): T {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (val instanceof Date) return new Date(val.getTime()) as any;
  // Preserve Firestore Timestamp instances
  if (typeof (val as any).toDate === 'function' && typeof (val as any).seconds === 'number') {
    return val;
  }
  if (Array.isArray(val)) return val.map((item) => cloneDoc(item)) as any;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(val as Record<string, any>)) {
    out[k] = cloneDoc(v);
  }
  return out as T;
}

// ── Minimal In-Memory Firestore Mock with Serializable Transaction Queue ─────
class InMemoryFirestore {
  private collections = new Map<string, Map<string, Record<string, any>>>();
  private txChain: Promise<any> = Promise.resolve();

  private getCol(name: string) {
    if (!this.collections.has(name)) {
      this.collections.set(name, new Map());
    }
    return this.collections.get(name)!;
  }

  seed(col: string, id: string, data: Record<string, any>) {
    this.getCol(col).set(id, cloneDoc(data));
  }

  getDocData(col: string, id: string): Record<string, any> | undefined {
    const raw = this.getCol(col).get(id);
    return raw ? cloneDoc(raw) : undefined;
  }

  countDocs(col: string): number {
    return this.getCol(col).size;
  }

  collection(name: string) {
    const self = this;
    const makeDocRef = (id: string) => ({
      id,
      path: `${name}/${id}`,
      async get() {
        const data = self.getCol(name).get(id);
        return {
          id,
          exists: data !== undefined,
          data: () => (data ? cloneDoc(data) : undefined),
          ref: makeDocRef(id),
        };
      },
      async set(data: Record<string, any>, opts?: { merge?: boolean }) {
        const col = self.getCol(name);
        if (opts?.merge && col.has(id)) {
          col.set(id, { ...col.get(id)!, ...cloneDoc(data) });
        } else {
          col.set(id, cloneDoc(data));
        }
      },
      async update(patch: Record<string, any>) {
        const col = self.getCol(name);
        if (!col.has(id)) throw new Error(`Document ${name}/${id} does not exist`);
        col.set(id, { ...col.get(id)!, ...cloneDoc(patch) });
      },
      async delete() {
        self.getCol(name).delete(id);
      },
    });

    const makeQuery = (filters: Array<{ field: string; op: string; value: any }>) => ({
      where(field: string, op: string, value: any) {
        return makeQuery([...filters, { field, op, value }]);
      },
      async get() {
        const docs: any[] = [];
        for (const [id, data] of self.getCol(name).entries()) {
          const matched = filters.every((f) => {
            if (f.op === '==') return data[f.field] === f.value;
            if (f.op === 'in') return Array.isArray(f.value) && f.value.includes(data[f.field]);
            return false;
          });
          if (matched) {
            docs.push({
              id,
              exists: true,
              data: () => cloneDoc(data),
              ref: makeDocRef(id),
            });
          }
        }
        return { docs, empty: docs.length === 0, size: docs.length };
      },
    });

    return {
      doc: (id: string) => makeDocRef(id),
      where: (field: string, op: string, value: any) => makeQuery([{ field, op, value }]),
      async get() {
        return makeQuery([]).get();
      },
    };
  }

  async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
    let release!: () => void;
    const prev = this.txChain;
    this.txChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      const tx = {
        get: (ref: any) => ref.get(),
        set: (ref: any, data: any, opts?: any) => ref.set(data, opts),
        update: (ref: any, patch: any) => ref.update(patch),
        delete: (ref: any) => ref.delete(),
      };
      return await fn(tx);
    } finally {
      release();
    }
  }
}

// ── Mock PayPal REST Client ──────────────────────────────────────────────────
function createMockPayPalClient(): {
  client: PayPalClientLike;
  subs: Map<string, PayPalSubscriptionDetails>;
  txs: Map<string, PayPalTransactionItem[]>;
  cancelled: string[];
  signatureValid: boolean;
  reviseApprovalUrl: string | null;
} {
  const subs = new Map<string, PayPalSubscriptionDetails>();
  const txs = new Map<string, PayPalTransactionItem[]>();
  const cancelled: string[] = [];
  const planMap: Record<string, string> = {
    starter_monthly: 'P-STARTER-M',
    starter_yearly: 'P-STARTER-Y',
    basic_monthly: 'P-BASIC-M',
    basic_yearly: 'P-BASIC-Y',
    standard_monthly: 'P-STANDARD-M',
    standard_yearly: 'P-STANDARD-Y',
    pro_monthly: 'P-PRO-M',
    pro_yearly: 'P-PRO-Y',
    business_monthly: 'P-BUSINESS-M',
    business_yearly: 'P-BUSINESS-Y',
  };
  const legacyPlanMap: Record<string, string> = {
    starter_monthly: 'P-LEGACY-STARTER-M',
    starter_yearly: 'P-LEGACY-STARTER-Y',
    growth_monthly: 'P-GROWTH-M',
    growth_yearly: 'P-GROWTH-Y',
    business_monthly: 'P-LEGACY-BUSINESS-M',
    business_yearly: 'P-LEGACY-BUSINESS-Y',
  };

  const state = {
    signatureValid: true,
    reviseApprovalUrl: null as string | null,
  };

  const client: PayPalClientLike = {
    getConfig: () => ({
      env: 'sandbox',
      baseUrl: 'https://api-m.sandbox.paypal.com',
      clientId: 'sandbox-client-id',
      clientSecret: 'sandbox-secret',
      webhookId: 'WH-SANDBOX-123',
      planIds: planMap as any,
      legacyPlanIds: legacyPlanMap as any,
      configured: true,
      missingVars: [],
    }),
    isConfigured: () => true,
    getPayPalPlanId: (planId, interval) => {
      const id = planMap[`${planId}_${interval}`];
      if (!id) throw new Error(`Plan "${planId}" does not map to an active PayPal checkout plan.`);
      return id;
    },
    resolveTeamFlowPlanFromPayPalPlanId: (ppId) => {
      for (const [k, v] of Object.entries(planMap)) {
        if (v === ppId) {
          const [planId, billingInterval] = k.split('_') as any;
          return { planId, billingInterval, isLegacy: false };
        }
      }
      for (const [k, v] of Object.entries(legacyPlanMap)) {
        if (v === ppId) {
          const spec = LEGACY_PAYPAL_PLAN_SPECS[k as keyof typeof LEGACY_PAYPAL_PLAN_SPECS];
          const billingInterval = k.endsWith('_yearly') ? 'yearly' : 'monthly';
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
    },
    async createSubscription(input) {
      const id = `I-DEMO${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
      const raw: PayPalSubscriptionDetails = {
        id,
        plan_id: input.paypalPlanId,
        status: 'APPROVAL_PENDING',
        custom_id: input.customId,
        subscriber: { email_address: input.subscriber?.email },
        links: [{ href: `https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token=${id}`, rel: 'approve' }],
      };
      subs.set(id, raw);
      return { id, status: raw.status, approvalUrl: raw.links![0].href, raw };
    },
    async getSubscription(id) {
      const s = subs.get(id);
      if (!s) throw new Error(`PayPal subscription ${id} not found`);
      return structuredClone(s);
    },
    async getSubscriptionTransactions(id) {
      return structuredClone(txs.get(id) || []);
    },
    async cancelSubscription(id) {
      cancelled.push(id);
      const s = subs.get(id);
      if (s) s.status = 'CANCELLED';
    },
    async reviseSubscription(id, newPlanId) {
      if (state.reviseApprovalUrl) {
        return { approvalUrl: state.reviseApprovalUrl, status: 'APPROVAL_PENDING', raw: {} };
      }
      const s = subs.get(id);
      if (s) s.plan_id = newPlanId;
      return { approvalUrl: null, status: 'ACTIVE', raw: s };
    },
    async verifyWebhookSignature() {
      return state.signatureValid;
    },
  };

  return {
    client,
    subs,
    txs,
    cancelled,
    get signatureValid() {
      return state.signatureValid;
    },
    set signatureValid(v: boolean) {
      state.signatureValid = v;
    },
    get reviseApprovalUrl() {
      return state.reviseApprovalUrl;
    },
    set reviseApprovalUrl(v: string | null) {
      state.reviseApprovalUrl = v;
    },
  };
}

function createMockAuth(): AuthAdminLike & {
  usersByEmail: Map<string, string>;
  deletedUids: string[];
  resetLinks: string[];
} {
  const usersByEmail = new Map<string, string>();
  const emailByUid = new Map<string, string>();
  const deletedUids: string[] = [];
  const resetLinks: string[] = [];
  let seq = 1;
  return {
    usersByEmail,
    deletedUids,
    resetLinks,
    async getUserByEmail(email) {
      const uid = usersByEmail.get(email.toLowerCase());
      if (!uid) {
        const err: any = new Error('User not found');
        err.code = 'auth/user-not-found';
        throw err;
      }
      return { uid, email };
    },
    async createUser(props) {
      const uid = `uid_${seq++}`;
      const lower = props.email.toLowerCase();
      usersByEmail.set(lower, uid);
      emailByUid.set(uid, lower);
      return { uid, email: props.email };
    },
    async deleteUser(uid) {
      deletedUids.push(uid);
      const email = emailByUid.get(uid);
      if (email) usersByEmail.delete(email);
      emailByUid.delete(uid);
    },
    async generatePasswordResetLink(email) {
      const link = `https://teamflow-absar.vercel.app/auth/reset?email=${encodeURIComponent(email)}&oob=mock`;
      resetLinks.push(link);
      return link;
    },
  };
}

async function startTestServer(app: any) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

// ── TESTS ────────────────────────────────────────────────────────────────────

test('Plan catalog integrity: canonical prices, limits, Enterprise metadata, legacy growth, and ABSAR internal exemption', () => {
  assert.equal(SAAS_PLANS.length, 6);
  assert.equal(PAID_SAAS_PLANS.length, 5);

  assert.equal(getPlanPriceUsd('free', 'free'), 0);
  assert.equal(getPlanPriceUsd('free', 'monthly'), 0);
  assert.equal(getPlanPriceUsd('free', 'yearly'), 0);
  assert.equal(getPlan('free').maxActiveUsers, FREE_PLAN_MAX_USERS);
  assert.equal(FREE_PLAN_MAX_USERS, 5);

  assert.equal(getPlanPriceUsd('starter', 'monthly'), 19);
  assert.equal(getPlanPriceUsd('starter', 'yearly'), 190);
  assert.equal(getPlan('starter').maxActiveUsers, 20);

  assert.equal(getPlanPriceUsd('basic', 'monthly'), 39);
  assert.equal(getPlanPriceUsd('basic', 'yearly'), 390);
  assert.equal(getPlan('basic').maxActiveUsers, 50);

  assert.equal(getPlanPriceUsd('standard', 'monthly'), 69);
  assert.equal(getPlanPriceUsd('standard', 'yearly'), 690);
  assert.equal(getPlan('standard').maxActiveUsers, 100);
  assert.equal(getPlan('standard').recommended, true);

  assert.equal(getPlanPriceUsd('pro', 'monthly'), 99);
  assert.equal(getPlanPriceUsd('pro', 'yearly'), 990);
  assert.equal(getPlan('pro').maxActiveUsers, 150);

  assert.equal(getPlanPriceUsd('business', 'monthly'), 149);
  assert.equal(getPlanPriceUsd('business', 'yearly'), 1490);
  assert.equal(getPlan('business').maxActiveUsers, 300);

  // Enterprise contact-sales metadata
  assert.equal(ENTERPRISE_PLAN.id, 'enterprise');
  assert.equal(ENTERPRISE_PLAN.priceLabelEn, 'Contact Sales');
  assert.equal(ENTERPRISE_PLAN.usersLabelEn, 'Custom');

  // Legacy growth preserved for existing subscribers
  assert.equal(LEGACY_SAAS_PLANS.growth.isLegacy, true);
  assert.equal(getPlanPriceUsd('growth', 'monthly'), 89);
  assert.equal(getPlanPriceUsd('growth', 'yearly'), 890);
  assert.equal(getPlan('growth').maxActiveUsers, 75);

  // Suggested upgrade ladder
  assert.equal(getSuggestedUpgradePlan('free'), 'starter');
  assert.equal(getSuggestedUpgradePlan('starter'), 'basic');
  assert.equal(getSuggestedUpgradePlan('basic'), 'standard');
  assert.equal(getSuggestedUpgradePlan('growth'), 'standard');
  assert.equal(getSuggestedUpgradePlan('standard'), 'pro');
  assert.equal(getSuggestedUpgradePlan('pro'), 'business');
  assert.equal(getSuggestedUpgradePlan('business'), null);

  const absar = buildAbsarInternalSubscription();
  assert.equal(absar.companyId, INTERNAL_ABSAR_COMPANY_ID);
  assert.equal(absar.status, 'internal');
  assert.equal(absar.isInternal, true);
  assert.equal(absar.maxActiveUsers, INTERNAL_UNLIMITED_SEATS);
  assert.equal(isSubscriptionOperational(absar), true);
  assert.equal(
    isSeatWithinLimit({ currentActiveCount: 5000, delta: 100, maxActiveUsers: 20, isInternal: true }).allowed,
    true
  );
});

test('Seat limit enforcement and downgrade preservation', () => {
  assert.equal(isSeatWithinLimit({ currentActiveCount: 19, delta: 1, maxActiveUsers: 20 }).allowed, true);
  assert.equal(isSeatWithinLimit({ currentActiveCount: 20, delta: 1, maxActiveUsers: 20 }).allowed, false);
  // Downgrade from 75 -> 20 with 30 existing active users blocks adding new users, allows disabling
  assert.equal(isSeatWithinLimit({ currentActiveCount: 30, delta: 1, maxActiveUsers: 20 }).allowed, false);
  assert.equal(isSeatWithinLimit({ currentActiveCount: 30, delta: -1, maxActiveUsers: 20 }).allowed, true);
});

test('Subscription operational access matrix (grace period, cancelled paidThrough, suspended, expired)', () => {
  const now = Date.now();
  const future = new Date(now + 10 * 86_400_000).toISOString();
  const past = new Date(now - 2 * 86_400_000).toISOString();

  assert.equal(isSubscriptionOperational(null, now, 'COMP_X'), false);
  assert.equal(isSubscriptionOperational(null, now, 'ABSAR'), true);
  assert.equal(isSubscriptionOperational({ status: 'active', isInternal: false, paidThrough: future }, now), true);
  assert.equal(isSubscriptionOperational({ status: 'active', isInternal: false, paidThrough: past }, now), false);
  assert.equal(isSubscriptionOperational({ status: 'active', isInternal: false }, now), false);
  assert.equal(isSubscriptionOperational({ status: 'grace_period', isInternal: false, gracePeriodEnd: future }, now), true);
  assert.equal(isSubscriptionOperational({ status: 'grace_period', isInternal: false, gracePeriodEnd: past, paidThrough: future }, now), false);
  assert.equal(isSubscriptionOperational({ status: 'cancelled', isInternal: false, paidThrough: future }, now), true);
  assert.equal(isSubscriptionOperational({ status: 'cancelled', isInternal: false, paidThrough: past }, now), false);
  assert.equal(isSubscriptionOperational({ status: 'suspended', isInternal: false, paidThrough: future }, now), false);
  assert.equal(isSubscriptionOperational({ status: 'expired', isInternal: false, paidThrough: past }, now), false);
  assert.equal(calculatePaidThrough('2026-01-15T00:00:00.000Z', 'monthly').startsWith('2026-02-15'), true);
  assert.equal(calculatePaidThrough('2026-01-15T00:00:00.000Z', 'yearly').startsWith('2027-01-15'), true);
  assert.equal(
    calculateGracePeriodEnd('2026-01-15T00:00:00.000Z', 7).startsWith('2026-01-22'),
    true
  );
});

test('Demo Trading Company end-to-end mocked PayPal flow: checkout -> verify -> webhook -> idempotent provision -> email -> cancel -> failed renewal -> refund', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  const auth = createMockAuth();
  const sentEmails: Array<{ recipients: any[]; subject: string; html: string; text: string }> = [];

  const svc = new SaasService({
    db: db as any,
    paypal: pp.client,
    auth,
    sendEmails: async (p) => {
      sentEmails.push(p);
      return { provider: 'resend', sent: p.recipients.length, failed: 0 };
    },
  });

  // 1. Create checkout intent with TAMPERED client price & limit -> server MUST ignore tampered values!
  const { intent, existingAccountFound } = await svc.createCheckoutIntent({
    companyName: 'Demo Trading Company',
    ownerName: 'Omar Tariq',
    ownerEmail: 'omar@demotrading.test',
    country: 'Saudi Arabia',
    preferredLanguage: 'en',
    planId: 'standard',
    billingInterval: 'monthly',
    acceptedTerms: true,
    acceptedPrivacy: true,
    // Malicious fields ignored:
    ...( { amountUsd: 1, maxActiveUsers: 99999, companyId: 'ABSAR' } as any ),
  });
  assert.equal(existingAccountFound, false);
  assert.equal(intent.amountUsd, 69);
  assert.equal(intent.maxActiveUsers, 100);
  assert.notEqual(intent.proposedCompanyId, 'ABSAR');
  // Company MUST NOT exist before payment!
  assert.equal(db.countDocs('companies'), 0);

  // 2. Create PayPal subscription
  const checkout = await svc.startPayPalCheckout({
    intentId: intent.id,
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  assert.ok(checkout.paypalSubscriptionId.startsWith('I-DEMO'));
  assert.ok(checkout.approvalUrl.startsWith('https://www.sandbox.paypal.com/'));

  // Calling verify BEFORE payment stays pending and creates NO company
  const beforePay = await svc.verifyCheckoutAndProvision({
    intentId: intent.id,
    appOrigin: 'https://teamflow-absar.vercel.app',
    source: 'checkout_return',
  });
  assert.equal(beforePay.status, 'pending_payment');
  assert.equal(db.countDocs('companies'), 0);

  // 3. Simulate PayPal completing initial $69 payment and activating subscription
  const ppSub = pp.subs.get(checkout.paypalSubscriptionId)!;
  ppSub.status = 'ACTIVE';
  ppSub.billing_info = {
    next_billing_time: calculatePaidThrough(new Date(), 'monthly'),
    last_payment: { time: new Date().toISOString(), amount: { currency_code: 'USD', value: '69.00' } },
  };
  pp.txs.set(checkout.paypalSubscriptionId, [
    {
      id: 'SALE-INIT-001',
      status: 'COMPLETED',
      time: new Date().toISOString(),
      amount_with_breakdown: { gross_amount: { currency_code: 'USD', value: '69.00' } },
    },
  ]);

  // 4. Reject invalid webhook signature
  pp.signatureValid = false;
  await assert.rejects(
    () =>
      svc.handlePayPalWebhook({
        headers: {},
        event: {
          id: 'EVT-BAD-SIG',
          event_type: 'BILLING.SUBSCRIPTION.ACTIVATED',
          resource: { id: checkout.paypalSubscriptionId, custom_id: intent.id },
        },
        appOrigin: 'https://teamflow-absar.vercel.app',
      }),
    /Invalid PayPal webhook signature/
  );
  assert.equal(db.countDocs('companies'), 0);

  // 5. Accept valid signed activation webhook -> idempotently provisions workspace
  pp.signatureValid = true;
  const wh1 = await svc.handlePayPalWebhook({
    headers: { 'paypal-transmission-id': 'tx1' },
    event: {
      id: 'EVT-ACT-001',
      event_type: 'BILLING.SUBSCRIPTION.ACTIVATED',
      resource: { id: checkout.paypalSubscriptionId, custom_id: intent.id },
    },
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  assert.equal(wh1.ok, true);
  assert.equal(db.countDocs('companies'), 1);
  assert.equal(db.countDocs('subscriptions'), 1);
  assert.equal(db.countDocs('users'), 1);
  assert.equal(db.countDocs('employee_private'), 1);
  assert.equal(db.countDocs('billing_transactions'), 1);

  // Password setup link sent — NEVER plaintext password!
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].recipients[0].email, 'omar@demotrading.test');
  assert.ok(sentEmails[0].html.includes('Set Your Password'));
  assert.ok(!sentEmails[0].text.toLowerCase().includes('temporary password'));

  // 6. Duplicate webhook delivery ignored safely (no duplicate company or email!)
  const whDup = await svc.handlePayPalWebhook({
    headers: { 'paypal-transmission-id': 'tx1' },
    event: {
      id: 'EVT-ACT-001',
      event_type: 'BILLING.SUBSCRIPTION.ACTIVATED',
      resource: { id: checkout.paypalSubscriptionId, custom_id: intent.id },
    },
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  assert.equal(whDup.duplicate, true);
  assert.equal(db.countDocs('companies'), 1);
  assert.equal(sentEmails.length, 1);

  // Locate provisioned companyId
  const verifyAgain = await svc.verifyCheckoutAndProvision({
    intentId: intent.id,
    appOrigin: 'https://teamflow-absar.vercel.app',
    source: 'checkout_return',
  });
  assert.equal(verifyAgain.status, 'provisioned');
  const companyId = verifyAgain.companyId!;
  const subAfterProvision = db.getDocData('subscriptions', companyId)!;
  assert.equal(subAfterProvision.maxActiveUsers, 100);
  assert.equal(subAfterProvision.planId, 'standard');

  // 7. Plan change requiring buyer approval keeps old limit until approved!
  pp.reviseApprovalUrl = 'https://www.sandbox.paypal.com/webapps/billing/revise-approve';
  const planReq = await svc.changeCompanyPlan({
    companyId,
    newPlanId: 'business',
    newBillingInterval: 'yearly',
    appOrigin: 'https://teamflow-absar.vercel.app',
    actorUid: subAfterProvision.ownerUid,
  });
  assert.equal(planReq.requiresApproval, true);
  assert.equal(db.getDocData('subscriptions', companyId)!.maxActiveUsers, 100);
  assert.equal(db.getDocData('subscriptions', companyId)!.pendingPlanId, 'business');

  // 8. Cancel keeps paid access through paidThrough
  const cancelled = await svc.cancelCompanySubscription({
    companyId,
    reason: 'Testing cancel flow',
    actorUid: subAfterProvision.ownerUid,
  });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(isSubscriptionOperational(db.getDocData('subscriptions', companyId) as any), true);

  // 9. Failed renewal triggers grace_period + email alert
  await svc.handlePayPalWebhook({
    headers: {},
    event: {
      id: 'EVT-FAIL-001',
      event_type: 'BILLING.SUBSCRIPTION.PAYMENT.FAILED',
      resource: { id: 'SALE-FAIL-1', billing_agreement_id: checkout.paypalSubscriptionId },
    },
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  assert.equal(db.getDocData('subscriptions', companyId)!.status, 'grace_period');

  // 10. Refund suspends entitlement and records audit + refund transaction
  await svc.handlePayPalWebhook({
    headers: {},
    event: {
      id: 'EVT-REF-001',
      event_type: 'PAYMENT.SALE.REFUNDED',
      resource: { id: 'SALE-REF-1', billing_agreement_id: checkout.paypalSubscriptionId, amount: { total: '69.00' } },
    },
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  assert.equal(db.getDocData('subscriptions', companyId)!.status, 'suspended');
  assert.equal(db.getDocData('billing_transactions', 'tx_rev_SALE-REF-1')!.type, 'refund');
});

test('Existing Firebase Auth email detection prevents duplicate Auth account creation', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  const auth = createMockAuth();
  auth.usersByEmail.set('existing@company.test', 'uid_existing_99');

  const svc = new SaasService({
    db: db as any,
    paypal: pp.client,
    auth,
    sendEmails: async () => ({ provider: 'none', sent: 0, failed: 0 }),
  });

  const { intent, existingAccountFound } = await svc.createCheckoutIntent({
    companyName: 'Second Branch Co',
    ownerName: 'Existing Owner',
    ownerEmail: 'existing@company.test',
    country: 'UAE',
    planId: 'starter',
    billingInterval: 'monthly',
    acceptedTerms: true,
    acceptedPrivacy: true,
  });
  assert.equal(existingAccountFound, true);
  assert.equal(intent.requiresLoginToLink, true);
  assert.equal(intent.existingAuthUid, 'uid_existing_99');

  // Anonymous attempt to start PayPal checkout for existing account MUST be blocked
  await assert.rejects(
    () =>
      svc.startPayPalCheckout({
        intentId: intent.id,
        appOrigin: 'https://teamflow-absar.vercel.app',
        authenticatedUid: null,
      }),
    /already exists/
  );

  // Verified signed-in owner succeeds
  const started = await svc.startPayPalCheckout({
    intentId: intent.id,
    appOrigin: 'https://teamflow-absar.vercel.app',
    authenticatedUid: 'uid_existing_99',
  });
  assert.ok(started.approvalUrl.startsWith('https://www.sandbox.paypal.com/'));
});

test('Provisioning failure retains paid intent and retry completes safely without duplicates', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  let failAuthOnce = true;
  const auth: AuthAdminLike = {
    async getUserByEmail() {
      const err: any = new Error('not found');
      err.code = 'auth/user-not-found';
      throw err;
    },
    async createUser(props) {
      if (failAuthOnce) {
        failAuthOnce = false;
        throw new Error('Transient Firebase Auth outage');
      }
      return { uid: 'uid_retry_ok', email: props.email };
    },
    async generatePasswordResetLink() {
      return 'https://teamflow-absar.vercel.app/reset';
    },
  };

  const svc = new SaasService({
    db: db as any,
    paypal: pp.client,
    auth,
    sendEmails: async () => ({ provider: 'none', sent: 0, failed: 0 }),
  });

  const { intent } = await svc.createCheckoutIntent({
    companyName: 'Retry Test Co',
    ownerName: 'Sara Ali',
    ownerEmail: 'sara@retry.test',
    country: 'KSA',
    planId: 'business',
    billingInterval: 'yearly',
    acceptedTerms: true,
    acceptedPrivacy: true,
  });
  const started = await svc.startPayPalCheckout({
    intentId: intent.id,
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  const ppSub = pp.subs.get(started.paypalSubscriptionId)!;
  ppSub.status = 'ACTIVE';
  ppSub.billing_info = {
    next_billing_time: calculatePaidThrough(new Date(), 'yearly'),
    last_payment: { time: new Date().toISOString(), amount: { value: '1490.00' } },
  };
  pp.txs.set(started.paypalSubscriptionId, [
    {
      id: 'SALE-RETRY-1',
      status: 'COMPLETED',
      time: new Date().toISOString(),
      amount_with_breakdown: { gross_amount: { currency_code: 'USD', value: '1490.00' } },
    },
  ]);

  const firstAttempt = await svc.verifyCheckoutAndProvision({
    intentId: intent.id,
    appOrigin: 'https://teamflow-absar.vercel.app',
    source: 'checkout_return',
  });
  assert.equal(firstAttempt.status, 'retry_pending');
  assert.equal(db.getDocData('checkout_intents', intent.id)!.status, 'paid_verified');

  const retryAttempt = await svc.verifyCheckoutAndProvision({
    intentId: intent.id,
    appOrigin: 'https://teamflow-absar.vercel.app',
    source: 'platform_retry',
    actorUid: 'platform_owner_1',
    actorType: 'platform_owner',
  });
  assert.equal(retryAttempt.status, 'provisioned');
  assert.equal(db.countDocs('companies'), 1);
});

test('HTTP authorization: platform owner routes reject employees/admins (403) and isolate cross-company billing', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  const auth = createMockAuth();

  // Seed ABSAR (internal), Company A, Company B, and 3 users
  db.seed('companies', 'ABSAR', { id: 'ABSAR', name: 'Absar Alomran Co.', ownerId: 'owner_absar' });
  db.seed('companies', 'COMP_A', { id: 'COMP_A', name: 'Company A', ownerId: 'admin_a' });
  db.seed('companies', 'COMP_B', { id: 'COMP_B', name: 'Company B', ownerId: 'admin_b' });
  db.seed('subscriptions', 'COMP_A', {
    companyId: 'COMP_A',
    companyName: 'Company A',
    ownerUid: 'admin_a',
    ownerEmail: 'a@test.com',
    planId: 'starter',
    billingInterval: 'monthly',
    status: 'active',
    isInternal: false,
    maxActiveUsers: 2,
    priceUsd: 39,
    currency: 'USD',
    paidThrough: new Date(Date.now() + 20 * 86_400_000).toISOString(),
  });
  db.seed('users', 'emp_a', { companyId: 'COMP_A', role: 'employee', activationStatus: 'active' });
  db.seed('users', 'admin_a', { companyId: 'COMP_A', role: 'admin', activationStatus: 'active' });
  db.seed('users', 'owner_platform', { companyId: 'ABSAR', role: 'admin', activationStatus: 'active' });

  const tokens: Record<string, any> = {
    'tok-emp': { uid: 'emp_a', email: 'emp@a.test', email_verified: true },
    'tok-admin-a': { uid: 'admin_a', email: 'admin@a.test', email_verified: true },
    'tok-platform': { uid: 'owner_platform', email: 'platform@teamflow.test', email_verified: true, platformOwner: true },
  };

  const app = await createApp({
    includeFrontend: false,
    firestoreDb: db as any,
    paypalClient: pp.client,
    authAdmin: auth,
    tokenVerifier: async (t) => {
      if (!tokens[t]) throw new Error('bad token');
      return tokens[t];
    },
    platformOwnerUids: new Set(['owner_platform']),
  });

  const srv = await startTestServer(app);
  try {
    // 1. Unauthenticated -> 401
    const unauth = await fetch(`${srv.url}/api/billing/subscription`);
    assert.equal(unauth.status, 401);

    // 2. Employee cannot read company billing -> 403
    const empBill = await fetch(`${srv.url}/api/billing/subscription`, {
      headers: { Authorization: 'Bearer tok-emp' },
    });
    assert.equal(empBill.status, 403);

    // 3. Company A admin CANNOT read Company B billing -> 403
    const crossComp = await fetch(`${srv.url}/api/billing/subscription?companyId=COMP_B`, {
      headers: { Authorization: 'Bearer tok-admin-a' },
    });
    assert.equal(crossComp.status, 403);

    // 4. Company A admin CAN read Company A billing and sees 2/2 seats full!
    const ownSeat = await fetch(`${srv.url}/api/billing/check-seat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-admin-a' },
      body: JSON.stringify({ companyId: 'COMP_A', delta: 1 }),
    });
    assert.equal(ownSeat.status, 200);
    const seatJson = (await ownSeat.json()) as any;
    assert.equal(seatJson.allowed, false);
    assert.equal(seatJson.activeUserCount, 2);
    assert.equal(seatJson.maxActiveUsers, 2);

    // 5. Regular employee and Company A admin CANNOT access platform-owner console -> 403
    const empPlat = await fetch(`${srv.url}/api/platform/overview`, {
      headers: { Authorization: 'Bearer tok-emp' },
    });
    assert.equal(empPlat.status, 403);

    const adminPlat = await fetch(`${srv.url}/api/platform/overview`, {
      headers: { Authorization: 'Bearer tok-admin-a' },
    });
    assert.equal(adminPlat.status, 403);

    // 6. Platform owner CAN access overview and seed ABSAR internal entitlement
    const ownerPlat = await fetch(`${srv.url}/api/platform/overview`, {
      headers: { Authorization: 'Bearer tok-platform' },
    });
    assert.equal(ownerPlat.status, 200);
    const overview = (await ownerPlat.json()) as any;
    assert.equal(overview.metrics.totalCompanies, 3);
    assert.equal(overview.metrics.estimatedMrrUsd, 39);

    const absarSeed = await fetch(`${srv.url}/api/platform/seed-absar-internal`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-platform' },
    });
    assert.equal(absarSeed.status, 200);
    assert.equal(db.getDocData('subscriptions', 'ABSAR')!.status, 'internal');
    assert.equal(db.getDocData('subscriptions', 'ABSAR')!.isInternal, true);
  } finally {
    await srv.close();
  }
});

test('Webhook retry recovery, concurrency lease lock, abandoned lease reclaim, and out-of-order protection', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  const auth = createMockAuth();

  let currentNow = new Date('2026-06-01T12:00:00.000Z');
  const svc = new SaasService({
    db: db as any,
    paypal: pp.client,
    auth,
    sendEmails: async () => ({ provider: 'resend', sent: 1, failed: 0 }),
    now: () => currentNow,
  });

  // Provision initial company paid through 2026-07-01
  db.seed('companies', 'ACME', { id: 'ACME', name: 'Acme Corp', ownerId: 'u_owner', preferredLanguage: 'en' });
  db.seed('subscriptions', 'ACME', {
    companyId: 'ACME',
    companyName: 'Acme Corp',
    ownerUid: 'u_owner',
    ownerEmail: 'owner@acme.test',
    planId: 'starter',
    billingInterval: 'monthly',
    status: 'active',
    isInternal: false,
    maxActiveUsers: 20,
    priceUsd: 39,
    currency: 'USD',
    paypalSubscriptionId: 'I-ACME-1',
    paidThrough: '2026-07-01T12:00:00.000Z',
    lastPaymentAt: '2026-06-01T12:00:00.000Z',
    lastPaymentEventTime: '2026-06-01T12:00:00.000Z',
  });

  // 1. Failed first attempt -> marks processingStatus='failed' (NOT permanently blocking retries!)
  const realRunTx = db.runTransaction.bind(db);
  let txCallCount = 0;
  (db as any).runTransaction = async (fn: any) => {
    txCallCount += 1;
    // Call #1 is the durable claim transaction; call #2 is the renewal state transaction inside try/catch.
    if (txCallCount === 2) {
      (db as any).runTransaction = realRunTx;
      throw new Error('Transient Firestore outage during renewal');
    }
    return realRunTx(fn);
  };

  await assert.rejects(
    () =>
      svc.handlePayPalWebhook({
        headers: {},
        event: {
          id: 'EVT-RETRY-SALE',
          create_time: '2026-07-01T12:00:00.000Z',
          event_type: 'PAYMENT.SALE.COMPLETED',
          resource: {
            id: 'SALE-RETRY-001',
            billing_agreement_id: 'I-ACME-1',
            create_time: '2026-07-01T12:00:00.000Z',
            amount: { total: '39.00', currency: 'USD' },
          },
        },
        appOrigin: 'https://teamflow-absar.vercel.app',
      }),
    /Transient Firestore outage/
  );
  assert.equal(db.getDocData('paypal_webhook_events', 'EVT-RETRY-SALE')!.processingStatus, 'failed');

  // 2. PayPal retry succeeds and marks 'processed' with attemptCount=2
  const retryRes = await svc.handlePayPalWebhook({
    headers: {},
    event: {
      id: 'EVT-RETRY-SALE',
      create_time: '2026-07-01T12:00:00.000Z',
      event_type: 'PAYMENT.SALE.COMPLETED',
      resource: {
        id: 'SALE-RETRY-001',
        billing_agreement_id: 'I-ACME-1',
        create_time: '2026-07-01T12:00:00.000Z',
        amount: { total: '39.00', currency: 'USD' },
      },
    },
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  assert.equal(retryRes.retried, true);
  assert.equal(db.getDocData('paypal_webhook_events', 'EVT-RETRY-SALE')!.processingStatus, 'processed');
  assert.equal(db.getDocData('paypal_webhook_events', 'EVT-RETRY-SALE')!.attemptCount, 2);
  assert.equal(db.getDocData('subscriptions', 'ACME')!.paidThrough, '2026-08-01T12:00:00.000Z');
  assert.ok(db.getDocData('subscriptions', 'ACME')!.paidThroughTs);

  // 3. Active processing lease prevents concurrent double execution
  db.seed('paypal_webhook_events', 'EVT-CONCUR', {
    eventId: 'EVT-CONCUR',
    eventType: 'PAYMENT.SALE.COMPLETED',
    signatureVerified: true,
    processingStatus: 'processing',
    attemptCount: 1,
    leaseExpiresAt: new Date(currentNow.getTime() + 4 * 60_000).toISOString(),
    receivedAt: currentNow.toISOString(),
  });
  const blockedConcurrent = await svc.handlePayPalWebhook({
    headers: {},
    event: {
      id: 'EVT-CONCUR',
      event_type: 'PAYMENT.SALE.COMPLETED',
      resource: { id: 'SALE-C', billing_agreement_id: 'I-ACME-1' },
    },
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  assert.equal(blockedConcurrent.inProgress, true);

  // 4. Expired/abandoned lease IS reclaimed safely
  currentNow = new Date('2026-06-01T12:10:00.000Z');
  const reclaimed = await svc.handlePayPalWebhook({
    headers: {},
    event: {
      id: 'EVT-CONCUR',
      create_time: '2026-06-01T12:00:00.000Z',
      event_type: 'PAYMENT.SALE.COMPLETED',
      resource: {
        id: 'SALE-OLD-001',
        billing_agreement_id: 'I-ACME-1',
        create_time: '2026-05-01T12:00:00.000Z',
        amount: { total: '39.00', currency: 'USD' },
      },
    },
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  assert.equal(reclaimed.retried, true);
  assert.equal(db.getDocData('paypal_webhook_events', 'EVT-CONCUR')!.processingStatus, 'processed');

  // 5. Out-of-order OLDER renewal MUST NOT shorten paidThrough (stays 2026-08-01!)
  assert.equal(db.getDocData('subscriptions', 'ACME')!.paidThrough, '2026-08-01T12:00:00.000Z');
  assert.equal(db.getDocData('billing_transactions', 'tx_SALE-OLD-001')!.status, 'completed');

  // 6. Out-of-order STALE payment failure & suspension older than 2026-07-01 are ignored safely
  const staleFail = await svc.handlePayPalWebhook({
    headers: {},
    event: {
      id: 'EVT-STALE-FAIL',
      create_time: '2026-06-15T12:00:00.000Z',
      event_type: 'BILLING.SUBSCRIPTION.PAYMENT.FAILED',
      resource: { id: 'SALE-STALE-F', billing_agreement_id: 'I-ACME-1', create_time: '2026-06-15T12:00:00.000Z' },
    },
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  assert.equal(staleFail.ignored, true);
  assert.equal(db.getDocData('subscriptions', 'ACME')!.status, 'active');

  const staleSusp = await svc.handlePayPalWebhook({
    headers: {},
    event: {
      id: 'EVT-STALE-SUSP',
      create_time: '2026-06-20T12:00:00.000Z',
      event_type: 'BILLING.SUBSCRIPTION.SUSPENDED',
      resource: { id: 'I-ACME-1' },
    },
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  assert.equal(staleSusp.ignored, true);
  assert.equal(db.getDocData('subscriptions', 'ACME')!.status, 'active');
});

test('Automated subscription expiration sync & missing subscription denial (ABSAR preserved)', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  const auth = createMockAuth();
  const now = new Date('2026-06-10T00:00:00.000Z');

  const svc = new SaasService({
    db: db as any,
    paypal: pp.client,
    auth,
    sendEmails: async () => ({ provider: 'none', sent: 0, failed: 0 }),
    now: () => now,
  });

  db.seed('companies', 'GRACE_EXP', { id: 'GRACE_EXP', name: 'Grace Exp Co', subscriptionStatus: 'grace_period' });
  db.seed('subscriptions', 'GRACE_EXP', {
    companyId: 'GRACE_EXP',
    status: 'grace_period',
    isInternal: false,
    maxActiveUsers: 20,
    gracePeriodEnd: '2026-06-05T00:00:00.000Z',
  });

  db.seed('companies', 'CANCEL_EXP', { id: 'CANCEL_EXP', name: 'Cancel Exp Co', subscriptionStatus: 'cancelled' });
  db.seed('subscriptions', 'CANCEL_EXP', {
    companyId: 'CANCEL_EXP',
    status: 'cancelled',
    isInternal: false,
    maxActiveUsers: 20,
    paidThrough: '2026-06-01T00:00:00.000Z',
  });

  db.seed('companies', 'MISSING_SUB', { id: 'MISSING_SUB', name: 'Free Loader Co' });

  const graceSummary = await svc.getCompanyBillingSummary('GRACE_EXP');
  assert.equal(graceSummary.subscription!.status, 'suspended');
  assert.equal(db.getDocData('companies', 'GRACE_EXP')!.subscriptionStatus, 'suspended');

  const cancelSummary = await svc.getCompanyBillingSummary('CANCEL_EXP');
  assert.equal(cancelSummary.subscription!.status, 'expired');
  assert.equal(db.getDocData('companies', 'CANCEL_EXP')!.subscriptionStatus, 'expired');

  // Missing commercial subscription MUST NOT grant access
  const missingSeat = await svc.checkSeatAvailability('MISSING_SUB', 1);
  assert.equal(missingSeat.operational, false);
  assert.equal(missingSeat.allowed, false);

  // ABSAR stays internal and operational
  const absarSeat = await svc.checkSeatAvailability('ABSAR', 100);
  assert.equal(absarSeat.isInternal, true);
  assert.equal(absarSeat.allowed, true);
});

test('Atomic server-authoritative concurrent seat enforcement (create, activate, reactivate, HTTP auth)', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  const auth = createMockAuth();

  db.seed('companies', 'SEATCO', { id: 'SEATCO', name: 'Seat Co', ownerId: 'admin_seat', employeeCount: 1, activeUserCount: 1 });
  db.seed('subscriptions', 'SEATCO', {
    companyId: 'SEATCO',
    companyName: 'Seat Co',
    ownerUid: 'admin_seat',
    ownerEmail: 'admin@seat.test',
    planId: 'starter',
    billingInterval: 'monthly',
    status: 'active',
    isInternal: false,
    maxActiveUsers: 3,
    reservedSeats: 0,
    paidThrough: new Date(Date.now() + 20 * 86_400_000).toISOString(),
  });
  db.seed('users', 'admin_seat', { companyId: 'SEATCO', role: 'admin', activationStatus: 'active', disabled: false, email: 'admin@seat.test' });

  const svc = new SaasService({
    db: db as any,
    paypal: pp.client,
    auth,
    sendEmails: async () => ({ provider: 'resend', sent: 1, failed: 0 }),
  });

  // 1. Fire 3 concurrent creates when only 2 seats remain -> EXACTLY 2 succeed, 1 fails with SEAT_LIMIT_REACHED
  const results = await Promise.allSettled([
    svc.adminCreateCompanyUser({
      companyId: 'SEATCO',
      actorUid: 'admin_seat',
      userData: { email: 'e1@seat.test', name: 'Emp 1', role: 'employee' },
      appOrigin: 'https://teamflow-absar.vercel.app',
    }),
    svc.adminCreateCompanyUser({
      companyId: 'SEATCO',
      actorUid: 'admin_seat',
      userData: { email: 'e2@seat.test', name: 'Emp 2', role: 'employee' },
      appOrigin: 'https://teamflow-absar.vercel.app',
    }),
    svc.adminCreateCompanyUser({
      companyId: 'SEATCO',
      actorUid: 'admin_seat',
      userData: { email: 'e3@seat.test', name: 'Emp 3', role: 'employee' },
      appOrigin: 'https://teamflow-absar.vercel.app',
    }),
  ]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
  assert.equal(fulfilled.length, 2);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.code, 'SEAT_LIMIT_REACHED');
  assert.equal(db.getDocData('subscriptions', 'SEATCO')!.reservedSeats, 0);
  assert.equal(await svc.countCompanyActiveUsers('SEATCO'), 3);

  // 2. Deactivate 1 active user -> add 2 pending users -> concurrently activate both -> EXACTLY 1 succeeds!
  const createdUid = (fulfilled[0] as PromiseFulfilledResult<any>).value.uid;
  await svc.adminSetCompanyUserStatus({
    companyId: 'SEATCO',
    targetUserId: createdUid,
    actorUid: 'admin_seat',
    disabled: true,
    activationStatus: 'suspended',
  });
  db.seed('users', 'pend_1', { companyId: 'SEATCO', role: 'employee', activationStatus: 'pending', disabled: true, email: 'p1@seat.test' });
  db.seed('users', 'pend_2', { companyId: 'SEATCO', role: 'employee', activationStatus: 'pending', disabled: true, email: 'p2@seat.test' });

  const actResults = await Promise.allSettled([
    svc.adminSetCompanyUserStatus({ companyId: 'SEATCO', targetUserId: 'pend_1', actorUid: 'admin_seat', disabled: false, activationStatus: 'active' }),
    svc.adminSetCompanyUserStatus({ companyId: 'SEATCO', targetUserId: 'pend_2', actorUid: 'admin_seat', disabled: false, activationStatus: 'active' }),
  ]);
  assert.equal(actResults.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((actResults.filter((r) => r.status === 'rejected')[0] as PromiseRejectedResult).reason.code, 'SEAT_LIMIT_REACHED');
  assert.equal(await svc.countCompanyActiveUsers('SEATCO'), 3);

  // 3. HTTP route authorization check for /api/billing/user-create & /api/billing/user-activate
  db.seed('users', 'emp_seat', { companyId: 'SEATCO', role: 'employee', activationStatus: 'active', disabled: false });
  const app = await createApp({
    includeFrontend: false,
    firestoreDb: db as any,
    paypalClient: pp.client,
    authAdmin: auth,
    tokenVerifier: async (t) => {
      if (t === 'tok-emp') return { uid: 'emp_seat', email: 'emp@seat.test', email_verified: true } as any;
      if (t === 'tok-admin') return { uid: 'admin_seat', email: 'admin@seat.test', email_verified: true } as any;
      throw new Error('bad token');
    },
  });
  const srv = await startTestServer(app);
  try {
    const empAttempt = await fetch(`${srv.url}/api/billing/user-create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-emp' },
      body: JSON.stringify({ companyId: 'SEATCO', userData: { email: 'rogue@seat.test', name: 'Rogue' } }),
    });
    assert.equal(empAttempt.status, 403);

    const fullAttempt = await fetch(`${srv.url}/api/billing/user-create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ companyId: 'SEATCO', userData: { email: 'extra@seat.test', name: 'Extra' } }),
    });
    assert.equal(fullAttempt.status, 403);
    assert.equal(((await fullAttempt.json()) as any).code, 'SEAT_LIMIT_REACHED');
  } finally {
    await srv.close();
  }
});

test('Strict initial payment verification rejects missing/bad custom_id, plan mismatch, no tx, non-USD, zero/short amounts, and handles transient tx API failure', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  const auth = createMockAuth();

  const svc = new SaasService({
    db: db as any,
    paypal: pp.client,
    auth,
    sendEmails: async () => ({ provider: 'none', sent: 0, failed: 0 }),
  });

  const { intent } = await svc.createCheckoutIntent({
    companyName: 'Strict Pay Co',
    ownerName: 'Nadia',
    ownerEmail: 'nadia@strict.test',
    country: 'KSA',
    planId: 'standard', // $69/mo
    billingInterval: 'monthly',
    acceptedTerms: true,
    acceptedPrivacy: true,
  });
  const started = await svc.startPayPalCheckout({
    intentId: intent.id,
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  const sub = pp.subs.get(started.paypalSubscriptionId)!;
  sub.status = 'ACTIVE';
  sub.billing_info = {
    next_billing_time: calculatePaidThrough(new Date(), 'monthly'),
    last_payment: { time: new Date().toISOString(), amount: { currency_code: 'USD', value: '69.00' } },
  };

  // 1. Missing custom_id -> blocked
  const origCustomId = sub.custom_id;
  sub.custom_id = undefined;
  await assert.rejects(
    () => svc.verifyCheckoutAndProvision({ intentId: intent.id, appOrigin: 'https://teamflow-absar.vercel.app', source: 'checkout_return' }),
    /ownership verification failed/
  );
  // Mismatched custom_id -> blocked
  sub.custom_id = 'ci_other_intent';
  await assert.rejects(
    () => svc.verifyCheckoutAndProvision({ intentId: intent.id, appOrigin: 'https://teamflow-absar.vercel.app', source: 'checkout_return' }),
    /ownership verification failed/
  );
  sub.custom_id = origCustomId;

  // 2. ACTIVE with NO completed transaction (even though last_payment is set!) -> stays pending_payment, NO company created!
  pp.txs.set(started.paypalSubscriptionId, []);
  const noTx = await svc.verifyCheckoutAndProvision({ intentId: intent.id, appOrigin: 'https://teamflow-absar.vercel.app', source: 'checkout_return' });
  assert.equal(noTx.status, 'pending_payment');
  assert.equal(db.countDocs('companies'), 0);

  // 3. Non-USD currency -> blocked
  pp.txs.set(started.paypalSubscriptionId, [
    { id: 'T-EUR', status: 'COMPLETED', time: new Date().toISOString(), amount_with_breakdown: { gross_amount: { currency_code: 'EUR', value: '69.00' } } },
  ]);
  await assert.rejects(
    () => svc.verifyCheckoutAndProvision({ intentId: intent.id, appOrigin: 'https://teamflow-absar.vercel.app', source: 'checkout_return' }),
    /currency must be USD/
  );

  // 4. Zero amount -> blocked
  pp.txs.set(started.paypalSubscriptionId, [
    { id: 'T-ZERO', status: 'COMPLETED', time: new Date().toISOString(), amount_with_breakdown: { gross_amount: { currency_code: 'USD', value: '0.00' } } },
  ]);
  await assert.rejects(
    () => svc.verifyCheckoutAndProvision({ intentId: intent.id, appOrigin: 'https://teamflow-absar.vercel.app', source: 'checkout_return' }),
    /missing, zero, or less/
  );

  // 5. Short amount ($68 vs $69) -> blocked
  pp.txs.set(started.paypalSubscriptionId, [
    { id: 'T-SHORT', status: 'COMPLETED', time: new Date().toISOString(), amount_with_breakdown: { gross_amount: { currency_code: 'USD', value: '68.00' } } },
  ]);
  await assert.rejects(
    () => svc.verifyCheckoutAndProvision({ intentId: intent.id, appOrigin: 'https://teamflow-absar.vercel.app', source: 'checkout_return' }),
    /missing, zero, or less/
  );

  // 6. Temporary PayPal transaction API error -> retry_pending (no company created, not permanently failed)
  const origGetTxs = pp.client.getSubscriptionTransactions;
  pp.client.getSubscriptionTransactions = async () => {
    throw new Error('PayPal 503');
  };
  const transient = await svc.verifyCheckoutAndProvision({ intentId: intent.id, appOrigin: 'https://teamflow-absar.vercel.app', source: 'checkout_return' });
  assert.equal(transient.status, 'retry_pending');
  assert.equal(db.countDocs('companies'), 0);
  pp.client.getSubscriptionTransactions = origGetTxs;

  // 7. Valid COMPLETED USD $69.00 transaction -> provisions workspace cleanly!
  pp.txs.set(started.paypalSubscriptionId, [
    { id: 'T-OK-69', status: 'COMPLETED', time: new Date().toISOString(), amount_with_breakdown: { gross_amount: { currency_code: 'USD', value: '69.00' } } },
  ]);
  const ok = await svc.verifyCheckoutAndProvision({ intentId: intent.id, appOrigin: 'https://teamflow-absar.vercel.app', source: 'checkout_return' });
  assert.equal(ok.status, 'provisioned');
  assert.equal(db.countDocs('companies'), 1);
});

test('Company ID normalization resolves hyphenless input without renaming stored IDs', () => {
  assert.equal(canonicalCompanyCodeKey('TFCO-DH06UW'), 'TFCODH06UW');
  assert.equal(canonicalCompanyCodeKey('tfco-dh06uw'), 'TFCODH06UW');
  assert.equal(canonicalCompanyCodeKey('TFCODH06UW'), 'TFCODH06UW');
  assert.equal(
    resolveMatchingCompanyId('TFCODH06UW', ['ABSAR', 'TFCO-DH06UW']),
    'TFCO-DH06UW'
  );
  assert.equal(
    resolveMatchingCompanyId('tfco_dh06uw', ['TFCO-DH06UW']),
    'TFCO-DH06UW'
  );
  assert.equal(resolveMatchingCompanyId('OTHER-9999', ['ABSAR', 'TFCO-DH06UW']), null);
});

test('provisionVerifiedIntent creates complete isolated workspace including membership, settings, and default workflows', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  const mockAuth = createMockAuth();
  const sentEmails: any[] = [];
  const svc = new SaasService({
    db: db as any,
    paypal: pp.client,
    auth: mockAuth,
    sendEmails: async (p) => {
      sentEmails.push(p);
      return { provider: 'resend', sent: p.recipients.length, failed: 0 };
    },
  });

  // Track password passed to Auth.createUser (MUST never appear in Firestore!)
  let receivedAuthPassword: string | undefined;
  const origCreate = mockAuth.createUser;
  mockAuth.createUser = async (props) => {
    receivedAuthPassword = props.password;
    return origCreate(props);
  };

  const created = await svc.createCheckoutIntent({
    companyName: 'Alpha Build Co',
    ownerName: 'Omar Owner',
    ownerEmail: 'omar@alphabuild.test',
    password: 'StrongPassword!123',
    country: 'Saudi Arabia',
    preferredLanguage: 'en',
    planId: 'starter',
    billingInterval: 'monthly',
    acceptedTerms: true,
    acceptedPrivacy: true,
  });

  assert.equal(created.authAccountCreated, true);
  assert.equal(created.existingAccountFound, false);
  assert.equal(receivedAuthPassword, 'StrongPassword!123');

  // Verify NO plaintext password exists anywhere in checkout_intents or audit logs
  const storedIntentJson = JSON.stringify(db.getDocData('checkout_intents', created.intent.id));
  assert.equal(storedIntentJson.includes('StrongPassword!123'), false);
  assert.equal(storedIntentJson.includes('"password"'), false);

  const started = await svc.startPayPalCheckout({
    intentId: created.intent.id,
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  const sub = pp.subs.get(started.paypalSubscriptionId)!;
  sub.status = 'ACTIVE';
  pp.txs.set(started.paypalSubscriptionId, [
    {
      id: 'TX-ALPHA-1',
      status: 'COMPLETED',
      time: new Date().toISOString(),
      amount_with_breakdown: { gross_amount: { currency_code: 'USD', value: '19.00' } },
    },
  ]);

  const prov = await svc.verifyCheckoutAndProvision({
    intentId: created.intent.id,
    appOrigin: 'https://teamflow-absar.vercel.app',
    source: 'checkout_return',
  });
  assert.equal(prov.status, 'provisioned');
  const cid = prov.companyId!;
  const ownerUid = db.getDocData('companies', cid)!.ownerId;

  // Verify EVERY required collection was provisioned
  const membership = db.getDocData('company_memberships', getCompanyMembershipDocId(cid, ownerUid));
  assert.equal(membership?.companyId, cid);
  assert.equal(membership?.userId, ownerUid);
  assert.equal(membership?.role, 'admin');
  assert.equal(membership?.status, 'active');
  assert.equal(membership?.isOwner, true);

  const settings = db.getDocData('settings', `config_${cid}`);
  assert.equal(settings?.companyId, cid);
  assert.equal(settings?.standardHours, 240);

  const wfSnap = await (db as any).collection('approval_workflows').where('companyId', '==', cid).get();
  assert.equal(wfSnap.size, 4);

  const priv = db.getDocData('employee_private', ownerUid);
  assert.equal(priv?.companyId, cid);
  assert.equal(priv?.userId, ownerUid);

  // Welcome email sent, NO password-reset link needed because password was set during checkout
  assert.equal(sentEmails.length, 1);
  assert.equal(mockAuth.resetLinks.length, 0);
});

test('Existing Company A employee buying Company B gets admin ONLY in Company B (no privilege escalation)', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  const mockAuth = createMockAuth();
  mockAuth.usersByEmail.set('emp-a@company-a.test', 'uid_emp_a');
  db.seed('companies', 'COMPA', { id: 'COMPA', name: 'Company A', ownerId: 'uid_owner_a' });
  db.seed('users', 'uid_emp_a', {
    email: 'emp-a@company-a.test',
    name: 'Employee A',
    companyId: 'COMPA',
    company: 'Company A',
    role: 'employee',
    disabled: false,
    activationStatus: 'active',
    allowedCompanies: ['COMPA'],
  });
  db.seed('employee_private', 'uid_emp_a', {
    userId: 'uid_emp_a',
    companyId: 'COMPA',
    grossSalary: 12000,
  });

  const svc = new SaasService({
    db: db as any,
    paypal: pp.client,
    auth: mockAuth,
    sendEmails: async () => ({ provider: 'resend', sent: 1, failed: 0 }),
  });

  // Unauthenticated signup with existing email must require login to link and NOT touch password
  const unauthAttempt = await svc.createCheckoutIntent({
    companyName: 'Second Venture',
    ownerName: 'Employee A',
    ownerEmail: 'emp-a@company-a.test',
    password: 'AttemptedOverwritePassword!',
    country: 'UAE',
    planId: 'standard',
    billingInterval: 'monthly',
    acceptedTerms: true,
    acceptedPrivacy: true,
  });
  assert.equal(unauthAttempt.existingAccountFound, true);
  assert.equal(unauthAttempt.authAccountCreated, false);
  assert.equal(unauthAttempt.intent.requiresLoginToLink, true);

  // Authenticated caller can proceed to link Company B
  const authAttempt = await svc.createCheckoutIntent({
    companyName: 'Second Venture',
    ownerName: 'Employee A',
    ownerEmail: 'emp-a@company-a.test',
    country: 'UAE',
    planId: 'standard',
    billingInterval: 'monthly',
    acceptedTerms: true,
    acceptedPrivacy: true,
    authenticatedUid: 'uid_emp_a',
    authenticatedEmail: 'emp-a@company-a.test',
  });
  assert.equal(authAttempt.intent.requiresLoginToLink, false);

  const started = await svc.startPayPalCheckout({
    intentId: authAttempt.intent.id,
    appOrigin: 'https://teamflow-absar.vercel.app',
    authenticatedUid: 'uid_emp_a',
    authenticatedEmail: 'emp-a@company-a.test',
  });
  pp.subs.get(started.paypalSubscriptionId)!.status = 'ACTIVE';
  pp.txs.set(started.paypalSubscriptionId, [
    {
      id: 'TX-VENTURE-1',
      status: 'COMPLETED',
      time: new Date().toISOString(),
      amount_with_breakdown: { gross_amount: { currency_code: 'USD', value: '69.00' } },
    },
  ]);

  const prov = await svc.verifyCheckoutAndProvision({
    intentId: authAttempt.intent.id,
    appOrigin: 'https://teamflow-absar.vercel.app',
    source: 'checkout_return',
  });
  assert.equal(prov.status, 'provisioned');
  const compB = prov.companyId!;

  // Primary Company A profile MUST remain employee on COMPA, private salary untouched!
  const userDoc = db.getDocData('users', 'uid_emp_a')!;
  assert.equal(userDoc.companyId, 'COMPA');
  assert.equal(userDoc.role, 'employee');
  assert.deepEqual(userDoc.allowedCompanies, ['COMPA', compB]);
  assert.equal(db.getDocData('employee_private', 'uid_emp_a')!.grossSalary, 12000);

  // Membership for Company B grants admin ONLY inside Company B!
  const memB = db.getDocData('company_memberships', getCompanyMembershipDocId(compB, 'uid_emp_a'))!;
  assert.equal(memB.role, 'admin');
  assert.equal(memB.status, 'active');
  assert.equal(memB.isOwner, true);
  assert.equal(db.getDocData('company_memberships', getCompanyMembershipDocId('COMPA', 'uid_emp_a')), undefined);
});

test('repairCompanyWorkspace dry-run detects missing records and apply repairs TFCO-DH06UW idempotently', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  const mockAuth = createMockAuth();
  mockAuth.usersByEmail.set('buyer@tfco.test', 'uid_tfco_owner');
  db.seed('companies', 'TFCO-DH06UW', {
    id: 'TFCO-DH06UW',
    name: 'TFCO Test Co',
    ownerId: 'uid_tfco_owner',
    ownerEmail: 'buyer@tfco.test',
    ownerName: 'TFCO Buyer',
  });
  db.seed('subscriptions', 'TFCO-DH06UW', {
    companyId: 'TFCO-DH06UW',
    ownerUid: 'uid_tfco_owner',
    ownerEmail: 'buyer@tfco.test',
    status: 'active',
    planId: 'starter',
    billingInterval: 'monthly',
    maxActiveUsers: 20,
    priceUsd: 49,
  });
  db.seed('users', 'uid_tfco_owner', {
    email: 'buyer@tfco.test',
    name: 'TFCO Buyer',
    companyId: 'TFCO-DH06UW',
    role: 'admin',
    disabled: false,
    activationStatus: 'active',
    allowedCompanies: [],
  });

  const svc = new SaasService({
    db: db as any,
    paypal: pp.client,
    auth: mockAuth,
    sendEmails: async () => ({ provider: 'resend', sent: 1, failed: 0 }),
  });

  // Dry-run via hyphenless ID resolves stored TFCO-DH06UW and mutates NOTHING
  const dry = await svc.repairCompanyWorkspace({ companyId: 'TFCODH06UW', apply: false });
  assert.equal(dry.companyId, 'TFCO-DH06UW');
  assert.equal(dry.dryRun, true);
  assert.equal(dry.applied, false);
  assert.equal(dry.checks.ownerMembershipValid, false);
  assert.equal(dry.checks.settingsDocExists, false);
  assert.equal(dry.checks.workflowsExist, false);
  assert.equal(db.countDocs('company_memberships'), 0);

  // Apply repairs missing docs cleanly without touching subscriptions
  const applied = await svc.repairCompanyWorkspace({ companyId: 'TFCODH06UW', apply: true });
  assert.equal(applied.applied, true);
  assert.equal(db.getDocData('company_memberships', 'TFCO-DH06UW_uid_tfco_owner')?.role, 'admin');
  assert.equal(db.getDocData('settings', 'config_TFCO-DH06UW')?.companyId, 'TFCO-DH06UW');
  assert.equal((await (db as any).collection('approval_workflows').where('companyId', '==', 'TFCO-DH06UW').get()).size, 4);
  assert.equal(db.getDocData('subscriptions', 'TFCO-DH06UW')?.priceUsd, 49);

  // Second apply is a pure no-op (idempotent)
  const second = await svc.repairCompanyWorkspace({ companyId: 'TFCO-DH06UW', apply: true });
  assert.equal(second.applied, false);
  assert.equal(second.plannedFixes.length, 0);
});

test('requestAccountActivation sends password-setup link without leaking email existence', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  const mockAuth = createMockAuth();
  mockAuth.usersByEmail.set('paid@tfco.test', 'uid_paid');
  db.seed('companies', 'TFCO-DH06UW', { id: 'TFCO-DH06UW', name: 'TFCO Co', ownerId: 'uid_paid' });
  db.seed('users', 'uid_paid', { email: 'paid@tfco.test', name: 'Paid User', companyId: 'TFCO-DH06UW', role: 'admin' });
  const sent: any[] = [];
  const svc = new SaasService({
    db: db as any,
    paypal: pp.client,
    auth: mockAuth,
    sendEmails: async (p) => {
      sent.push(p);
      return { provider: 'resend', sent: 1, failed: 0 };
    },
  });

  const ok = await svc.requestAccountActivation({
    email: 'paid@tfco.test',
    companyId: 'TFCODH06UW',
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  const missing = await svc.requestAccountActivation({
    email: 'nobody@unknown.test',
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  assert.equal(ok.message, missing.message);
  assert.equal(sent.length, 1);
  assert.equal(mockAuth.resetLinks.length, 1);
});

test('HTTP /api/billing/subscription authorizes new owner (hyphenless ID) & multi-company owner, rejects employee & unauth', async () => {
  const db = new InMemoryFirestore();
  db.seed('companies', 'COMPA', { id: 'COMPA', name: 'Company A', ownerId: 'uid_owner_a' });
  db.seed('companies', 'TFCO-DH06UW', { id: 'TFCO-DH06UW', name: 'TFCO Co', ownerId: 'uid_multi' });
  db.seed('subscriptions', 'TFCO-DH06UW', {
    companyId: 'TFCO-DH06UW',
    companyName: 'TFCO Co',
    ownerUid: 'uid_multi',
    ownerEmail: 'multi@test.com',
    status: 'active',
    planId: 'starter',
    billingInterval: 'monthly',
    maxActiveUsers: 20,
    priceUsd: 49,
    isInternal: false,
  });
  db.seed('users', 'uid_multi', {
    email: 'multi@test.com',
    name: 'Multi Owner',
    companyId: 'COMPA',
    role: 'employee',
    disabled: false,
    activationStatus: 'active',
    allowedCompanies: ['COMPA', 'TFCO-DH06UW'],
  });
  db.seed('company_memberships', 'TFCO-DH06UW_uid_multi', {
    id: 'TFCO-DH06UW_uid_multi',
    companyId: 'TFCO-DH06UW',
    userId: 'uid_multi',
    role: 'admin',
    status: 'active',
    isOwner: true,
  });
  db.seed('users', 'uid_emp_only', {
    email: 'emp@tfco.test',
    name: 'Regular Employee',
    companyId: 'TFCO-DH06UW',
    role: 'employee',
    disabled: false,
    activationStatus: 'active',
  });

  const pp = createMockPayPalClient();
  const mockAuth = createMockAuth();
  const app = await createApp({
    includeFrontend: false,
    firestoreDb: db as any,
    paypalClient: pp.client,
    authAdmin: mockAuth,
    tokenVerifier: async (token: string) => {
      if (token === 'tok_multi') return { uid: 'uid_multi', email: 'multi@test.com', email_verified: true } as any;
      if (token === 'tok_emp') return { uid: 'uid_emp_only', email: 'emp@tfco.test', email_verified: true } as any;
      throw new Error('Invalid token');
    },
  });

  const srv = await startTestServer(app);
  try {
    // Unauthenticated -> 401
    const rUnauth = await fetch(`${srv.url}/api/billing/subscription?companyId=TFCO-DH06UW`);
    assert.equal(rUnauth.status, 401);

    // Ordinary employee -> 403
    const rEmp = await fetch(`${srv.url}/api/billing/subscription?companyId=TFCO-DH06UW`, {
      headers: { Authorization: 'Bearer tok_emp' },
    });
    assert.equal(rEmp.status, 403);

    // Multi-company owner querying with hyphenless ID TFCODH06UW -> 200 OK!
    const rOwner = await fetch(`${srv.url}/api/billing/subscription?companyId=TFCODH06UW`, {
      headers: { Authorization: 'Bearer tok_multi' },
    });
    assert.equal(rOwner.status, 200);
    const body = await rOwner.json();
    assert.equal(body.subscription.companyId, 'TFCO-DH06UW');
  } finally {
    await srv.close();
  }
});

test('Permanent Free plan registration, non-expiry, abuse guard, and checkout rejection of Free/Growth', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  const auth = createMockAuth();
  const sentEmails: any[] = [];

  const svc = new SaasService({
    db: db as any,
    paypal: pp.client,
    auth,
    sendEmails: async (p) => {
      sentEmails.push(p);
      return { provider: 'resend', sent: p.recipients.length, failed: 0 };
    },
  });

  // Checkout endpoint MUST reject free & legacy growth plans
  await assert.rejects(
    () =>
      svc.createCheckoutIntent({
        companyName: 'Free Via PayPal',
        ownerName: 'Nope',
        ownerEmail: 'nope@free.test',
        country: 'KSA',
        planId: 'free' as any,
        billingInterval: 'monthly',
        acceptedTerms: true,
        acceptedPrivacy: true,
      }),
    (err: any) => err?.code === 'USE_FREE_REGISTRATION'
  );
  await assert.rejects(
    () =>
      svc.createCheckoutIntent({
        companyName: 'Legacy Growth New',
        ownerName: 'Nope',
        ownerEmail: 'nope@growth.test',
        country: 'KSA',
        planId: 'growth',
        billingInterval: 'monthly',
        acceptedTerms: true,
        acceptedPrivacy: true,
      }),
    (err: any) => err?.code === 'INVALID_PLAN'
  );

  // Register permanent Free company (with tampered fields ignored)
  const reg = await svc.registerFreeCompany({
    companyName: 'Tiny Studio',
    ownerName: 'Lina Founder',
    ownerEmail: 'lina@tinystudio.test',
    password: 'StrongPassword!999',
    country: 'Jordan',
    preferredLanguage: 'en',
    acceptedTerms: true,
    acceptedPrivacy: true,
    appOrigin: 'https://teamflow-absar.vercel.app',
    ipHash: 'hash_abc123',
  });
  assert.ok(reg.companyId);
  assert.equal(reg.authAccountCreated, true);

  const sub = db.getDocData('subscriptions', reg.companyId)!;
  const comp = db.getDocData('companies', reg.companyId)!;
  const ownerUid = comp.ownerId as string;
  assert.equal(sub.planId, 'free');
  assert.equal(sub.billingInterval, 'free');
  assert.equal(sub.isFree, true);
  assert.equal(sub.isInternal, false);
  assert.equal(sub.status, 'active');
  assert.equal(sub.maxActiveUsers, 5);
  assert.equal(sub.priceUsd, 0);
  assert.equal(sub.paidThrough, null);
  assert.equal(sub.paypalSubscriptionId, null);
  assert.equal(isFreeCompanySub(sub as any), true);
  assert.equal(isSubscriptionOperational(sub as any), true);
  assert.equal(comp.planId, 'free');
  assert.equal(comp.isFree, true);
  assert.equal(comp.maxActiveUsers, 5);

  // Membership, settings, default workflows, private record, and welcome email created
  assert.equal(db.getDocData('company_memberships', getCompanyMembershipDocId(reg.companyId, ownerUid))?.role, 'admin');
  assert.equal(db.getDocData('settings', `config_${reg.companyId}`)?.companyId, reg.companyId);
  assert.equal((await (db as any).collection('approval_workflows').where('companyId', '==', reg.companyId).get()).size, 4);
  assert.equal(db.getDocData('employee_private', ownerUid)?.companyId, reg.companyId);
  assert.equal(sentEmails.length, 1);
  assert.ok(sentEmails[0].text.toLowerCase().includes('free'));

  // Free plan MUST NOT expire even when checked far in the future
  const synced = await svc.syncSubscriptionExpiration(reg.companyId);
  assert.equal(synced?.status, 'active');
  assert.equal(isSubscriptionOperational(synced as any, Date.now() + 10 * 365 * 86_400_000), true);

  // Cancelling a Free plan is rejected cleanly
  await assert.rejects(
    () => svc.cancelCompanySubscription({ companyId: reg.companyId, actorUid: ownerUid }),
    (err: any) => err?.code === 'FREE_PLAN_NO_PAYPAL'
  );

  // Reconciling a Free plan skips PayPal cleanly
  const rec = await svc.reconcileCompanySubscription({
    companyId: reg.companyId,
    actorUid: ownerUid,
    actorType: 'company_owner',
  });
  assert.equal(rec.reconciled, false);

  // Second Free company with same email is blocked immediately by FREE_LIMIT_REACHED (unauthenticated or authenticated)
  await assert.rejects(
    () =>
      svc.registerFreeCompany({
        companyName: 'Second Free Co',
        ownerName: 'Lina',
        ownerEmail: 'lina@tinystudio.test',
        country: 'Jordan',
        acceptedTerms: true,
        acceptedPrivacy: true,
        appOrigin: 'https://teamflow-absar.vercel.app',
      }),
    (err: any) => err?.code === 'FREE_LIMIT_REACHED'
  );
  await assert.rejects(
    () =>
      svc.registerFreeCompany({
        companyName: 'Second Free Co',
        ownerName: 'Lina',
        ownerEmail: 'lina@tinystudio.test',
        country: 'Jordan',
        acceptedTerms: true,
        acceptedPrivacy: true,
        appOrigin: 'https://teamflow-absar.vercel.app',
        authenticatedUid: ownerUid,
        authenticatedEmail: 'lina@tinystudio.test',
      }),
    (err: any) => err?.code === 'FREE_LIMIT_REACHED'
  );

  // Existing Auth email that does NOT own a Free workspace requires login link before registering
  auth.usersByEmail.set('existing-auth@other.test', 'uid_existing_auth_free');
  await assert.rejects(
    () =>
      svc.registerFreeCompany({
        companyName: 'Linked Free Co',
        ownerName: 'Existing User',
        ownerEmail: 'existing-auth@other.test',
        country: 'Jordan',
        acceptedTerms: true,
        acceptedPrivacy: true,
        appOrigin: 'https://teamflow-absar.vercel.app',
      }),
    (err: any) => err?.code === 'AUTH_LINK_REQUIRED'
  );
});

test('Free plan 5-user limit: owner + 4 active users allowed, 6th active rejected, disabled/pending excluded', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  const auth = createMockAuth();

  const svc = new SaasService({
    db: db as any,
    paypal: pp.client,
    auth,
    sendEmails: async () => ({ provider: 'resend', sent: 1, failed: 0 }),
  });

  const reg = await svc.registerFreeCompany({
    companyName: 'Five Max Co',
    ownerName: 'Owner One',
    ownerEmail: 'owner@fivemax.test',
    password: 'StrongPassword!123',
    country: 'KSA',
    acceptedTerms: true,
    acceptedPrivacy: true,
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  const cid = reg.companyId;
  const ownerUid = db.getDocData('companies', cid)!.ownerId as string;
  assert.equal(await svc.countCompanyActiveUsers(cid), 1);

  // Add active users #2, #3, #4, #5 -> ALL succeed
  const created = await Promise.all([
    svc.adminCreateCompanyUser({ companyId: cid, actorUid: ownerUid, userData: { email: 'u2@fivemax.test', name: 'U2', role: 'employee' }, appOrigin: 'https://teamflow-absar.vercel.app' }),
    svc.adminCreateCompanyUser({ companyId: cid, actorUid: ownerUid, userData: { email: 'u3@fivemax.test', name: 'U3', role: 'employee' }, appOrigin: 'https://teamflow-absar.vercel.app' }),
    svc.adminCreateCompanyUser({ companyId: cid, actorUid: ownerUid, userData: { email: 'u4@fivemax.test', name: 'U4', role: 'employee' }, appOrigin: 'https://teamflow-absar.vercel.app' }),
    svc.adminCreateCompanyUser({ companyId: cid, actorUid: ownerUid, userData: { email: 'u5@fivemax.test', name: 'U5', role: 'admin' }, appOrigin: 'https://teamflow-absar.vercel.app' }),
  ]);
  assert.equal(created.length, 4);
  assert.equal(await svc.countCompanyActiveUsers(cid), 5);

  // 6th active user MUST be rejected with SEAT_LIMIT_REACHED
  await assert.rejects(
    () =>
      svc.adminCreateCompanyUser({
        companyId: cid,
        actorUid: ownerUid,
        userData: { email: 'u6@fivemax.test', name: 'U6', role: 'employee' },
        appOrigin: 'https://teamflow-absar.vercel.app',
      }),
    (err: any) => err?.code === 'SEAT_LIMIT_REACHED'
  );

  // Pending & suspended users do NOT count against the 5-user limit
  db.seed('users', 'pending_6', { companyId: cid, email: 'pend@fivemax.test', role: 'employee', activationStatus: 'pending', disabled: true });
  db.seed('users', 'susp_7', { companyId: cid, email: 'susp@fivemax.test', role: 'employee', activationStatus: 'suspended', disabled: true });
  assert.equal(await svc.countCompanyActiveUsers(cid), 5);

  // Activating pending user while 5 active users exist MUST fail
  await assert.rejects(
    () =>
      svc.adminSetCompanyUserStatus({
        companyId: cid,
        targetUserId: 'pending_6',
        actorUid: ownerUid,
        disabled: false,
        activationStatus: 'active',
      }),
    (err: any) => err?.code === 'SEAT_LIMIT_REACHED'
  );

  // Disabling one active user frees a seat so pending user CAN now activate
  await svc.adminSetCompanyUserStatus({
    companyId: cid,
    targetUserId: created[0].uid,
    actorUid: ownerUid,
    disabled: true,
    activationStatus: 'suspended',
  });
  assert.equal(await svc.countCompanyActiveUsers(cid), 4);
  await svc.adminSetCompanyUserStatus({
    companyId: cid,
    targetUserId: 'pending_6',
    actorUid: ownerUid,
    disabled: false,
    activationStatus: 'active',
  });
  assert.equal(await svc.countCompanyActiveUsers(cid), 5);
});

test('Free-to-paid upgrade preserves exact companyId, employees, and history while unlocking paid limits', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  const auth = createMockAuth();
  const sentEmails: any[] = [];

  const svc = new SaasService({
    db: db as any,
    paypal: pp.client,
    auth,
    sendEmails: async (p) => {
      sentEmails.push(p);
      return { provider: 'resend', sent: p.recipients.length, failed: 0 };
    },
  });

  const reg = await svc.registerFreeCompany({
    companyName: 'Grow From Free Co',
    ownerName: 'Tariq Owner',
    ownerEmail: 'tariq@growfree.test',
    password: 'StrongPassword!123',
    country: 'UAE',
    acceptedTerms: true,
    acceptedPrivacy: true,
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  const cid = reg.companyId;
  const ownerUid = db.getDocData('companies', cid)!.ownerId as string;
  const originalCreatedAt = db.getDocData('companies', cid)!.createdAt;
  const emp2 = await svc.adminCreateCompanyUser({
    companyId: cid,
    actorUid: ownerUid,
    userData: { email: 'emp2@growfree.test', name: 'Emp 2', role: 'employee' },
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  db.seed('projects', 'proj_keep', { companyId: cid, name: 'Main Site', geofence: {}, assignedUserIds: [emp2.uid] });

  // Upgrade via changeCompanyPlan (which routes Free seamlessly into startUpgradeFromFree)
  const upgrade = await svc.changeCompanyPlan({
    companyId: cid,
    newPlanId: 'starter',
    newBillingInterval: 'monthly',
    actorUid: ownerUid,
    appOrigin: 'https://teamflow-absar.vercel.app',
  });
  assert.equal(upgrade.requiresApproval, true);
  assert.ok(upgrade.approvalUrl);
  assert.ok(upgrade.intentId);

  // Before PayPal confirms payment, company MUST remain on Free (5 users)
  assert.equal(db.getDocData('subscriptions', cid)!.planId, 'free');
  assert.equal(db.getDocData('subscriptions', cid)!.maxActiveUsers, 5);

  // Simulate PayPal completing $19/mo Starter payment
  const intent = db.getDocData('checkout_intents', upgrade.intentId!)!;
  assert.equal(intent.isUpgradeFromFree, true);
  assert.equal(intent.upgradeCompanyId, cid);
  const ppSub = pp.subs.get(intent.paypalSubscriptionId)!;
  ppSub.status = 'ACTIVE';
  ppSub.billing_info = {
    next_billing_time: calculatePaidThrough(new Date(), 'monthly'),
    last_payment: { time: new Date().toISOString(), amount: { currency_code: 'USD', value: '19.00' } },
  };
  pp.txs.set(intent.paypalSubscriptionId, [
    {
      id: 'SALE-UPG-19',
      status: 'COMPLETED',
      time: new Date().toISOString(),
      amount_with_breakdown: { gross_amount: { currency_code: 'USD', value: '19.00' } },
    },
  ]);

  const verified = await svc.verifyCheckoutAndProvision({
    intentId: intent.id,
    appOrigin: 'https://teamflow-absar.vercel.app',
    source: 'checkout_return',
  });
  assert.equal(verified.status, 'provisioned');
  assert.equal(verified.companyId, cid);

  // NO duplicate company created!
  assert.equal(db.countDocs('companies'), 1);
  const updatedSub = db.getDocData('subscriptions', cid)!;
  const updatedComp = db.getDocData('companies', cid)!;
  assert.equal(updatedSub.planId, 'starter');
  assert.equal(updatedSub.billingInterval, 'monthly');
  assert.equal(updatedSub.isFree, false);
  assert.equal(updatedSub.maxActiveUsers, 20);
  assert.equal(updatedSub.priceUsd, 19);
  assert.ok(updatedSub.upgradedFromFreeAt);
  assert.equal(updatedComp.createdAt, originalCreatedAt);
  assert.equal(updatedComp.isFree, false);
  assert.equal(updatedComp.maxActiveUsers, 20);
  assert.equal(db.getDocData('users', emp2.uid)?.companyId, cid);
  assert.equal(db.getDocData('projects', 'proj_keep')?.companyId, cid);
  assert.ok(db.getDocData('billing_transactions', 'tx_SALE-UPG-19'));
});

test('loadPayPalConfig maps all 10 new PAYPAL_PLAN_* env vars, keeps legacy optional, and rejects non-paid plans', () => {
  const newEnv: NodeJS.ProcessEnv = {
    PAYPAL_ENV: 'sandbox',
    PAYPAL_CLIENT_ID: 'cid',
    PAYPAL_CLIENT_SECRET: 'csec',
    PAYPAL_WEBHOOK_ID: 'whid',
    PAYPAL_PLAN_STARTER_MONTHLY: 'P-NEW-SM',
    PAYPAL_PLAN_STARTER_YEARLY: 'P-NEW-SY',
    PAYPAL_PLAN_BASIC_MONTHLY: 'P-NEW-BM',
    PAYPAL_PLAN_BASIC_YEARLY: 'P-NEW-BY',
    PAYPAL_PLAN_STANDARD_MONTHLY: 'P-NEW-STM',
    PAYPAL_PLAN_STANDARD_YEARLY: 'P-NEW-STY',
    PAYPAL_PLAN_PRO_MONTHLY: 'P-NEW-PM',
    PAYPAL_PLAN_PRO_YEARLY: 'P-NEW-PY',
    PAYPAL_PLAN_BUSINESS_MONTHLY: 'P-NEW-BUM',
    PAYPAL_PLAN_BUSINESS_YEARLY: 'P-NEW-BUY',
  };

  const cfg = loadPayPalConfig(newEnv);
  assert.equal(cfg.configured, true);
  assert.deepEqual(cfg.missingVars, []);
  assert.equal(Object.keys(cfg.planIds).length, 10);
  assert.deepEqual(cfg.legacyPlanIds, {});

  const client = new PayPalRestClient(newEnv);
  assert.equal(client.getPayPalPlanId('starter', 'monthly'), 'P-NEW-SM');
  assert.equal(client.getPayPalPlanId('basic', 'yearly'), 'P-NEW-BY');
  assert.equal(client.getPayPalPlanId('standard', 'monthly'), 'P-NEW-STM');
  assert.equal(client.getPayPalPlanId('pro', 'yearly'), 'P-NEW-PY');
  assert.equal(client.getPayPalPlanId('business', 'monthly'), 'P-NEW-BUM');
  assert.throws(() => client.getPayPalPlanId('free', 'monthly'), /does not map/);
  assert.throws(() => client.getPayPalPlanId('growth', 'monthly'), /does not map/);

  // Optional legacy plan IDs resolve with historical prices/seats & isLegacy=true
  const withLegacyEnv: NodeJS.ProcessEnv = {
    ...newEnv,
    PAYPAL_PLAN_LEGACY_STARTER_MONTHLY: 'P-OLD-SM-39',
    PAYPAL_PLAN_GROWTH_MONTHLY: 'P-OLD-GM-89',
    PAYPAL_PLAN_LEGACY_BUSINESS_YEARLY: 'P-OLD-BY-1590',
  };
  const legacyClient = new PayPalRestClient(withLegacyEnv);
  assert.equal(legacyClient.getConfig().missingVars.length, 0);
  assert.deepEqual(legacyClient.resolveTeamFlowPlanFromPayPalPlanId('P-OLD-SM-39'), {
    planId: 'starter',
    billingInterval: 'monthly',
    isLegacy: true,
    maxActiveUsers: 20,
    priceUsd: 39,
  });
  assert.deepEqual(legacyClient.resolveTeamFlowPlanFromPayPalPlanId('P-OLD-GM-89'), {
    planId: 'growth',
    billingInterval: 'monthly',
    isLegacy: true,
    maxActiveUsers: 75,
    priceUsd: 89,
  });
  assert.deepEqual(legacyClient.resolveTeamFlowPlanFromPayPalPlanId('P-OLD-BY-1590'), {
    planId: 'business',
    billingInterval: 'yearly',
    isLegacy: true,
    maxActiveUsers: 200,
    priceUsd: 1590,
  });
  assert.deepEqual(legacyClient.resolveTeamFlowPlanFromPayPalPlanId('P-NEW-SM'), {
    planId: 'starter',
    billingInterval: 'monthly',
    isLegacy: false,
  });
  assert.equal(legacyClient.resolveTeamFlowPlanFromPayPalPlanId('P-UNKNOWN'), null);
});

test('Legacy subscriptions reconcile without overwriting historical prices/seats and platform MRR values Free at $0', async () => {
  const db = new InMemoryFirestore();
  const pp = createMockPayPalClient();
  const auth = createMockAuth();

  const future = new Date(Date.now() + 20 * 86_400_000).toISOString();
  // Seed legacy Starter ($39), legacy Growth ($89/75 seats), legacy Business ($159/200 seats), Free ($0), ABSAR (internal)
  db.seed('companies', 'OLD_STARTER', { id: 'OLD_STARTER', name: 'Old Starter Co', ownerId: 'u_os' });
  db.seed('subscriptions', 'OLD_STARTER', {
    companyId: 'OLD_STARTER', planId: 'starter', billingInterval: 'monthly', status: 'active',
    isInternal: false, maxActiveUsers: 20, priceUsd: 39, paypalSubscriptionId: 'I-OLD-ST', paidThrough: future,
  });
  db.seed('companies', 'OLD_GROWTH', { id: 'OLD_GROWTH', name: 'Old Growth Co', ownerId: 'u_og' });
  db.seed('subscriptions', 'OLD_GROWTH', {
    companyId: 'OLD_GROWTH', planId: 'growth', billingInterval: 'monthly', status: 'active',
    isInternal: false, maxActiveUsers: 75, priceUsd: 89, paypalSubscriptionId: 'I-OLD-GR', paidThrough: future,
  });
  db.seed('companies', 'FREE_CO', { id: 'FREE_CO', name: 'Free Co', ownerId: 'u_fr' });
  db.seed('subscriptions', 'FREE_CO', buildFreeSubscription({ companyId: 'FREE_CO', companyName: 'Free Co', ownerUid: 'u_fr', ownerEmail: 'fr@test.com' }));
  db.seed('companies', 'ABSAR', { id: 'ABSAR', name: 'Absar', ownerId: 'u_ab' });
  db.seed('subscriptions', 'ABSAR', buildAbsarInternalSubscription());

  pp.subs.set('I-OLD-ST', { id: 'I-OLD-ST', plan_id: 'P-LEGACY-STARTER-M', status: 'ACTIVE', billing_info: { next_billing_time: future } });
  pp.subs.set('I-OLD-GR', { id: 'I-OLD-GR', plan_id: 'P-GROWTH-M', status: 'ACTIVE', billing_info: { next_billing_time: future } });

  const svc = new SaasService({
    db: db as any,
    paypal: pp.client,
    auth,
    sendEmails: async () => ({ provider: 'none', sent: 0, failed: 0 }),
  });

  await svc.reconcileCompanySubscription({ companyId: 'OLD_STARTER', actorUid: 'plat', actorType: 'platform_owner' });
  assert.equal(db.getDocData('subscriptions', 'OLD_STARTER')!.priceUsd, 39);
  assert.equal(db.getDocData('subscriptions', 'OLD_STARTER')!.maxActiveUsers, 20);

  await svc.reconcileCompanySubscription({ companyId: 'OLD_GROWTH', actorUid: 'plat', actorType: 'platform_owner' });
  assert.equal(db.getDocData('subscriptions', 'OLD_GROWTH')!.priceUsd, 89);
  assert.equal(db.getDocData('subscriptions', 'OLD_GROWTH')!.maxActiveUsers, 75);

  const dash = await svc.getPlatformDashboardData();
  assert.equal(dash.metrics.estimatedMrrUsd, 39 + 89);
  assert.equal(dash.metrics.planBreakdown.free, 1);
  assert.equal(dash.metrics.planBreakdown.starter, 1);
  assert.equal(dash.metrics.planBreakdown.growth, 1);
  assert.equal(dash.metrics.planBreakdown.internal, 1);
  assert.equal(getPlanMonthlyEquivalentUsd('free', 'free', 0), 0);
  assert.equal(getPlanMonthlyEquivalentUsd('starter', 'monthly', 39), 39);
  assert.equal(getPlanMonthlyEquivalentUsd('business', 'yearly', 1590), 132.5);
});

test('firestore.rules and dataService.getRecommendedRules() match on permanent Free rule and isFree protection', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const dataServiceText = fs.readFileSync(path.resolve(process.cwd(), 'services/dataService.ts'), 'utf8');

  const freeOperationalSnippet =
    "('planId' in s && s.planId == 'free' && 'isFree' in s && s.isFree == true && s.status == 'active' && 'maxActiveUsers' in s && s.maxActiveUsers is int && s.maxActiveUsers > 0 && s.maxActiveUsers <= 5)";
  const companyLockSnippet = "'maxActiveUsers', 'isInternal', 'isFree'";

  assert.ok(rulesText.includes(freeOperationalSnippet), 'firestore.rules missing permanent Free isSubRecordOperational clause');
  assert.ok(dataServiceText.includes(freeOperationalSnippet), 'dataService.getRecommendedRules() missing permanent Free isSubRecordOperational clause');
  assert.ok(rulesText.includes(companyLockSnippet), 'firestore.rules missing isFree in companies forbidden update keys');
  assert.ok(dataServiceText.includes(companyLockSnippet), 'dataService.getRecommendedRules() missing isFree in companies forbidden update keys');
});
