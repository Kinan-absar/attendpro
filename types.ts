export type UserRole = 'admin' | 'employee';

export type ApprovalRole =
  | 'employee_manager'
  | 'supervisor'
  | 'project_manager'
  | 'projects_director'
  | 'hr_manager'
  | 'finance_manager'
  | 'procurement_officer'
  | 'purchase_representative'
  | 'store_manager'
  | 'ceo'
  | 'admin';

export type RequestCategory = 'employee' | 'material';
export type WorkflowCategory = RequestCategory | 'both';

export type EmployeeRequestType =
  | 'leave'
  | 'housing_allowance'
  | 'salary_advance'
  | 'business_trip'
  | 'training_request'
  | 'medical_reimbursement'
  | 'vacation_settlement'
  | 'asset_equipment'
  | 'letter_request'
  | 'change_bank_account'
  | 'position_transfer'
  | 'end_of_service'
  | 'other'
  // Legacy types kept for backward compatibility with historical requests
  | 'loan_advance'
  | 'salary_certificate'
  | 'overtime_adjustment'
  | 'shift_change'
  | 'expense_claim'
  | 'general';

export type MaterialRequestType =
  | 'site_consumables'
  | 'tools_equipment'
  | 'ppe_safety'
  | 'it_assets'
  | 'spare_parts'
  | 'office_supplies'
  | 'general';

export type RequestPriority = 'low' | 'normal' | 'high' | 'urgent';
export type RequestStatus = 'pending' | 'returned' | 'approved' | 'rejected' | 'cancelled';
export type StepStatus = 'waiting' | 'pending' | 'returned' | 'approved' | 'rejected' | 'skipped';

/** Who uploads quotations and the invoice on a material request, besides purchase representatives */
export interface PurchasingHandlers {
  roles: ApprovalRole[];
  userIds: string[];
}

export interface WorkflowStep {
  handlesPurchasing?: boolean;
  id: string;
  stepOrder: number;
  title: string;
  requiredRole: ApprovalRole;
  specificUserId?: string;
  specificUserName?: string;
  allowAdminOverride: boolean;
  slaHours?: number;
}

export interface ApprovalWorkflow {
  purchasing?: PurchasingHandlers;
  id: string;
  companyId: string;
  name: string;
  description?: string;
  requestCategory: WorkflowCategory;
  isDefault: boolean;
  active: boolean;
  steps: WorkflowStep[];
  createdByUid?: string;
  createdAt: Date;
  updatedAt?: Date;
}

export interface RequestApprovalStep {
  handlesPurchasing?: boolean;
  id: string;
  stepOrder: number;
  title: string;
  requiredRole: ApprovalRole;
  specificUserId?: string;
  specificUserName?: string;
  allowAdminOverride: boolean;
  slaHours?: number;
  status: StepStatus;
  actorUid?: string;
  actorName?: string;
  actorRole?: string;
  note?: string;
  actedAt?: string; // ISO timestamp string for deterministic array serialization
}

export interface MaterialRequestItem {
  id: string;
  name: string;
  sku?: string;
  quantity: number;
  unit: string;
  estimatedUnitCost?: number;
  notes?: string;
}

export interface RequestAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
  uploadedByUid: string;
  uploadedByName: string;
  uploadedAt: string;
}

export interface MaterialQuotation {
  id: string;
  vendorName?: string;
  notes?: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
  uploadedByUid: string;
  uploadedByName: string;
  uploadedAt: string;
}

export interface BaseRequestRecord {
  purchasing?: PurchasingHandlers;
  id: string;
  requestCode: string;
  companyId: string;
  category: RequestCategory;
  requesterId: string;
  requesterName: string;
  requesterEmployeeId: string;
  requesterDepartment: string;
  workflowId: string;
  workflowName: string;
  title: string;
  description: string;
  priority: RequestPriority;
  projectId?: string;
  projectName?: string;
  status: RequestStatus;
  currentStepIndex: number; // -1 once terminal
  currentStepTitle?: string;
  currentStepRole?: ApprovalRole | null;
  currentStepSpecificUserId?: string | null;
  currentStepAllowAdminOverride?: boolean;
  steps: RequestApprovalStep[];
  viewerUids: string[];
  rejectionReason?: string;
  returnReason?: string;
  returnedByUid?: string;
  returnedByName?: string;
  returnedAt?: string;
  resubmissionNote?: string;
  resubmittedAt?: string;
  requestDate?: string; // ISO YYYY-MM-DD
  createdAt: Date;
  updatedAt?: Date;
  completedAt?: Date;
}

export interface EmployeeRequest extends BaseRequestRecord {
  category: 'employee';
  requestType: EmployeeRequestType;
  startDate?: string; // ISO YYYY-MM-DD
  endDate?: string;   // ISO YYYY-MM-DD
  amount?: number;
  currency?: string;
  leaveCategory?: string;
  attachmentUrl?: string;
}

export interface MaterialRequest extends BaseRequestRecord {
  category: 'material';
  requestType: MaterialRequestType;
  neededByDate?: string; // ISO YYYY-MM-DD
  deliveryLocation?: string;
  items: MaterialRequestItem[];
  totalEstimatedCost: number;
  currency?: string;
  attachments?: RequestAttachment[];
  quotations?: MaterialQuotation[];
  isSingleSource?: boolean;
  singleSourceReason?: string;
  singleSourceByUid?: string;
  singleSourceByName?: string;
  singleSourceAt?: string;
  invoice?: RequestAttachment;
}

export type NotificationType =
  | 'approval_needed'
  | 'step_approved'
  | 'request_returned'
  | 'request_approved'
  | 'request_rejected'
  | 'request_cancelled'
  | 'account_activation_needed'
  | 'document_expiring';

export interface AppNotification {
  id: string;
  companyId: string;
  recipientUid: string;
  senderUid: string;
  senderName: string;
  type: NotificationType;
  title: string;
  message: string;
  requestId: string;
  requestCode: string;
  requestCategory: RequestCategory;
  link: string;
  read: boolean;
  createdAt: Date;
  readAt?: Date;
}

export interface PushSubscriptionRecord {
  id: string;
  userId: string;
  companyId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
  enabled: boolean;
  createdAt: Date;
  updatedAt?: Date;
}

export interface NotificationCapabilities {
  emailConfigured: boolean;
  emailProvider: 'smtp' | 'resend' | 'none';
  pushConfigured: boolean;
  pushPersistent?: boolean;
  vapidPublicKey: string | null;
}

export type ActivationStatus = 'pending' | 'active' | 'suspended';

export interface User {
  id: string;
  email: string;
  name: string;
  employeeId: string;
  department: string;
  role: UserRole;
  workflowRoles?: ApprovalRole[];
  disabled?: boolean;
  activationStatus?: ActivationStatus;
  avatar?: string;
  grossSalary?: number;
  company?: string;
  companyId?: string; // Unique identifier of the company
  allowedCompanies?: string[]; // Multiple companies for admin switching
  standardHours?: number; 
  disableOvertime?: boolean;
  disableDeductions?: boolean;
  isOnLeave?: boolean;
  leaveStartDate?: string; // ISO format YYYY-MM-DD
  leaveEndDate?: string;   // ISO format YYYY-MM-DD
  annualLeaveDays?: number | null;  // Yearly paid leave; empty uses the company default
  isKiosk?: boolean;         // Shared tablet account, not a person
  language?: 'en' | 'ar';     // Language for reminders sent while the app is closed
  remindersOn?: boolean;
  invitedAt?: string;         // When the last email invite went out
  inviteSent?: boolean;       // False when that email could not be sent
  joinedAt?: string;          // First sign-in after an invite
  tourDone?: boolean;         // Has seen the first look around

  // ── Organizational / HR Profile Fields ──────────────────────────────────────
  managerId?: string;          // Direct reporting manager UID within company
  managerName?: string;        // Cached display name of direct reporting manager
  mobileNumber?: string;       // Mobile number preserving country code & leading zeros
  jobTitle?: string;           // Job title / designation
  joiningDate?: string;        // ISO YYYY-MM-DD

  // ── Banking & Payroll Fields (Country-Neutral) ──────────────────────────────
  iqamaNumber?: string;        // 10-digit national/iqama ID
  bankCode?: string;           // 4-char bank short code e.g. RJHI
  ibanNumber?: string;         // 24-char SA IBAN e.g. SA1234567890123456789012
  basicSalary?: number;        // Basic salary component
  housingAllowance?: number;   // Housing allowance (0 if none)
  otherAllowances?: number;    // Other allowances (0 if none)
  // Note: deductions are calculated dynamically from attendance; stored here as
  // a manual override for fixed monthly deductions (e.g. GOSI employee share).
  fixedDeductions?: number;

  // ── Multi-Tenant Payroll Override Fields (Optional, Backward-Compatible) ───
  leavingDate?: string;              // ISO YYYY-MM-DD termination/last working day
  contractualMonthlyHours?: number;  // Explicit monthly hours override (does not reinterpret legacy standardHours)
  contractualDailyHours?: number;    // Explicit daily hours override
  standardHoursUnit?: 'daily' | 'monthly' | 'unknown'; // Optional annotation for legacy standardHours
  overtimeEligible?: boolean | null; // Explicit OT eligibility override (null/undefined falls back to !disableOvertime)
}

export type CompanyMembershipStatus = 'active' | 'pending' | 'suspended';

export interface CompanyMembership {
  id: string; // Deterministic doc ID: `${companyId}_${userId}`
  companyId: string;
  userId: string;
  role: UserRole;
  status: CompanyMembershipStatus;
  isOwner?: boolean;
  workflowRoles?: ApprovalRole[];
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeImportAudit {
  id: string;
  companyId: string;
  adminUid: string;
  adminName: string;
  adminEmail: string;
  mode: 'add_only' | 'update_existing';
  fileName: string;
  totalRows: number;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  invitationsSentCount: number;
  createdAt: Date;
}

export interface Company {
  id: string;
  name: string;
  companyName: string;
  ownerId?: string;
  ownerEmail?: string;
  ownerName?: string;
  country?: string;
  preferredLanguage?: 'en' | 'ar';
  employeeCount?: number;
  activeUserCount?: number;
  subscriptionStatus?: SubscriptionStatus;
  planId?: PlanId | 'internal';
  billingInterval?: BillingInterval | 'free' | 'internal';
  maxActiveUsers?: number;
  isInternal?: boolean;
  isFree?: boolean;
  onboardingChecklistDismissed?: boolean;
  createdAt: Date;
  updatedAt?: Date;
}

// ── Commercial SaaS & PayPal Billing Types ───────────────────────────────────
export type PaidPlanId = 'starter' | 'basic' | 'standard' | 'pro' | 'business';
export type LegacyPlanId = 'growth';
export type PlanId = 'free' | PaidPlanId | LegacyPlanId;
export type BillingInterval = 'monthly' | 'yearly';
export type SubscriptionStatus =
  | 'pending'
  | 'active'
  | 'past_due'
  | 'grace_period'
  | 'suspended'
  | 'cancelled'
  | 'expired'
  | 'internal';

export type ProvisioningStatus =
  | 'not_started'
  | 'in_progress'
  | 'completed'
  | 'retry_pending'
  | 'failed';

export interface SaasPlanDefinition {
  id: PlanId;
  nameEn: string;
  nameAr: string;
  taglineEn: string;
  taglineAr: string;
  monthlyPriceUsd: number;
  yearlyPriceUsd: number;
  maxActiveUsers: number;
  recommended?: boolean;
  isFree?: boolean;
  isLegacy?: boolean;
  featuresEn: string[];
  featuresAr: string[];
}

export interface CheckoutIntent {
  id: string;
  companyName: string;
  proposedCompanyId: string;
  ownerName: string;
  ownerEmail: string;
  country: string;
  preferredLanguage: 'en' | 'ar';
  planId: PlanId;
  billingInterval: BillingInterval;
  amountUsd: number;
  currency: 'USD';
  maxActiveUsers: number;
  acceptedTerms: boolean;
  acceptedTermsAt: string;
  acceptedPrivacy: boolean;
  existingAuthUid?: string | null;
  pendingOwnerUid?: string | null;
  authAccountCreated?: boolean;
  requiresLoginToLink?: boolean;
  paypalSubscriptionId?: string | null;
  paypalPlanId?: string | null;
  approvalUrl?: string | null;
  status: 'created' | 'awaiting_payment' | 'paid_verified' | 'provisioned' | 'expired' | 'cancelled' | 'failed';
  provisioningStatus: ProvisioningStatus;
  provisionedCompanyId?: string | null;
  provisionedOwnerUid?: string | null;
  isUpgradeFromFree?: boolean;
  upgradeCompanyId?: string | null;
  provisioningError?: string | null;
  activationEmailSent?: boolean;
  activationEmailError?: string | null;
  retryCount?: number;
  lastVerifiedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export interface SubscriptionRecord {
  companyId: string;
  companyName: string;
  ownerUid: string;
  ownerEmail: string;
  planId: PlanId | 'internal';
  billingInterval: BillingInterval | 'free' | 'internal';
  status: SubscriptionStatus;
  isInternal: boolean;
  isFree?: boolean;
  maxActiveUsers: number;
  priceUsd: number;
  currency: 'USD';
  upgradedFromFreeAt?: string | null;
  paypalSubscriptionId?: string | null;
  paypalPlanId?: string | null;
  paypalSubscriberEmail?: string | null;
  checkoutIntentId?: string | null;
  currentPeriodStart?: string | null;
  currentPeriodEnd?: string | null;
  paidThrough?: string | null;
  paidThroughTs?: any;
  nextBillingDate?: string | null;
  gracePeriodEnd?: string | null;
  gracePeriodEndTs?: any;
  reservedSeats?: number;
  activeUserCount?: number;
  cancelAtPeriodEnd?: boolean;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  pendingPlanId?: PlanId | null;
  pendingBillingInterval?: BillingInterval | null;
  lastPaymentAt?: string | null;
  lastPaymentEventTime?: string | null;
  lastPaymentAmountUsd?: number | null;
  lastWebhookEventId?: string | null;
  lastReconciledAt?: string | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BillingTransaction {
  id: string;
  companyId: string;
  subscriptionId?: string | null;
  paypalSubscriptionId?: string | null;
  paypalTransactionId?: string | null;
  paypalEventId?: string | null;
  type: 'initial_payment' | 'renewal' | 'refund' | 'reversal' | 'payment_failed' | 'plan_change' | 'manual_adjustment';
  status: 'completed' | 'pending' | 'failed' | 'refunded' | 'reversed';
  amountUsd: number;
  currency: 'USD';
  planId?: PlanId | 'internal';
  billingInterval?: BillingInterval | 'free' | 'internal';
  description: string;
  occurredAt: string;
  createdAt: string;
}

export interface PayPalWebhookEvent {
  eventId: string;
  eventType: string;
  resourceId?: string | null;
  paypalSubscriptionId?: string | null;
  companyId?: string | null;
  signatureVerified: boolean;
  processingStatus: 'received' | 'processing' | 'processed' | 'ignored' | 'failed';
  attemptCount?: number;
  leaseExpiresAt?: string | null;
  eventCreatedAt?: string | null;
  summary?: string | null;
  error?: string | null;
  receivedAt: string;
  processedAt?: string | null;
}

export interface BillingAuditLog {
  id: string;
  companyId?: string | null;
  intentId?: string | null;
  action: string;
  actorUid: string;
  actorEmail?: string | null;
  actorType: 'system' | 'webhook' | 'company_owner' | 'platform_owner';
  details: Record<string, any>;
  createdAt: string;
}

export interface PlatformDashboardMetrics {
  totalCompanies: number;
  internalCompanies: number;
  commercialCompanies: number;
  activeSubscriptions: number;
  gracePeriodSubscriptions: number;
  pastDueSubscriptions: number;
  pendingCheckouts: number;
  failedProvisioning: number;
  suspendedSubscriptions: number;
  cancelledSubscriptions: number;
  expiredSubscriptions: number;
  totalActiveUsers: number;
  estimatedMrrUsd: number;
  estimatedArrUsd: number;
  planBreakdown: Record<PlanId | 'internal', number>;
}

export interface Broadcast {
  id: string;
  title: string;
  message: string;
  type: 'info' | 'warning' | 'urgent';
  active: boolean;
  targetProjectIds?: string[];
  targetUserIds?: string[];
  createdAt: Date;
  updatedAt?: Date;
}

export interface MobilityLog {
  timestamp: Date;
  status: 'inside' | 'outside';
}

export interface AttendanceRecord {
  id: string;
  userId: string;
  userName: string;
  checkIn: Date;
  checkOut?: Date;
  /** Local calendar day of the clock-in, YYYY-MM-DD. Missing on older records. */
  day?: string;
  duration?: number;
  projectId?: string;
  location?: {
    lat: number;
    lng: number;
    accuracy?: number;
  };
  checkOutLocation?: {
    lat: number;
    lng: number;
    accuracy?: number;
  };
  autoClosed?: boolean;
  needsReview?: boolean;
  mobilityLogs?: MobilityLog[];
}

export interface Geofence {
  lat: number;
  lng: number;
  radius: number;
  enabled: boolean;
}

export interface Project {
  id: string;
  companyId?: string;
  name: string;
  geofence: Geofence;
  assignedUserIds: string[];
  employeeWorkflowId?: string;
  materialWorkflowId?: string;
}

export interface Holiday {
  id: string;
  date: string; // ISO format YYYY-MM-DD
  name: string;
}

export interface ShiftSchedule {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  workingDays: string[];
  assignedUserIds: string[];
  disableAutoClose?: boolean;
  paidBreakMinutes?: number;
  unpaidBreakMinutes?: number;
  crossesMidnight?: boolean;
}

/** One dated shift on the weekly rota. No userId means anyone can take it. */
export interface RotaShift {
  id: string;
  companyId: string;
  week: string; // Sunday of the week, YYYY-MM-DD
  day: string;  // YYYY-MM-DD
  startTime: string;
  endTime: string;
  userId: string | null;
  userName: string | null;
  projectId?: string | null;
  projectName?: string | null;
  note?: string;
  status: 'draft' | 'published';
  /** The owner has offered it to colleagues, and still holds it until someone takes it. */
  offered: boolean;
  takenFrom?: string | null;
}

/** One settings document per company for the workplace features. */
export interface WorkplaceSettings {
  companyId: string;
  /** Refuse clock-ins that name no workplace. */
  requireWorkplace: boolean;
  annualLeaveDays: number;
  /** Local hour of the morning summary, and who gets it. */
  summaryHour: number;
  summaryTo: Record<string, { email: boolean; push: boolean; lang: 'en' | 'ar' }>;
  timezone: string;
}

export interface AttendanceCorrection {
  id: string;
  companyId: string;
  userId: string;
  userName: string;
  attendanceId: string | null; // null when the whole day is missing
  projectId?: string | null;
  day: string;
  checkIn: Date;
  checkOut: Date;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  note?: string;
  decidedBy?: string;
  createdAt: Date;
}

export type PaperKind = 'id' | 'passport' | 'permit' | 'contract' | 'health' | 'licence' | 'other';

/** When someone's papers run out. Dates only: no numbers and no copies. */
export interface StaffPapers {
  id: string; // `${companyId}_${userId}`
  companyId: string;
  userId: string;
  dates: Partial<Record<PaperKind, string>>; // YYYY-MM-DD
}

/** What the top and the signature of a company's letters say. */
export interface CompanyLetterhead {
  nameEn: string;
  nameAr: string;
  /** Address, phone and registration number, as the company wants them printed. */
  details: string;
  /** A small picture, kept inside the record. */
  logo: string;
  signerName: string;
  signerTitle: string;
}

export type LetterKind = 'salary' | 'employment';

/** A letter as it was given out. It never changes afterwards, whatever happens to the staff record. */
export interface StaffLetter {
  id: string; // `${companyId}_${requestId}`
  companyId: string;
  userId: string;
  requestId: string;
  requestCode: string;
  kind: LetterKind;
  /** Empty means "to whom it may concern". */
  to: string;
  issuedOn: string;
  name: string;
  employeeId: string;
  idNumber: string;
  jobTitle: string;
  /** The same in the other language, for the other half of the letter. */
  nameOther?: string;
  jobTitleOther?: string;
  joiningDate: string;
  leavingDate: string;
  currency: string;
  grossSalary: number;
  basicSalary: number;
  housingAllowance: number;
  otherAllowances: number;
  head: CompanyLetterhead;
}

/** One person's copy of a finalized payroll month. */
export interface Payslip {
  id: string;
  companyId: string;
  companyName: string;
  userId: string;
  name: string;
  employeeId: string;
  department: string;
  periodKey: string;
  startDate: string;
  endDate: string;
  currency: string;
  basicSalary: number;
  housingAllowance: number;
  otherAllowances: number;
  grossSalary: number;
  prorationAdjustment: number;
  overtimePay: number;
  additionalEarnings: number;
  reimbursements: number;
  attendanceDeduction: number;
  fixedDeductions: number;
  otherDeductions: number;
  netPayable: number;
  daysWorked: number;
  absentDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  workedHours: number;
  overtimeHours: number;
}

export interface Checklist {
  id: string;
  companyId: string;
  title: string;
  kind: 'opening' | 'closing' | 'other';
  items: string[];
  projectId?: string | null;
  projectName?: string | null;
}

export interface ChecklistRun {
  id: string;
  checklistId: string;
  day: string;
  done: Record<string, { uid: string; name: string; at: string }>;
}

export interface MonthlyReport {
  month: string;
  year: number;
  requiredHours?: number;
  employees: {
    userId: string;
    name: string;
    totalHours: number;
    shiftCount: number;
    projectId?: string;
    flaggedCount: number;
    absentDays: number;
    expectedDays?: number;
    daysWorked?: number;
  }[];
}

export interface UserProfile {
  id: string;
  name: string;
  employeeId: string;
  avatar: string;
  department: string;
}

export interface OdooConfig {
  url?: string;
  db?: string;
  username?: string;
  password?: string;
}

export interface AIInsight {
  summary: string;
  suggestions: string[];
  trend: 'positive' | 'neutral' | 'negative';
}

// ── Multi-Tenant Payroll Policy & Calculation Engine Types ───────────────────

export type PayrollCycleType = 'calendar_month' | 'custom_cutoff';
export type ShortMonthRule = 'clamp_last_day' | 'rollover_next_month';
export type RequiredHoursMode = 'shift_based' | 'fixed_monthly' | 'employee_override';
export type DailyRateBasis = 'fixed_30' | 'calendar_days' | 'scheduled_working_days';
export type HourlyRateBasis =
  | 'fixed_monthly_hours'
  | 'scheduled_period_hours'
  | 'daily_hours_x_daily_denom';
export type AbsenceDeductionMode = 'by_day' | 'by_hour' | 'day_plus_late_hours';
export type OvertimeThresholdMode = 'daily' | 'weekly' | 'scheduled_period';
export type OvertimeFormulaType =
  | 'saudi_gross_plus_half_basic'
  | 'gross_multiplier'
  | 'basic_multiplier'
  | 'custom_hourly_rate';
export type RoundingMode = 'two_decimals' | 'half_up_whole' | 'none';
export type PayrollPeriodStatus = 'draft' | 'finalized' | 'reopened';
export type PayrollManualAbsentMode = 'additional' | 'override';

export interface PayrollPolicy {
  companyId: string;
  version: number;
  effectiveFrom: string; // ISO YYYY-MM-DD
  isConfigured: boolean; // false for brand-new companies until admin confirms monetary payroll rules
  isLegacyDefault?: boolean; // true only for synthesized in-memory fallback (never mutates DB)
  presetName?: 'standard_calendar' | 'saudi_absar_legacy' | 'custom';

  // 1. Payroll Cycle
  cycleType: PayrollCycleType;
  cutoffStartDay: number; // 1..31 (e.g. 26 for 26th -> 25th)
  shortMonthRule: ShortMonthRule;
  timezone: string; // IANA timezone, e.g. 'Asia/Riyadh', 'UTC'
  paymentDay?: number | null; // Optional day of month for pay date metadata

  // 2. Working Days & Expected Hours
  defaultWorkingDays: string[]; // ['Sunday', 'Monday', ...]
  requiredHoursMode: RequiredHoursMode;
  defaultDailyHours: number; // Used when no shift assigned and mode requires a daily figure
  defaultPaidBreakMinutes: number;
  defaultUnpaidBreakMinutes: number;
  fixedMonthlyRequiredHours: number | null; // Expected monthly hours when mode is 'fixed_monthly'
  excludeFutureDatesInActivePeriod: boolean; // Prevents marking future dates as absent

  // 3. Salary Structure & Rate Divisors (explicitly separated from expected hours!)
  currency: string; // ISO 4217 e.g. 'USD', 'SAR', 'AED', 'EUR'
  roundingMode: RoundingMode;
  dailyRateBasis: DailyRateBasis;
  hourlyRateBasis: HourlyRateBasis;
  fixedMonthlyHoursDivisor: number | null; // e.g. 240 for ABSAR; NEVER assumed globally
  prorateNewHiresAndLeavers: boolean;
  includeHolidaysAsPaid: boolean;

  // 4. Absence & Deductions
  deductionsEnabled: boolean;
  absenceDeductionMode: AbsenceDeductionMode;
  graceLateMinutes: number;
  manualAbsentMode: PayrollManualAbsentMode;
  treatMissingCheckoutAsAbsence: boolean; // Always false by policy default; flag for review instead

  // 5. Overtime
  overtimeEnabled: boolean;
  overtimeThresholdMode: OvertimeThresholdMode;
  overtimeDailyThresholdHours: number;
  overtimeWeeklyThresholdHours: number;
  overtimeFormula: OvertimeFormulaType;
  overtimeMultiplier: number; // e.g. 1.5 for generic multiplier formulas
  overtimeCustomHourlyRate: number | null;
  overtimeHolidayMultiplier: number | null; // optional multiplier for holiday/rest-day work
  overtimeRequiresApproval: boolean;
  allowOvertimeOffsetAbsence: boolean; // Must be explicitly opted in

  // 6. Export & Formula Guardrails
  /** @deprecated Ignored; kept optional solely for reading historical Firestore docs safely. */
  wpsMudadEnabled?: boolean;
  requireBasicSalaryForBasicFormulas: boolean; // True: block basic-based formulas & warn if missing

  // Audit metadata
  updatedAt?: string;
  updatedByUid?: string;
  updatedByName?: string;
  notes?: string;
}

export interface PayrollPolicyVersion {
  id: string; // `${companyId}_v${version}`
  companyId: string;
  version: number;
  effectiveFrom: string;
  policy: PayrollPolicy;
  changedByUid: string;
  changedByName: string;
  changeNote?: string;
  createdAt: string;
}

export interface PayrollPeriodBounds {
  periodKey: string; // Canonical YYYY-MM representing the period label (e.g. '2026-12' for Nov 26–Dec 25)
  year: number;
  monthIndex: number; // 0..11
  monthName: string; // English full month name e.g. 'December'
  startDate: string; // Inclusive ISO YYYY-MM-DD in company timezone
  endDate: string;   // Inclusive ISO YYYY-MM-DD in company timezone
  calendarDays: number;
  cycleType: PayrollCycleType;
  cutoffStartDay: number;
  timezone: string;
  paymentDate?: string | null;
}

export interface ApprovedLeaveEntry {
  id?: string;
  userId: string;
  startDate: string; // Inclusive ISO YYYY-MM-DD
  endDate: string;   // Inclusive ISO YYYY-MM-DD
  isPaid: boolean;
  leaveType?: string;
}

export interface PayrollAdjustmentInput {
  otherDeductions: number;
  reimbursements: number;
  additionalEarnings?: number;
  absentDays: number; // Manual absent days entry
  approvedOvertimeHours?: number | null; // Approved recorded overtime (capped at rawOvertimeHours)
  overtimeAdjustmentHours?: number | null; // Separately authorized extra overtime adjustment beyond recorded OT
  overtimeAdjustmentReason?: string; // Required reason/authorization when overtimeAdjustmentHours > 0
  unpaidLeaveDays?: number;
  notes?: string;
}

export interface PayrollAdjustmentRecord extends PayrollAdjustmentInput {
  id?: string;
  companyId: string;
  periodKey: string;
  year: number;
  month: string; // English month name for legacy compatibility
  userId: string;
  updatedAt?: string;
  updatedByUid?: string;
}

export interface PayrollAuditLog {
  id?: string;
  companyId: string;
  action: 'policy_changed' | 'adjustment_saved' | 'period_finalized' | 'period_reopened';
  periodKey?: string;
  actorUid: string;
  actorName: string;
  summary: string;
  details: Record<string, any>;
  createdAt: string;
}

export type PayrollWarningCode =
  | 'POLICY_NOT_CONFIGURED'
  | 'MISSING_SCHEDULE'
  | 'AMBIGUOUS_LEGACY_HOURS'
  | 'MISSING_BASIC_SALARY'
  | 'MISSING_GROSS_SALARY'
  | 'MISSING_CHECKOUT'
  | 'FLAGGED_ATTENDANCE'
  | 'UNPAID_BREAK_ESTIMATED'
  | 'OVERTIME_PENDING_APPROVAL'
  | 'ZERO_DENOMINATOR_GUARD'
  | 'MANUAL_ABSENCE_OVERRIDE'
  | 'NEGATIVE_NET_CLAMPED'
  | 'MID_PERIOD_PRORATION'
  | 'OUTSIDE_EMPLOYMENT_PERIOD'
  | 'MISSING_OVERTIME_APPROVAL_INPUT'
  | 'OVERTIME_APPROVAL_EXCEEDS_RECORDED'
  | 'OVERTIME_ADJUSTMENT_APPLIED'
  | 'OVERTIME_ADJUSTMENT_MISSING_REASON';

export interface PayrollWarning {
  code: PayrollWarningCode;
  severity: 'info' | 'warning' | 'error';
  userId?: string;
  employeeName?: string;
  message: string;
}

export interface PayrollEmployeeResult {
  userId: string;
  employeeId: string;
  name: string;
  department: string;
  projectId: string; // Primary project ID or 'none'
  projectHours: Record<string, number>;

  // Employment bounds within period
  activeStartDate: string | null;
  activeEndDate: string | null;
  isProrated: boolean;
  employmentActiveDays: number;

  // Layer 1: Raw Attendance
  shiftCount: number;
  incompleteShiftCount: number;
  flaggedCount: number;
  rawWorkedHours: number;
  unpaidBreakHoursDeducted: number;
  netWorkedHours: number;

  // Layer 2: Schedule Compliance & Leave
  scheduleSource: 'shift' | 'employee_override' | 'fixed_monthly' | 'policy_default' | 'missing';
  workingDaysPerWeek: number;
  scheduledWorkDays: number;
  daysWorked: number;
  holidayDays: number;
  restDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  unauthorizedAbsentDays: number;
  manualAbsentDays: number;
  totalChargedAbsentDays: number;
  scheduledHours: number;
  expectedHoursForWorkedDays: number;
  shortHours: number;
  normalHours: number;
  rawOvertimeHours: number;
  approvedOvertimeHours: number;
  overtimeAdjustmentHours: number;
  totalPayableOvertimeHours: number;
  holidayWorkedHours: number;
  restDayWorkedHours: number;
  hoursDiff: number; // netWorkedHours - scheduledHours

  // Layer 3: Compensation & Rates
  basicSalary: number;
  basicSalaryProvided: boolean;
  housingAllowance: number;
  otherAllowances: number;
  grossSalary: number;
  dailyRateDivisor: number;
  hourlyRateDivisor: number;
  dailyRate: number;
  grossHourlyRate: number;
  basicHourlyRate: number;
  overtimeHourlyRate: number;
  holidayOvertimeHourlyRate: number;

  // Earnings & Deductions Breakdown
  prorationAdjustment: number;
  absenceDeduction: number;
  shortHoursDeduction: number;
  unpaidLeaveDeduction: number;
  attendanceDeductionTotal: number;
  fixedDeductions: number;
  otherDeductions: number;
  totalDeductions: number;
  overtimePay: number;
  holidayOvertimePay: number;
  additionalEarnings: number;
  reimbursements: number;
  grossPayable: number;
  netPayable: number;

  // Flags & Audit
  deductionsApplied: boolean;
  overtimeApplied: boolean;
  hasMissingBasicForFormula: boolean;
  warnings: PayrollWarning[];
  adjustments: PayrollAdjustmentInput;
}

export interface PayrollCalculationTotals {
  employeeCount: number;
  totalWorkedHours: number;
  totalScheduledHours: number;
  totalShortHours: number;
  totalApprovedOvertimeHours: number;
  totalOvertimeAdjustmentHours?: number;
  totalPayableOvertimeHours?: number;
  totalAbsentDays: number;
  totalIncompleteShifts: number;
  totalGrossSalary: number;
  totalProrationAdjustment: number;
  totalAbsenceDeduction: number;
  totalShortHoursDeduction: number;
  totalUnpaidLeaveDeduction: number;
  totalFixedDeductions: number;
  totalOtherDeductions: number;
  totalDeductions: number;
  totalOvertimePay: number;
  totalAdditionalEarnings: number;
  totalReimbursements: number;
  totalNetPayable: number;
}

export interface PayrollCalculationResult {
  companyId: string;
  period: PayrollPeriodBounds;
  policySnapshot: PayrollPolicy;
  employees: PayrollEmployeeResult[];
  totals: PayrollCalculationTotals;
  warnings: PayrollWarning[];
  generatedAt: string;
}

export interface PayrollPeriodSnapshot {
  id: string; // `${companyId}_${periodKey}`
  companyId: string;
  periodKey: string;
  period: PayrollPeriodBounds;
  status: PayrollPeriodStatus;
  policyVersion: number;
  policySnapshot: PayrollPolicy;
  totals: PayrollCalculationTotals;
  employees: PayrollEmployeeResult[];
  warnings: PayrollWarning[];
  finalizedAt?: string;
  finalizedByUid?: string;
  finalizedByName?: string;
  reopenedAt?: string;
  reopenedByUid?: string;
  reopenedByName?: string;
  reopenReason?: string;
  sourceDataIncomplete?: boolean;
  updatedAt: string;
}