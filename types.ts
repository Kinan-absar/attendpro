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

export interface WorkflowStep {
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
  | 'account_activation_needed';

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

  // ── Organizational / HR Profile Fields ──────────────────────────────────────
  managerId?: string;          // Direct reporting manager UID within company
  managerName?: string;        // Cached display name of direct reporting manager
  mobileNumber?: string;       // Mobile number preserving country code & leading zeros
  jobTitle?: string;           // Job title / designation
  joiningDate?: string;        // ISO YYYY-MM-DD

  // ── WPS / Mudad Fields ──────────────────────────────────────────────────────
  iqamaNumber?: string;        // 10-digit national/iqama ID
  bankCode?: string;           // 4-char bank short code e.g. RJHI
  ibanNumber?: string;         // 24-char SA IBAN e.g. SA1234567890123456789012
  basicSalary?: number;        // Basic salary component
  housingAllowance?: number;   // Housing allowance (0 if none)
  otherAllowances?: number;    // Other allowances (0 if none)
  // Note: deductions are calculated dynamically from attendance; stored here as
  // a manual override for fixed monthly deductions (e.g. GOSI employee share).
  fixedDeductions?: number;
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