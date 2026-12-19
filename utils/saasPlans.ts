import type {
  BillingInterval,
  PlanId,
  SaasPlanDefinition,
  SubscriptionRecord,
  SubscriptionStatus,
} from '../types.js';

export const SAAS_PUBLIC_URL = 'https://teamflow-absar.vercel.app';
export const DEFAULT_GRACE_PERIOD_DAYS = 7;
export const CHECKOUT_INTENT_TTL_HOURS = 24;
export const INTERNAL_ABSAR_COMPANY_ID = 'ABSAR';
export const INTERNAL_UNLIMITED_SEATS = 999_999;

export const SAAS_PLANS: readonly SaasPlanDefinition[] = [
  {
    id: 'starter',
    nameEn: 'Starter',
    nameAr: 'البداية',
    taglineEn: 'For growing teams ready to digitize attendance and requests.',
    taglineAr: 'للفرق النامية المستعدة لرقمنة الحضور والطلبات.',
    monthlyPriceUsd: 39,
    yearlyPriceUsd: 390,
    maxActiveUsers: 20,
    featuresEn: [
      'Up to 20 active users (admins + employees)',
      'GPS geofenced check-in & check-out',
      'Shift scheduling & holiday calendar',
      'Employee & material request workflows',
      'Email & browser push notifications',
      'Arabic (RTL) & English (LTR) interface',
    ],
    featuresAr: [
      'حتى 20 مستخدماً نشطاً (مدراء + موظفون)',
      'تسجيل الحضور والانصراف بالنطاق الجغرافي',
      'جداول الورديات وتقويم الإجازات',
      'سير عمل طلبات الموظفين والمواد',
      'إشعارات البريد الإلكتروني والمتصفح',
      'واجهة عربية (RTL) وإنجليزية (LTR)',
    ],
  },
  {
    id: 'growth',
    nameEn: 'Growth',
    nameAr: 'النمو',
    taglineEn: 'Built for multi-site operations with approvals and payroll prep.',
    taglineAr: 'مصممة للعمليات متعددة المواقع مع الموافقات وإعداد الرواتب.',
    monthlyPriceUsd: 89,
    yearlyPriceUsd: 890,
    maxActiveUsers: 75,
    recommended: true,
    featuresEn: [
      'Up to 75 active users (admins + employees)',
      'Everything in Starter',
      'Multi-level approval workflows & procurement quotes',
      'Multi-project geofences & staff assignment',
      'Attendance analytics & Excel payroll exports',
      'Bulk Excel employee onboarding & audit logs',
    ],
    featuresAr: [
      'حتى 75 مستخدماً نشطاً (مدراء + موظفون)',
      'كل مزايا باقة البداية',
      'سلاسل موافقات متعددة المستويات وعروض الأسعار',
      'مشاريع ونطاقات جغرافية متعددة',
      'تقارير الحضور وتصدير الرواتب Excel',
      'استيراد الموظفين الجماعي وسجلات التدقيق',
    ],
  },
  {
    id: 'business',
    nameEn: 'Business',
    nameAr: 'الأعمال',
    taglineEn: 'Full-scale employee & operations management for larger organizations.',
    taglineAr: 'إدارة متكاملة للموظفين والعمليات للمؤسسات الكبرى.',
    monthlyPriceUsd: 159,
    yearlyPriceUsd: 1590,
    maxActiveUsers: 200,
    featuresEn: [
      'Up to 200 active users (admins + employees)',
      'Everything in Growth',
      'Company-wide targeted broadcasts & alerts',
      'Dedicated encrypted private HR & banking records',
      'Priority onboarding & account reconciliation',
      'Full self-service billing & seat management',
    ],
    featuresAr: [
      'حتى 200 مستخدم نشط (مدراء + موظفون)',
      'كل مزايا باقة النمو',
      'بث إعلانات وتنبيهات موجهة للشركة',
      'سجلات رواتب وبنوك خاصة ومحمية لكل موظف',
      'أولوية الدعم وتحديث الاشتراكات',
      'إدارة ذاتية كاملة للفوترة والمقاعد',
    ],
  },
] as const;

export const SAAS_PLAN_MAP: Record<PlanId, SaasPlanDefinition> = {
  starter: SAAS_PLANS[0],
  growth: SAAS_PLANS[1],
  business: SAAS_PLANS[2],
};

export function isValidPlanId(value: unknown): value is PlanId {
  return value === 'starter' || value === 'growth' || value === 'business';
}

export function isValidBillingInterval(value: unknown): value is BillingInterval {
  return value === 'monthly' || value === 'yearly';
}

export function getPlan(planId: PlanId): SaasPlanDefinition {
  const plan = SAAS_PLAN_MAP[planId];
  if (!plan) {
    throw new Error(`Invalid plan ID: ${String(planId)}`);
  }
  return plan;
}

export function getPlanPriceUsd(planId: PlanId, interval: BillingInterval): number {
  const plan = getPlan(planId);
  return interval === 'yearly' ? plan.yearlyPriceUsd : plan.monthlyPriceUsd;
}

export function getYearlySavingsPercent(planId: PlanId): number {
  const plan = getPlan(planId);
  const fullYear = plan.monthlyPriceUsd * 12;
  if (fullYear <= 0) return 0;
  return Math.round(((fullYear - plan.yearlyPriceUsd) / fullYear) * 100);
}

export function calculatePaidThrough(startIso: string | Date, interval: BillingInterval): string {
  const d = typeof startIso === 'string' ? new Date(startIso) : new Date(startIso.getTime());
  if (Number.isNaN(d.getTime())) {
    throw new Error('Invalid billing start date');
  }
  const next = new Date(d.getTime());
  if (interval === 'yearly') {
    next.setUTCFullYear(next.getUTCFullYear() + 1);
  } else {
    next.setUTCMonth(next.getUTCMonth() + 1);
  }
  return next.toISOString();
}

export function calculateGracePeriodEnd(
  periodEndIso: string | Date,
  graceDays = DEFAULT_GRACE_PERIOD_DAYS
): string {
  const d = typeof periodEndIso === 'string' ? new Date(periodEndIso) : new Date(periodEndIso.getTime());
  if (Number.isNaN(d.getTime())) {
    throw new Error('Invalid period end date');
  }
  return new Date(d.getTime() + Math.max(0, graceDays) * 86_400_000).toISOString();
}

export function hasPaidAccessRemaining(paidThrough: string | null | undefined, nowMs = Date.now()): boolean {
  if (!paidThrough) return false;
  const t = new Date(paidThrough).getTime();
  return Number.isFinite(t) && t > nowMs;
}

export function isGraceActive(gracePeriodEnd: string | null | undefined, nowMs = Date.now()): boolean {
  if (!gracePeriodEnd) return false;
  const t = new Date(gracePeriodEnd).getTime();
  return Number.isFinite(t) && t > nowMs;
}

export function isInternalCompanySub(
  companyId: string | null | undefined,
  sub: Pick<SubscriptionRecord, 'isInternal' | 'status'> | null | undefined
): boolean {
  const cid = normalizeCompanyCode(companyId || '');
  if (cid === INTERNAL_ABSAR_COMPANY_ID) return true;
  return Boolean(sub && sub.isInternal === true && sub.status === 'internal');
}

/**
 * Determines whether a company's subscription allows normal operational writes
 * (attendance check-in, new requests, creating projects/shifts, etc.).
 * Read access and owner billing recovery are ALWAYS preserved.
 * Missing commercial subscription records do NOT grant free operational access.
 */
export function isSubscriptionOperational(
  sub: Pick<SubscriptionRecord, 'status' | 'isInternal' | 'paidThrough' | 'gracePeriodEnd'> | null | undefined,
  nowMs = Date.now(),
  companyId?: string | null
): boolean {
  if (isInternalCompanySub(companyId, sub)) return true;
  if (!sub) return false;
  if (sub.status === 'active') {
    return hasPaidAccessRemaining(sub.paidThrough, nowMs);
  }
  if (sub.status === 'grace_period') {
    return isGraceActive(sub.gracePeriodEnd, nowMs);
  }
  if (sub.status === 'cancelled') {
    return hasPaidAccessRemaining(sub.paidThrough, nowMs);
  }
  // pending, past_due, suspended, expired -> block new operational writes
  return false;
}

export function getSubscriptionBannerState(
  sub: Pick<SubscriptionRecord, 'status' | 'isInternal' | 'paidThrough' | 'gracePeriodEnd'> | null | undefined,
  nowMs = Date.now()
): 'none' | 'grace_period' | 'cancelled_active' | 'past_due' | 'suspended' | 'expired' | 'pending' {
  if (!sub || sub.isInternal || sub.status === 'internal' || sub.status === 'active') return 'none';
  if (sub.status === 'grace_period') return 'grace_period';
  if (sub.status === 'cancelled') {
    return hasPaidAccessRemaining(sub.paidThrough, nowMs) ? 'cancelled_active' : 'expired';
  }
  if (sub.status === 'past_due') return 'past_due';
  if (sub.status === 'suspended') return 'suspended';
  if (sub.status === 'expired') return 'expired';
  return 'pending';
}

export function isSeatWithinLimit(params: {
  currentActiveCount: number;
  delta: number;
  maxActiveUsers: number;
  isInternal?: boolean;
}): { allowed: boolean; remaining: number; projected: number } {
  const safeCurrent = Math.max(0, Math.floor(params.currentActiveCount || 0));
  const safeDelta = Math.floor(params.delta || 0);
  const projected = safeCurrent + safeDelta;
  if (params.isInternal) {
    return { allowed: true, remaining: INTERNAL_UNLIMITED_SEATS, projected };
  }
  const max = Math.max(0, Math.floor(params.maxActiveUsers || 0));
  const remaining = Math.max(0, max - safeCurrent);
  // Reducing seats is always allowed
  if (safeDelta <= 0) {
    return { allowed: true, remaining, projected };
  }
  return {
    allowed: projected <= max,
    remaining,
    projected,
  };
}

export function seatLimitErrorMessage(planId: PlanId | 'internal' | undefined, maxActiveUsers: number): string {
  const label = planId && planId !== 'internal' ? getPlan(planId).nameEn : 'current';
  return `You have reached the maximum number of active users (${maxActiveUsers}) allowed under your ${label} plan. Please upgrade your subscription to add more employees.`;
}

export function getSuggestedUpgradePlan(currentPlanId: PlanId | 'internal' | undefined): PlanId | null {
  if (!currentPlanId || currentPlanId === 'starter') return 'growth';
  if (currentPlanId === 'growth') return 'business';
  return null;
}

export function normalizeCompanyCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 48);
}

/**
 * Canonical comparison key for Company IDs that ignores separators (-, _, spaces)
 * and casing so user-typed "TFCODH06UW" matches stored "TFCO-DH06UW" without
 * ever mutating or renaming stored Firestore document IDs.
 */
export function canonicalCompanyCodeKey(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 48);
}

/**
 * Resolves a user-entered Company ID (e.g. "TFCODH06UW" or "tfco-dh06uw")
 * against a list of authoritative stored company IDs (e.g. ["TFCO-DH06UW"]).
 * Returns the exact stored document ID if matched, otherwise null.
 */
export function resolveMatchingCompanyId(
  input: string | null | undefined,
  candidates: Array<string | null | undefined>
): string | null {
  const normalizedInput = normalizeCompanyCode(input || '');
  const canonicalInput = canonicalCompanyCodeKey(input || '');
  if (!canonicalInput) return null;

  const cleanCandidates = candidates
    .map((c) => normalizeCompanyCode(c || ''))
    .filter(Boolean);

  // Prefer exact normalized match first
  const exact = cleanCandidates.find((c) => c === normalizedInput);
  if (exact) return exact;

  // Fallback to separator-insensitive match
  return cleanCandidates.find((c) => canonicalCompanyCodeKey(c) === canonicalInput) || null;
}

export function getCompanyMembershipDocId(companyId: string, userId: string): string {
  return `${normalizeCompanyCode(companyId)}_${String(userId || '').trim()}`;
}

/**
 * Random suffix that avoids look-alike characters (0/O, 1/I) so customers can
 * type their Company ID without mistakes. Existing company IDs are unaffected.
 */
const UNAMBIGUOUS_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomCodeSuffix(length: number): string {
  const bytes = new Uint8Array(length);
  const c: Crypto | undefined = (globalThis as any).crypto;
  if (c?.getRandomValues) {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => UNAMBIGUOUS_CODE_CHARS[b % UNAMBIGUOUS_CODE_CHARS.length]).join('');
}

/**
 * Generates a clean, URL-safe, human-friendly unique company code from company name.
 * Example: "Demo Trading Company" -> "DEMOTRADING-4F9A"
 */
export function generateCompanyCode(companyName: string, randomSuffix?: string): string {
  const base = String(companyName || 'TEAM')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
  const prefix = base.length >= 2 ? base : 'TFCO';
  const suffix = (randomSuffix || randomCodeSuffix(6))
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
  const code = `${prefix}-${suffix}`;
  // Never collide with ABSAR
  return code === INTERNAL_ABSAR_COMPANY_ID ? `TF-${suffix}` : code;
}

export function buildAbsarInternalSubscription(params?: {
  ownerUid?: string;
  ownerEmail?: string;
  nowIso?: string;
}): SubscriptionRecord {
  const now = params?.nowIso || new Date().toISOString();
  return {
    companyId: INTERNAL_ABSAR_COMPANY_ID,
    companyName: 'Absar Alomran Co.',
    ownerUid: params?.ownerUid || '',
    ownerEmail: params?.ownerEmail || '',
    planId: 'internal',
    billingInterval: 'internal',
    status: 'internal',
    isInternal: true,
    maxActiveUsers: INTERNAL_UNLIMITED_SEATS,
    priceUsd: 0,
    currency: 'USD',
    paypalSubscriptionId: null,
    paypalPlanId: null,
    notes: 'Grandfathered internal ABSAR workspace — exempt from commercial PayPal billing.',
    createdAt: now,
    updatedAt: now,
  };
}

export function getPlanMonthlyEquivalentUsd(
  planId: PlanId | 'internal',
  interval: BillingInterval | 'internal'
): number {
  if (planId === 'internal' || interval === 'internal') return 0;
  const plan = SAAS_PLAN_MAP[planId];
  if (!plan) return 0;
  return interval === 'yearly' ? Number((plan.yearlyPriceUsd / 12).toFixed(2)) : plan.monthlyPriceUsd;
}

export function sanitizeStatus(status: unknown): SubscriptionStatus {
  const valid: SubscriptionStatus[] = [
    'pending',
    'active',
    'past_due',
    'grace_period',
    'suspended',
    'cancelled',
    'expired',
    'internal',
  ];
  return valid.includes(status as SubscriptionStatus) ? (status as SubscriptionStatus) : 'pending';
}