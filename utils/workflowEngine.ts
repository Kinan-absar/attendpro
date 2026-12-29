import type {
  ApprovalRole,
  ApprovalWorkflow,
  BaseRequestRecord,
  MaterialRequestItem,
  Project,
  PurchasingHandlers,
  RequestApprovalStep,
  RequestCategory,
  User,
  WorkflowStep,
} from '../types.js';

export const APPROVAL_ROLES: { value: ApprovalRole; labelKey: string; defaultLabel: string }[] = [
  { value: 'employee_manager', labelKey: 'roleEmployeeManager', defaultLabel: "Employee's Manager" },
  { value: 'hr_manager', labelKey: 'roleHrManager', defaultLabel: 'HR Manager' },
  { value: 'finance_manager', labelKey: 'roleFinanceManager', defaultLabel: 'Finance Manager' },
  { value: 'purchase_representative', labelKey: 'rolePurchaseRepresentative', defaultLabel: 'Purchase Rep' },
  { value: 'store_manager', labelKey: 'roleStoreManager', defaultLabel: 'Store Manager' },
  { value: 'project_manager', labelKey: 'roleProjectManager', defaultLabel: 'Project Manager' },
  { value: 'projects_director', labelKey: 'roleProjectsDirector', defaultLabel: 'Projects Director' },
  { value: 'ceo', labelKey: 'roleCeo', defaultLabel: 'CEO' },
  { value: 'supervisor', labelKey: 'roleSupervisor', defaultLabel: 'Site / Direct Supervisor' },
  { value: 'procurement_officer', labelKey: 'roleProcurementOfficer', defaultLabel: 'Procurement Officer' },
  { value: 'admin', labelKey: 'roleCompanyAdmin', defaultLabel: 'Company Admin' },
];

export const MAX_WORKFLOW_STEPS = 10;
export const MAX_MATERIAL_ITEMS = 50;
export const MAX_VIEWER_UIDS = 50;
export const MIN_MATERIAL_DELIVERY_DAYS = 3;
export const REQUIRED_MATERIAL_QUOTATIONS = 3;
export const MAX_MATERIAL_QUOTATIONS = 5;
export const MAX_MATERIAL_ATTACHMENTS = 3;

export const EXPANDED_MATERIAL_UNITS: { value: string; labelKey: string; fallback: string }[] = [
  { value: 'pcs', labelKey: 'unitPcs', fallback: 'pcs' },
  { value: 'unit', labelKey: 'unitUnit', fallback: 'Unit' },
  { value: 'box', labelKey: 'unitBox', fallback: 'Box' },
  { value: 'carton', labelKey: 'unitCarton', fallback: 'Carton' },
  { value: 'pack', labelKey: 'unitPack', fallback: 'Pack' },
  { value: 'set', labelKey: 'unitSet', fallback: 'Set' },
  { value: 'pair', labelKey: 'unitPair', fallback: 'Pair' },
  { value: 'bag', labelKey: 'unitBag', fallback: 'Bag' },
  { value: 'roll', labelKey: 'unitRoll', fallback: 'Roll' },
  { value: 'sheet', labelKey: 'unitSheet', fallback: 'Sheet' },
  { value: 'pallet', labelKey: 'unitPallet', fallback: 'Pallet' },
  { value: 'kg', labelKey: 'unitKg', fallback: 'kg' },
  { value: 'g', labelKey: 'unitGram', fallback: 'g' },
  { value: 'ton', labelKey: 'unitTon', fallback: 'Ton' },
  { value: 'm', labelKey: 'unitMeter', fallback: 'm' },
  { value: 'cm', labelKey: 'unitCm', fallback: 'cm' },
  { value: 'sqm', labelKey: 'unitSqm', fallback: 'm²' },
  { value: 'cbm', labelKey: 'unitCbm', fallback: 'm³' },
  { value: 'ltr', labelKey: 'unitLiter', fallback: 'ltr' },
  { value: 'gal', labelKey: 'unitGal', fallback: 'Gallon' },
];

export function formatLocalDateYmd(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseLocalDateYmd(dateStr: string | undefined): Date {
  const clean = (dateStr || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const [y, m, d] = clean.split('-').map(Number);
    const parsed = new Date(y, m - 1, d);
    if (parsed.getFullYear() === y && parsed.getMonth() === m - 1 && parsed.getDate() === d) {
      return parsed;
    }
  }
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export function getMinMaterialDeliveryDate(
  baseDate: Date = new Date(),
  minDays: number = MIN_MATERIAL_DELIVERY_DAYS
): string {
  const target = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + minDays);
  return formatLocalDateYmd(target);
}

export function isValidMaterialDeliveryDate(
  dateStr: string | undefined,
  baseDate: Date = new Date(),
  minDays: number = MIN_MATERIAL_DELIVERY_DAYS
): boolean {
  const clean = (dateStr || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return false;
  const [y, m, d] = clean.split('-').map(Number);
  const parsed = new Date(y, m - 1, d);
  if (parsed.getFullYear() !== y || parsed.getMonth() !== m - 1 || parsed.getDate() !== d) {
    return false;
  }
  const minDateStr = getMinMaterialDeliveryDate(baseDate, minDays);
  return clean >= minDateStr;
}

export function getUserEffectiveApprovalRoles(user: Pick<User, 'role' | 'workflowRoles'> | null | undefined): ApprovalRole[] {
  if (!user) return [];
  const roles = new Set<ApprovalRole>(Array.isArray(user.workflowRoles) ? user.workflowRoles : []);
  if (user.role === 'admin') {
    roles.add('admin');
  }
  return Array.from(roles);
}

export function userHasApprovalRole(
  user: Pick<User, 'role' | 'workflowRoles'> | null | undefined
): boolean {
  return getUserEffectiveApprovalRoles(user).length > 0;
}

export function canUserUploadMaterialQuotations(
  user: Pick<User, 'role' | 'workflowRoles'> | null | undefined
): boolean {
  if (!user) return false;
  const roles = getUserEffectiveApprovalRoles(user);
  return roles.includes('purchase_representative') || roles.includes('procurement_officer');
}

/** The people behind the steps marked "handles quotations and the invoice". Undefined when no step is marked. */
export function purchasingHandlersOf(
  steps: Array<Pick<WorkflowStep, 'requiredRole' | 'specificUserId' | 'handlesPurchasing'>>
): PurchasingHandlers | undefined {
  const marked = steps.filter((s) => s.handlesPurchasing);
  if (marked.length === 0) return undefined;
  const userIds = marked.map((s) => s.specificUserId?.trim() || '').filter(Boolean);
  const roles = marked.filter((s) => !s.specificUserId?.trim()).map((s) => s.requiredRole);
  return { roles: Array.from(new Set(roles)), userIds: Array.from(new Set(userIds)) };
}

/** May this person upload quotations, and later the invoice, on this one request? */
export function canUserHandlePurchasing(
  request: Pick<BaseRequestRecord, 'category' | 'companyId' | 'purchasing'>,
  user: Pick<User, 'id' | 'role' | 'workflowRoles' | 'companyId'> | null | undefined
): boolean {
  if (!user || request.category !== 'material') return false;
  if ((request.companyId || '').trim().toUpperCase() !== (user.companyId || '').trim().toUpperCase()) return false;
  if (canUserUploadMaterialQuotations(user)) return true;
  const { roles = [], userIds = [] } = request.purchasing || {};
  return userIds.includes(user.id) || getUserEffectiveApprovalRoles(user).some((r) => roles.includes(r));
}

export function canViewMaterialProcurementDetails(
  request: Pick<BaseRequestRecord, 'category' | 'companyId' | 'steps'>,
  user: Pick<User, 'id' | 'role' | 'workflowRoles' | 'companyId'> | null | undefined
): boolean {
  if (!user || request.category !== 'material') return false;
  const reqCid = (request.companyId || '').trim().toUpperCase();
  const userCid = (user.companyId || '').trim().toUpperCase();
  if (reqCid && userCid && reqCid !== userCid) return false;
  if (user.role === 'admin') return true;
  if (canUserUploadMaterialQuotations(user)) return true;
  return (
    Array.isArray(request.steps) &&
    request.steps.some(
      (step) => step.actorUid === user.id || userMatchesStepRequirement(step, user)
    )
  );
}

export function getMaterialQuotationStatus(req: {
  quotations?: unknown[];
  isSingleSource?: boolean;
  invoice?: { dataUrl?: string } | null;
}): {
  count: number;
  required: number;
  remaining: number;
  isSingleSource: boolean;
  isComplete: boolean;
  hasInvoice: boolean;
} {
  const count = Array.isArray(req.quotations) ? req.quotations.length : 0;
  const isSingleSource = Boolean(req.isSingleSource);
  const remaining = isSingleSource ? 0 : Math.max(0, REQUIRED_MATERIAL_QUOTATIONS - count);
  return {
    count,
    required: REQUIRED_MATERIAL_QUOTATIONS,
    remaining,
    isSingleSource,
    isComplete: isSingleSource || count >= REQUIRED_MATERIAL_QUOTATIONS,
    hasInvoice: Boolean(req.invoice && req.invoice.dataUrl),
  };
}

export function getUserAssignedProjects(
  userId: string | undefined,
  projects: Project[]
): Project[] {
  if (!userId) return [];
  return projects.filter(
    (p) => Array.isArray(p.assignedUserIds) && p.assignedUserIds.includes(userId)
  );
}

export type WorkflowResolutionSource = 'project' | 'default' | 'fallback' | 'none';

export function resolveWorkflowForProject(
  category: RequestCategory,
  projectId: string | undefined,
  projects: Project[],
  workflows: ApprovalWorkflow[]
): {
  workflow: ApprovalWorkflow | null;
  source: WorkflowResolutionSource;
  project: Project | null;
} {
  const compatibleActive = workflows.filter(
    (w) => w.active && (w.requestCategory === category || w.requestCategory === 'both')
  );
  const project = projectId ? projects.find((p) => p.id === projectId) || null : null;

  if (project) {
    const boundId = (
      category === 'employee' ? project.employeeWorkflowId : project.materialWorkflowId
    )?.trim();
    if (boundId) {
      const boundWorkflow = compatibleActive.find((w) => w.id === boundId);
      if (boundWorkflow) {
        return { workflow: boundWorkflow, source: 'project', project };
      }
    }
  }

  const defaultWorkflow = compatibleActive.find((w) => w.isDefault);
  if (defaultWorkflow) {
    return { workflow: defaultWorkflow, source: 'default', project };
  }

  if (compatibleActive.length > 0) {
    return { workflow: compatibleActive[0], source: 'fallback', project };
  }

  return { workflow: null, source: 'none', project };
}

export function userIsAssignedStepApprover(
  step: Pick<RequestApprovalStep, 'requiredRole' | 'specificUserId'>,
  user: Pick<User, 'id' | 'role' | 'workflowRoles' | 'companyId'> | null | undefined
): boolean {
  if (!user) return false;
  if (step.specificUserId && step.specificUserId.trim().length > 0) {
    return user.id === step.specificUserId.trim();
  }
  const effectiveRoles = getUserEffectiveApprovalRoles(user);
  return effectiveRoles.includes(step.requiredRole);
}

export function userMatchesStepRequirement(
  step: Pick<RequestApprovalStep, 'requiredRole' | 'specificUserId' | 'allowAdminOverride'>,
  user: Pick<User, 'id' | 'role' | 'workflowRoles' | 'companyId'> | null | undefined
): boolean {
  if (!user) return false;
  if (step.allowAdminOverride && user.role === 'admin') {
    return true;
  }
  return userIsAssignedStepApprover(step, user);
}

export function canUserActOnRequest(
  request: Pick<BaseRequestRecord, 'status' | 'companyId' | 'currentStepIndex' | 'steps'>,
  user: Pick<User, 'id' | 'role' | 'workflowRoles' | 'companyId'> | null | undefined
): boolean {
  if (!user) return false;
  if (request.status !== 'pending') return false;
  const reqCid = (request.companyId || '').trim().toUpperCase();
  const userCid = (user.companyId || '').trim().toUpperCase();
  if (reqCid && userCid && reqCid !== userCid) return false;
  if (request.currentStepIndex < 0 || request.currentStepIndex >= request.steps.length) return false;
  const activeStep = request.steps[request.currentStepIndex];
  if (!activeStep || activeStep.status !== 'pending') return false;
  return userMatchesStepRequirement(activeStep, user);
}

export function canUserCorrectReturnedRequest(
  request: Pick<BaseRequestRecord, 'status' | 'companyId' | 'requesterId'>,
  user: Pick<User, 'id' | 'companyId'> | null | undefined
): boolean {
  if (!user || !user.id) return false;
  if (request.status !== 'returned') return false;
  if (request.requesterId !== user.id) return false;
  const reqCid = (request.companyId || '').trim().toUpperCase();
  const userCid = (user.companyId || '').trim().toUpperCase();
  if (reqCid && userCid && reqCid !== userCid) return false;
  return true;
}

export interface WorkflowInitializationOptions {
  requesterManagerId?: string;
  requesterManagerName?: string;
}

export function initializeRequestStepsFromWorkflow(
  workflow: ApprovalWorkflow,
  options?: WorkflowInitializationOptions
): {
  steps: RequestApprovalStep[];
  currentStepIndex: number;
  currentStepTitle: string;
  currentStepRole: ApprovalRole;
  currentStepSpecificUserId: string | null;
  currentStepAllowAdminOverride: boolean;
} {
  if (!workflow.steps || workflow.steps.length === 0) {
    throw new Error('Selected workflow must define at least one approval step.');
  }
  if (workflow.steps.length > MAX_WORKFLOW_STEPS) {
    throw new Error(`Workflows cannot exceed ${MAX_WORKFLOW_STEPS} approval steps.`);
  }

  const managerId = options?.requesterManagerId?.trim() || '';
  const managerName = options?.requesterManagerName?.trim() || '';

  const ordered = [...workflow.steps].sort((a, b) => a.stepOrder - b.stepOrder);
  const steps: RequestApprovalStep[] = ordered.map((s, idx) => {
    const resolvedSpecificUserId =
      s.specificUserId?.trim() ||
      (s.requiredRole === 'employee_manager' && managerId ? managerId : undefined);
    const resolvedSpecificUserName =
      s.specificUserId?.trim()
        ? s.specificUserName
        : s.requiredRole === 'employee_manager' && managerId
          ? managerName || s.specificUserName
          : s.specificUserName;

    return {
      id: s.id || `step-${idx + 1}`,
      stepOrder: idx + 1,
      title: s.title.trim(),
      requiredRole: s.requiredRole,
      ...(resolvedSpecificUserId ? { specificUserId: resolvedSpecificUserId } : {}),
      ...(resolvedSpecificUserName ? { specificUserName: resolvedSpecificUserName } : {}),
      allowAdminOverride: Boolean(s.allowAdminOverride),
      ...(s.handlesPurchasing ? { handlesPurchasing: true } : {}),
      ...(typeof s.slaHours === 'number' && s.slaHours > 0 ? { slaHours: s.slaHours } : {}),
      status: idx === 0 ? 'pending' : 'waiting',
    };
  });

  const first = steps[0];
  return {
    steps,
    currentStepIndex: 0,
    currentStepTitle: first.title,
    currentStepRole: first.requiredRole,
    currentStepSpecificUserId: first.specificUserId || null,
    currentStepAllowAdminOverride: first.allowAdminOverride,
  };
}

export function computeViewerUids(
  requesterId: string,
  steps: Array<Pick<WorkflowStep, 'requiredRole' | 'specificUserId'>>,
  companyUsers: Array<Pick<User, 'id' | 'role' | 'workflowRoles'>>,
  category?: RequestCategory
): string[] {
  const viewerSet = new Set<string>();
  if (requesterId) viewerSet.add(requesterId);

  const requiredRoles = new Set<ApprovalRole>();
  const specificIds = new Set<string>();
  for (const step of steps) {
    requiredRoles.add(step.requiredRole);
    if (step.specificUserId) specificIds.add(step.specificUserId);
  }
  if (category === 'material') {
    requiredRoles.add('purchase_representative');
    requiredRoles.add('procurement_officer');
  }

  for (const u of companyUsers) {
    if (!u.id) continue;
    if (u.role === 'admin' || specificIds.has(u.id)) {
      viewerSet.add(u.id);
      continue;
    }
    const roles = getUserEffectiveApprovalRoles(u);
    if (roles.some((r) => requiredRoles.has(r))) {
      viewerSet.add(u.id);
    }
  }

  return Array.from(viewerSet).slice(0, MAX_VIEWER_UIDS);
}

export function applyStepDecision<T extends BaseRequestRecord>(
  request: T,
  actor: Pick<User, 'id' | 'name' | 'role' | 'workflowRoles' | 'companyId'>,
  decision: 'approve' | 'reject',
  note?: string,
  nowIso: string = new Date().toISOString()
): {
  status: BaseRequestRecord['status'];
  currentStepIndex: number;
  currentStepTitle: string;
  currentStepRole: ApprovalRole | null;
  currentStepSpecificUserId: string | null;
  currentStepAllowAdminOverride: boolean;
  steps: RequestApprovalStep[];
  rejectionReason?: string;
  completedNow: boolean;
} {
  if (request.status !== 'pending') {
    throw new Error(`Cannot act on a request with status "${request.status}".`);
  }
  if (!canUserActOnRequest(request, actor)) {
    throw new Error('PERMISSION_DENIED: Your assigned roles do not match the active approval step.');
  }

  const cleanNote = (note || '').trim().slice(0, 1000);
  if (decision === 'reject' && !cleanNote) {
    throw new Error('Please enter a reason when rejecting a request.');
  }

  const idx = request.currentStepIndex;
  const currentStep = request.steps[idx];
  const actorRoles = getUserEffectiveApprovalRoles(actor);
  const isSpecificAssignee =
    Boolean(currentStep.specificUserId) && actor.id === currentStep.specificUserId!.trim();
  const resolvedActorRole = actorRoles.includes(currentStep.requiredRole)
    ? currentStep.requiredRole
    : isSpecificAssignee
      ? currentStep.requiredRole
      : actor.role === 'admin'
        ? 'admin'
        : actorRoles[0] || actor.role;

  const updatedSteps: RequestApprovalStep[] = request.steps.map((step, i) => {
    if (i !== idx) return step;
    return {
      ...step,
      status: decision === 'approve' ? 'approved' : 'rejected',
      actorUid: actor.id,
      actorName: actor.name || 'Approver',
      actorRole: resolvedActorRole,
      ...(cleanNote ? { note: cleanNote } : {}),
      actedAt: nowIso,
    };
  });

  if (decision === 'reject') {
    return {
      status: 'rejected',
      currentStepIndex: -1,
      currentStepTitle: currentStep.title,
      currentStepRole: null,
      currentStepSpecificUserId: null,
      currentStepAllowAdminOverride: false,
      steps: updatedSteps,
      rejectionReason: cleanNote,
      completedNow: true,
    };
  }

  const nextIdx = idx + 1;
  if (nextIdx >= updatedSteps.length) {
    return {
      status: 'approved',
      currentStepIndex: -1,
      currentStepTitle: 'Completed',
      currentStepRole: null,
      currentStepSpecificUserId: null,
      currentStepAllowAdminOverride: false,
      steps: updatedSteps,
      completedNow: true,
    };
  }

  updatedSteps[nextIdx] = {
    ...updatedSteps[nextIdx],
    status: 'pending',
  };
  const nextStep = updatedSteps[nextIdx];

  return {
    status: 'pending',
    currentStepIndex: nextIdx,
    currentStepTitle: nextStep.title,
    currentStepRole: nextStep.requiredRole,
    currentStepSpecificUserId: nextStep.specificUserId || null,
    currentStepAllowAdminOverride: nextStep.allowAdminOverride,
    steps: updatedSteps,
    completedNow: false,
  };
}

export function applyStepReturnForCorrection<T extends BaseRequestRecord>(
  request: T,
  actor: Pick<User, 'id' | 'name' | 'role' | 'workflowRoles' | 'companyId'>,
  note: string,
  nowIso: string = new Date().toISOString()
): {
  status: 'returned';
  currentStepIndex: number;
  currentStepTitle: string;
  currentStepRole: ApprovalRole;
  currentStepSpecificUserId: string | null;
  currentStepAllowAdminOverride: boolean;
  steps: RequestApprovalStep[];
  returnReason: string;
  returnedByUid: string;
  returnedByName: string;
  returnedAt: string;
} {
  if (request.status !== 'pending') {
    throw new Error(`Cannot return a request with status "${request.status}".`);
  }
  if (!canUserActOnRequest(request, actor)) {
    throw new Error('PERMISSION_DENIED: Your assigned roles do not match the active approval step.');
  }

  const cleanNote = (note || '').trim().slice(0, 1000);
  if (!cleanNote) {
    throw new Error('Please enter correction instructions when returning a request.');
  }

  const idx = request.currentStepIndex;
  const currentStep = request.steps[idx];
  const actorRoles = getUserEffectiveApprovalRoles(actor);
  const isSpecificAssignee =
    Boolean(currentStep.specificUserId) && actor.id === currentStep.specificUserId!.trim();
  const resolvedActorRole = actorRoles.includes(currentStep.requiredRole)
    ? currentStep.requiredRole
    : isSpecificAssignee
      ? currentStep.requiredRole
      : actor.role === 'admin'
        ? 'admin'
        : actorRoles[0] || actor.role;

  const actorName = (actor.name || 'Approver').trim() || 'Approver';

  const updatedSteps: RequestApprovalStep[] = request.steps.map((step, i) => {
    if (i !== idx) return step;
    return {
      ...step,
      status: 'returned',
      actorUid: actor.id,
      actorName,
      actorRole: resolvedActorRole,
      note: cleanNote,
      actedAt: nowIso,
    };
  });

  return {
    status: 'returned',
    currentStepIndex: idx,
    currentStepTitle: currentStep.title,
    currentStepRole: currentStep.requiredRole,
    currentStepSpecificUserId: currentStep.specificUserId || null,
    currentStepAllowAdminOverride: currentStep.allowAdminOverride,
    steps: updatedSteps,
    returnReason: cleanNote,
    returnedByUid: actor.id,
    returnedByName: actorName,
    returnedAt: nowIso,
  };
}

export function applyRequesterCorrectionResubmit<T extends BaseRequestRecord>(
  request: T,
  requester: Pick<User, 'id' | 'companyId'>,
  resubmissionNote?: string,
  nowIso: string = new Date().toISOString()
): {
  status: 'pending';
  currentStepIndex: number;
  currentStepTitle: string;
  currentStepRole: ApprovalRole;
  currentStepSpecificUserId: string | null;
  currentStepAllowAdminOverride: boolean;
  steps: RequestApprovalStep[];
  resubmissionNote?: string;
  resubmittedAt: string;
} {
  if (request.status !== 'returned') {
    throw new Error(`Cannot resubmit a request with status "${request.status}".`);
  }
  if (!canUserCorrectReturnedRequest(request, requester)) {
    throw new Error('PERMISSION_DENIED: Only the original requester can correct and resubmit this request.');
  }
  const idx = request.currentStepIndex;
  if (idx < 0 || idx >= request.steps.length) {
    throw new Error('Returning approval step could not be resolved.');
  }

  const targetStep = request.steps[idx];
  const cleanResubmissionNote = (resubmissionNote || '').trim().slice(0, 1000);

  const updatedSteps: RequestApprovalStep[] = request.steps.map((step, i) => {
    if (i !== idx) return step;
    const resetStep: RequestApprovalStep = {
      id: step.id,
      stepOrder: step.stepOrder,
      title: step.title,
      requiredRole: step.requiredRole,
      ...(step.specificUserId ? { specificUserId: step.specificUserId } : {}),
      ...(step.specificUserName ? { specificUserName: step.specificUserName } : {}),
      allowAdminOverride: step.allowAdminOverride,
      ...(typeof step.slaHours === 'number' && step.slaHours > 0 ? { slaHours: step.slaHours } : {}),
      status: 'pending',
      ...(cleanResubmissionNote ? { note: cleanResubmissionNote } : {}),
    };
    return resetStep;
  });

  return {
    status: 'pending',
    currentStepIndex: idx,
    currentStepTitle: targetStep.title,
    currentStepRole: targetStep.requiredRole,
    currentStepSpecificUserId: targetStep.specificUserId || null,
    currentStepAllowAdminOverride: targetStep.allowAdminOverride,
    steps: updatedSteps,
    ...(cleanResubmissionNote ? { resubmissionNote: cleanResubmissionNote } : {}),
    resubmittedAt: nowIso,
  };
}

export function applyCancellation<T extends BaseRequestRecord>(
  request: T,
  actorUid: string,
  isAdmin: boolean = false
): {
  status: 'cancelled';
  currentStepIndex: number;
  currentStepTitle: string;
  currentStepRole: null;
  currentStepSpecificUserId: null;
  currentStepAllowAdminOverride: false;
  steps: RequestApprovalStep[];
} {
  if (request.status !== 'pending' && request.status !== 'returned') {
    throw new Error('Only pending or returned requests can be cancelled.');
  }
  if (request.requesterId !== actorUid && !isAdmin) {
    throw new Error('Only the requester or a company administrator can cancel this request.');
  }
  const updatedSteps: RequestApprovalStep[] = request.steps.map((s) =>
    s.status === 'pending' || s.status === 'waiting' || s.status === 'returned'
      ? { ...s, status: 'skipped' }
      : s
  );
  return {
    status: 'cancelled',
    currentStepIndex: -1,
    currentStepTitle: 'Cancelled',
    currentStepRole: null,
    currentStepSpecificUserId: null,
    currentStepAllowAdminOverride: false,
    steps: updatedSteps,
  };
}

export function calculateMaterialTotalCost(items: MaterialRequestItem[]): number {
  const sum = items.reduce((acc, item) => {
    const qty = Number(item.quantity) || 0;
    const cost = Number(item.estimatedUnitCost) || 0;
    return acc + qty * cost;
  }, 0);
  return Math.round(sum * 100) / 100;
}

export function formatSequenceRequestCode(
  category: RequestCategory,
  sequenceNumber: number
): string {
  const prefix = category === 'employee' ? 'ER' : 'MR';
  const safeSeq = Number.isFinite(sequenceNumber) && sequenceNumber > 0 ? Math.floor(sequenceNumber) : 1;
  return `${prefix}-${String(safeSeq).padStart(4, '0')}`;
}

export function buildRequestSequenceDocId(
  companyId: string,
  category: RequestCategory
): string {
  const safeCid = (companyId || 'DEFAULT')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '_')
    .slice(0, 64) || 'DEFAULT';
  return `${safeCid}_${category}`;
}

export function extractMaxSequenceNumber(
  codes: string[],
  category: RequestCategory
): number {
  const prefix = category === 'employee' ? 'ER' : 'MR';
  const pattern = new RegExp(`^${prefix}-(\\d{1,8})$`, 'i');
  let max = 0;
  for (const raw of codes) {
    const match = (raw || '').trim().match(pattern);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > max) {
        max = n;
      }
    }
  }
  return max;
}

export function generateRequestCode(category: RequestCategory, timestampMs: number = Date.now()): string {
  const prefix = category === 'employee' ? 'ER' : 'MR';
  const suffix = String(timestampMs).slice(-6);
  const rand = Math.floor(10 + Math.random() * 89);
  return `${prefix}-${suffix}${rand}`;
}

export function buildDefaultWorkflowSeeds(companyId: string, createdByUid: string): Omit<ApprovalWorkflow, 'id' | 'createdAt' | 'updatedAt'>[] {
  return [
    {
      companyId,
      name: 'Standard Employee Approval',
      description: "Employee's Manager review, followed by HR, Finance, and CEO approval.",
      requestCategory: 'employee',
      isDefault: true,
      active: true,
      createdByUid,
      steps: [
        {
          id: 'emp-step-1',
          stepOrder: 1,
          title: "Employee's Manager Approval",
          requiredRole: 'employee_manager',
          allowAdminOverride: false,
          slaHours: 24,
        },
        {
          id: 'emp-step-2',
          stepOrder: 2,
          title: 'HR Approval',
          requiredRole: 'hr_manager',
          allowAdminOverride: false,
          slaHours: 24,
        },
        {
          id: 'emp-step-3',
          stepOrder: 3,
          title: 'Finance Approval',
          requiredRole: 'finance_manager',
          allowAdminOverride: false,
          slaHours: 24,
        },
        {
          id: 'emp-step-4',
          stepOrder: 4,
          title: 'CEO Approval',
          requiredRole: 'ceo',
          allowAdminOverride: false,
          slaHours: 48,
        },
      ],
    },
    {
      companyId,
      name: 'Fast-Track HR Certificate',
      description: 'Single-step HR clearance for salary certificates and routine documents.',
      requestCategory: 'employee',
      isDefault: false,
      active: true,
      createdByUid,
      steps: [
        {
          id: 'hr-fast-1',
          stepOrder: 1,
          title: 'HR Manager Approval',
          requiredRole: 'hr_manager',
          allowAdminOverride: false,
          slaHours: 24,
        },
      ],
    },
    {
      companyId,
      name: 'Standard Material Requisition',
      description: 'Purchase Rep review, Store Manager check, Project Manager sign-off, Projects Director approval, and CEO final authorization.',
      requestCategory: 'material',
      isDefault: true,
      active: true,
      createdByUid,
      steps: [
        {
          id: 'mat-step-1',
          stepOrder: 1,
          title: 'Purchase Rep Review',
          requiredRole: 'purchase_representative',
          allowAdminOverride: false,
          slaHours: 24,
        },
        {
          id: 'mat-step-2',
          stepOrder: 2,
          title: 'Store Manager Verification',
          requiredRole: 'store_manager',
          allowAdminOverride: false,
          slaHours: 24,
        },
        {
          id: 'mat-step-3',
          stepOrder: 3,
          title: 'Project Manager Sign-off',
          requiredRole: 'project_manager',
          allowAdminOverride: false,
          slaHours: 24,
        },
        {
          id: 'mat-step-4',
          stepOrder: 4,
          title: 'Projects Director Approval',
          requiredRole: 'projects_director',
          allowAdminOverride: false,
          slaHours: 24,
        },
        {
          id: 'mat-step-5',
          stepOrder: 5,
          title: 'CEO Approval',
          requiredRole: 'ceo',
          allowAdminOverride: false,
          slaHours: 48,
        },
      ],
    },
    {
      companyId,
      name: 'Urgent Site Purchase',
      description: 'Expedited two-step approval for urgent field consumables and safety gear.',
      requestCategory: 'material',
      isDefault: false,
      active: true,
      createdByUid,
      steps: [
        {
          id: 'mat-urg-1',
          stepOrder: 1,
          title: 'Project Manager Check',
          requiredRole: 'project_manager',
          allowAdminOverride: false,
          slaHours: 12,
        },
        {
          id: 'mat-urg-2',
          stepOrder: 2,
          title: 'CEO Authorization',
          requiredRole: 'ceo',
          allowAdminOverride: false,
          slaHours: 12,
        },
      ],
    },
  ];
}
