import type {
  BillingInterval,
  LegacyPlanId,
  PaidPlanId,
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
export const FREE_PLAN_MAX_USERS = 5;

export const PAID_PLAN_IDS: readonly PaidPlanId[] = [
  'starter',
  'basic',
  'standard',
  'pro',
  'business',
] as const;

export const SAAS_PLANS: readonly SaasPlanDefinition[] = [
  {
    id: 'free',
    nameEn: 'Free',
    nameAr: 'المجانية',
    taglineEn: 'Permanent free workspace for small teams getting started — no card required.',
    taglineAr: 'مساحة عمل مجانية دائمة للفرق الصغيرة — دون بطاقة دفع.',
    monthlyPriceUsd: 0,
    yearlyPriceUsd: 0,
    maxActiveUsers: FREE_PLAN_MAX_USERS,
    isFree: true,
    featuresEn: [
      'Up to 5 active users (admins + employees)',
      'GPS geofenced check-in & check-out',
      'Shift schedules & holiday calendar',
      'Employee & material requests with workflows',
      'Projects, reports & attachments',
      'Email & push notifications · AR / EN',
    ],
    featuresAr: [
      'حتى 5 مستخدمين نشطين (مدراء + موظفون)',
      'تسجيل الحضور والانصراف بالنطاق الجغرافي',
      'جداول الورديات وتقويم الإجازات',
      'طلبات الموظفين والمواد وسلاسل الموافقات',
      'المشاريع والتقارير والمرفقات',
      'إشعارات البريد والمتصفح · عربي / إنجليزي',
    ],
  },
  {
    id: 'starter',
    nameEn: 'Starter',
    nameAr: 'البداية',
    taglineEn: 'For small growing teams ready to manage attendance and approvals.',
    taglineAr: 'للفرق النامية لإدارة الحضور والموافقات بسهولة.',
    monthlyPriceUsd: 19,
    yearlyPriceUsd: 190,
    maxActiveUsers: 20,
    featuresEn: [
      'Up to 20 active users (admins + employees)',
      'Everything in Free',
      'GPS geofenced multi-project tracking',
      'Employee & material approval workflows',
      'Attendance reports & Excel exports',
      'Priority PayPal self-service billing',
    ],
    featuresAr: [
      'حتى 20 مستخدماً نشطاً (مدراء + موظفون)',
      'كل مزايا الباقة المجانية',
      'تتبع حضور متعدد المشاريع بالنطاق الجغرافي',
      'سلاسل موافقات طلبات الموظفين والمواد',
      'تقارير الحضور وتصدير Excel',
      'إدارة ذاتية للفوترة عبر PayPal',
    ],
  },
  {
    id: 'basic',
    nameEn: 'Basic',
    nameAr: 'الأساسية',
    taglineEn: 'Ideal for active teams coordinating multiple worksites and shifts.',
    taglineAr: 'مثالية للفرق النشطة التي تدير عدة مواقع وورديات.',
    monthlyPriceUsd: 39,
    yearlyPriceUsd: 390,
    maxActiveUsers: 50,
    featuresEn: [
      'Up to 50 active users (admins + employees)',
      'Everything in Starter',
      'Bulk Excel employee onboarding',
      'Multi-level approval routing',
      'Company-wide announcements & alerts',
      'Protected private HR & banking records',
    ],
    featuresAr: [
      'حتى 50 مستخدماً نشطاً (مدراء + موظفون)',
      'كل مزايا باقة البداية',
      'استيراد الموظفين الجماعي عبر Excel',
      'توجيه موافقات متعدد المستويات',
      'إعلانات وتنبيهات على مستوى الشركة',
      'سجلات رواتب وبنوك خاصة ومحمية',
    ],
  },
  {
    id: 'standard',
    nameEn: 'Standard',
    nameAr: 'القياسية',
    taglineEn: 'Built for established companies running full operations across teams.',
    taglineAr: 'مصممة للشركات المستقرة لإدارة العمليات عبر عدة فرق.',
    monthlyPriceUsd: 69,
    yearlyPriceUsd: 690,
    maxActiveUsers: 100,
    recommended: true,
    featuresEn: [
      'Up to 100 active users (admins + employees)',
      'Everything in Basic',
      'Multi-project geofences & staff assignment',
      'Procurement & material quote workflows',
      'Attendance analytics & payroll prep exports',
      'Full import & billing audit trails',
    ],
    featuresAr: [
      'حتى 100 مستخدم نشط (مدراء + موظفون)',
      'كل مزايا الباقة الأساسية',
      'نطاقات جغرافية متعددة وتوزيع الموظفين',
      'سير عمل المشتريات وعروض أسعار المواد',
      'تحليلات الحضور وتصدير إعداد الرواتب',
      'سجلات تدقيق كاملة للاستيراد والفوترة',
    ],
  },
  {
    id: 'pro',
    nameEn: 'Pro',
    nameAr: 'الاحترافية',
    taglineEn: 'For larger operations requiring high user capacity and coordination.',
    taglineAr: 'للعمليات الكبيرة التي تحتاج سعة مستخدمين أعلى وتنسيقاً شاملاً.',
    monthlyPriceUsd: 99,
    yearlyPriceUsd: 990,
    maxActiveUsers: 150,
    featuresEn: [
      'Up to 150 active users (admins + employees)',
      'Everything in Standard',
      'High-capacity project & shift management',
      'Targeted project & user broadcasts',
      'Role-based approval delegation',
      'Self-service seat & plan upgrades',
    ],
    featuresAr: [
      'حتى 150 مستخدماً نشطاً (مدراء + موظفون)',
      'كل مزايا الباقة القياسية',
      'إدارة مشاريع وورديات بسعة عالية',
      'تعميمات موجهة حسب المشروع أو المستخدم',
      'توزيع صلاحيات الموافقات حسب الأدوار',
      'ترقية ذاتية للمقاعد والباقة',
    ],
  },
  {
    id: 'business',
    nameEn: 'Business',
    nameAr: 'الأعمال',
    taglineEn: 'Full-scale employee & operations management for major organizations.',
    taglineAr: 'إدارة متكاملة للموظفين والعمليات للمؤسسات الكبرى.',
    monthlyPriceUsd: 149,
    yearlyPriceUsd: 1490,
    maxActiveUsers: 300,
    featuresEn: [
      'Up to 300 active users (admins + employees)',
      'Everything in Pro',
      'Large-organization multi-tenant isolation',
      'Dedicated private HR, Iqama & banking vault',
      'Priority onboarding & reconciliation support',
      'Full self-service billing & seat controls',
    ],
    featuresAr: [
      'حتى 300 مستخدم نشط (مدراء + موظفون)',
      'كل مزايا الباقة الاحترافية',
      'عزل مؤسسي متكامل لبيانات الشركة',
      'حفظ محمي لبيانات الموارد البشرية والبنوك',
      'أولوية الدعم وتحديث الاشتراكات',
      'تحكم ذاتي كامل بالفوترة والمقاعد',
    ],
  },
] as const;

export const PAID_SAAS_PLANS: readonly SaasPlanDefinition[] = SAAS_PLANS.filter((p) => !p.isFree);

export const ENTERPRISE_PLAN = {
  id: 'enterprise' as const,
  nameEn: 'Enterprise',
  nameAr: 'المؤسسات',
  taglineEn: 'Custom user limits, dedicated onboarding, and tailored commercial terms.',
  taglineAr: 'عدد مستخدمين مخصص وإعداد متكامل واتفاقيات مرنة تناسب مؤسستك.',
  usersLabelEn: 'Custom',
  usersLabelAr: 'مخصص',
  priceLabelEn: 'Contact Sales',
  priceLabelAr: 'تواصل مع المبيعات',
  featuresEn: [
    'Custom active user capacity (300+)',
    'Dedicated account setup & migration assistance',
    'Custom billing arrangements',
    'Priority technical support',
  ],
  featuresAr: [
    'سعة مستخدمين مخصصة (أكثر من 300)',
    'دعم مخصص للإعداد ونقل البيانات',
    'ترتيبات فوترة مخصصة',
    'أولوية في الدعم الفني',
  ],
} as const;

/**
 * Legacy plans preserved strictly for existing live subscribers, historical records,
 * and PayPal webhook reconciliation. Never displayed on the public pricing page.
 */
export const LEGACY_SAAS_PLANS: Record<LegacyPlanId, SaasPlanDefinition> = {
  growth: {
    id: 'growth',
    nameEn: 'Growth (Legacy)',
    nameAr: 'النمو (سابقة)',
    taglineEn: 'Legacy plan preserved for existing subscribers.',
    taglineAr: 'باقة سابقة محفوظة للمشتركين الحاليين.',
    monthlyPriceUsd: 89,
    yearlyPriceUsd: 890,
    maxActiveUsers: 75,
    isLegacy: true,
    featuresEn: [
      'Up to 75 active users (admins + employees)',
      'Legacy commercial pricing preserved',
    ],
    featuresAr: [
      'حتى 75 مستخدماً نشطاً (مدراء + موظفون)',
      'تسعير الباقة السابقة محفوظ للمشتركين الحاليين',
    ],
  },
};

/**
 * Historical pricing/limits for renamed or repriced legacy PayPal plan IDs.
 * Used strictly when reconciling existing subscribers on old PayPal plan IDs
 * so their stored price/seats are NEVER accidentally overwritten with new pricing.
 */
export const LEGACY_PAYPAL_PLAN_SPECS: Record<
  `${'starter' | 'growth' | 'business'}_${BillingInterval}`,
  { planId: 'starter' | 'growth' | 'business'; maxActiveUsers: number; monthlyPriceUsd: number; yearlyPriceUsd: number }
> = {
  starter_monthly: { planId: 'starter', maxActiveUsers: 20, monthlyPriceUsd: 39, yearlyPriceUsd: 390 },
  starter_yearly: { planId: 'starter', maxActiveUsers: 20, monthlyPriceUsd: 39, yearlyPriceUsd: 390 },
  growth_monthly: { planId: 'growth', maxActiveUsers: 75, monthlyPriceUsd: 89, yearlyPriceUsd: 890 },
  growth_yearly: { planId: 'growth', maxActiveUsers: 75, monthlyPriceUsd: 89, yearlyPriceUsd: 890 },
  business_monthly: { planId: 'business', maxActiveUsers: 200, monthlyPriceUsd: 159, yearlyPriceUsd: 1590 },
  business_yearly: { planId: 'business', maxActiveUsers: 200, monthlyPriceUsd: 159, yearlyPriceUsd: 1590 },
};

export const SAAS_PLAN_MAP: Record<PlanId, SaasPlanDefinition> = {
  free: SAAS_PLANS[0],
  starter: SAAS_PLANS[1],
  basic: SAAS_PLANS[2],
  standard: SAAS_PLANS[3],
  pro: SAAS_PLANS[4],
  business: SAAS_PLANS[5],
  growth: LEGACY_SAAS_PLANS.growth,
};

export function isPaidPlanId(value: unknown): value is PaidPlanId {
  return (
    value === 'starter' ||
    value === 'basic' ||
    value === 'standard' ||
    value === 'pro' ||
    value === 'business'
  );
}

export function isLegacyPlanId(value: unknown): value is LegacyPlanId {
  return value === 'growth';
}

export function isValidPlanId(value: unknown): value is PlanId {
  return value === 'free' || isPaidPlanId(value) || isLegacyPlanId(value);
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

export function getPlanPriceUsd(planId: PlanId, interval: BillingInterval | 'free'): number {
  if (planId === 'free' || interval === 'free') return 0;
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

export function isFreeCompanySub(
  sub: Partial<Pick<SubscriptionRecord, 'planId' | 'isFree' | 'isInternal' | 'status'>> | null | undefined
): boolean {
  if (!sub || sub.isInternal || sub.status === 'internal') return false;
  return sub.planId === 'free' && sub.isFree === true;
}

/**
 * Determines whether a company's subscription allows normal operational writes
 * (attendance check-in, new requests, creating projects/shifts, etc.).
 * Read access and owner billing recovery are ALWAYS preserved.
 * Permanent Free plans (up to 5 active users) are operational as long as status === 'active'.
 * Missing commercial subscription records do NOT grant free operational access.
 */
export function isSubscriptionOperational(
  sub:
    | (Pick<SubscriptionRecord, 'status' | 'isInternal'> &
        Partial<Pick<SubscriptionRecord, 'isFree' | 'planId' | 'maxActiveUsers' | 'paidThrough' | 'gracePeriodEnd'>>)
    | null
    | undefined,
  nowMs = Date.now(),
  companyId?: string | null
): boolean {
  if (isInternalCompanySub(companyId, sub)) return true;
  if (!sub) return false;
  if (isFreeCompanySub(sub)) {
    const maxUsers = Number(sub.maxActiveUsers ?? 0);
    return sub.status === 'active' && maxUsers > 0 && maxUsers <= FREE_PLAN_MAX_USERS;
  }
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
  sub: Pick<SubscriptionRecord, 'status' | 'isInternal' | 'isFree' | 'planId' | 'paidThrough' | 'gracePeriodEnd'> | null | undefined,
  nowMs = Date.now()
): 'none' | 'grace_period' | 'cancelled_active' | 'past_due' | 'suspended' | 'expired' | 'pending' {
  if (!sub || sub.isInternal || sub.status === 'internal') return 'none';
  if (isFreeCompanySub(sub) && sub.status === 'active') return 'none';
  if (sub.status === 'active') return 'none';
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
  const label = planId && planId !== 'internal' ? SAAS_PLAN_MAP[planId]?.nameEn || planId : 'current';
  return `You have reached the maximum number of active users (${maxActiveUsers}) allowed under your ${label} plan. Please upgrade your subscription to add more employees.`;
}

export function getSuggestedUpgradePlan(currentPlanId: PlanId | 'internal' | undefined): PaidPlanId | null {
  if (!currentPlanId || currentPlanId === 'free') return 'starter';
  if (currentPlanId === 'starter') return 'basic';
  if (currentPlanId === 'basic') return 'standard';
  if (currentPlanId === 'growth') return 'standard';
  if (currentPlanId === 'standard') return 'pro';
  if (currentPlanId === 'pro') return 'business';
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

export function buildFreeSubscription(params: {
  companyId: string;
  companyName: string;
  ownerUid: string;
  ownerEmail: string;
  nowIso?: string;
}): SubscriptionRecord {
  const now = params.nowIso || new Date().toISOString();
  return {
    companyId: normalizeCompanyCode(params.companyId),
    companyName: params.companyName,
    ownerUid: params.ownerUid,
    ownerEmail: params.ownerEmail,
    planId: 'free',
    billingInterval: 'free',
    status: 'active',
    isInternal: false,
    isFree: true,
    maxActiveUsers: FREE_PLAN_MAX_USERS,
    priceUsd: 0,
    currency: 'USD',
    paypalSubscriptionId: null,
    paypalPlanId: null,
    paidThrough: null,
    paidThroughTs: null,
    nextBillingDate: null,
    gracePeriodEnd: null,
    gracePeriodEndTs: null,
    reservedSeats: 0,
    activeUserCount: 1,
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    notes: 'Permanent Free workspace — up to 5 active users, no PayPal required.',
    createdAt: now,
    updatedAt: now,
  };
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
    isFree: false,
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
  interval: BillingInterval | 'free' | 'internal',
  storedPriceUsd?: number | null
): number {
  if (planId === 'internal' || planId === 'free' || interval === 'internal' || interval === 'free') {
    return 0;
  }
  const hasStoredPrice =
    typeof storedPriceUsd === 'number' && Number.isFinite(storedPriceUsd) && storedPriceUsd > 0;
  if (hasStoredPrice) {
    return interval === 'yearly'
      ? Number((storedPriceUsd / 12).toFixed(2))
      : Number(storedPriceUsd.toFixed(2));
  }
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