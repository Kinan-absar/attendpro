import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import { dataService } from '../services/dataService';
import {
  ApprovalRole,
  ApprovalWorkflow,
  EmployeeRequest,
  EmployeeRequestType,
  MaterialRequest,
  MaterialRequestItem,
  Project,
  RequestAttachment,
  RequestCategory,
  RequestStatus,
  StaffLetter,
  User,
} from '../types';
import { useLanguage } from '../utils/LanguageContext';
import { useDialog } from '../utils/DialogContext';
import {
  canUserActOnRequest,
  canUserCorrectReturnedRequest,
  canUserHandlePurchasing,
  canUserUploadMaterialQuotations,
  canViewMaterialProcurementDetails,
  EXPANDED_MATERIAL_UNITS,
  formatLocalDateYmd,
  getMaterialQuotationStatus,
  getMinMaterialDeliveryDate,
  getUserAssignedProjects,
  getUserEffectiveApprovalRoles,
  isValidMaterialDeliveryDate,
  MAX_MATERIAL_ATTACHMENTS,
  MAX_MATERIAL_ITEMS,
  parseLocalDateYmd,
  resolveWorkflowForProject,
  userHasApprovalRole,
} from '../utils/workflowEngine';
import { hasWorkplaceFeatures } from '../utils/companyAccess';
import { leaveKindLabel } from '../utils/workday';
import {
  dataUrlToBlobUrl,
  encodeRequestFile,
} from '../utils/fileAttachmentHelper';
import {
  BRAND_INPUT_CLS,
  BRAND_PRIMARY_BTN,
  BRAND_SECONDARY_BTN,
  DecisionConfirmDialog,
  DecisionConfirmState,
  EmptyStateCard,
  getRoleDisplayLabel,
  getStepStatusLabel,
  ListLoadingSkeleton,
  StatusIndicator,
} from './requests/RequestDesignPrimitives';
import {
  EmployeeRequestModal,
  EmployeeRequestTypeOption,
} from './requests/EmployeeRequestModal';
import { MaterialRequestModal } from './requests/MaterialRequestModal';
import { DecisionMoment, RouteTrack, type SignedMoment } from './requests/RouteMotion';
import { RequestDetailDrawer } from './requests/RequestDetailDrawer';
import { LetterMaker, LetterSheet } from './workplace/Letters';
import { letterKindOf, letterName } from '../utils/letters';

interface Props {
  user: User;
}

type UnifiedRequest = EmployeeRequest | MaterialRequest;
type ScopeTab = 'approvals' | 'history' | 'mine' | 'all';
type SortOption = 'newest' | 'oldest' | 'delivery' | 'code';

interface PreviewFileState {
  title: string;
  fileName: string;
  mimeType: string;
  dataUrl: string;
  blobUrl?: string;
}

const EMPLOYEE_TYPES: EmployeeRequestTypeOption[] = [
  { value: 'leave', labelKey: 'reqTypeLeave', fallback: 'Leave Request' },
  { value: 'housing_allowance', labelKey: 'reqTypeHousingAllowance', fallback: 'Housing Allowance' },
  { value: 'salary_advance', labelKey: 'reqTypeSalaryAdvance', fallback: 'Salary Advance' },
  { value: 'business_trip', labelKey: 'reqTypeBusinessTrip', fallback: 'Business Trip / Travel Request' },
  { value: 'training_request', labelKey: 'reqTypeTraining', fallback: 'Training Request' },
  { value: 'medical_reimbursement', labelKey: 'reqTypeMedicalReimbursement', fallback: 'Medical Reimbursement' },
  { value: 'vacation_settlement', labelKey: 'reqTypeVacationSettlement', fallback: 'Vacation Settlement' },
  { value: 'asset_equipment', labelKey: 'reqTypeAssetEquipment', fallback: 'Asset / Equipment Request' },
  { value: 'letter_request', labelKey: 'reqTypeLetterRequest', fallback: 'Letter Request' },
  { value: 'change_bank_account', labelKey: 'reqTypeChangeBankAccount', fallback: 'Change of Bank Account' },
  { value: 'position_transfer', labelKey: 'reqTypePositionTransfer', fallback: 'Change of Position / Transfer Request' },
  { value: 'end_of_service', labelKey: 'reqTypeEndOfService', fallback: 'End of Service / Clearance' },
  { value: 'other', labelKey: 'reqTypeOther', fallback: 'Other' },
];

const LEGACY_EMPLOYEE_TYPES: EmployeeRequestTypeOption[] = [
  { value: 'loan_advance', labelKey: 'reqTypeLoan', fallback: 'Loan / Salary Advance' },
  { value: 'salary_certificate', labelKey: 'reqTypeSalaryCert', fallback: 'Salary Certificate' },
  { value: 'overtime_adjustment', labelKey: 'reqTypeOvertime', fallback: 'Overtime Adjustment' },
  { value: 'shift_change', labelKey: 'reqTypeShiftChange', fallback: 'Shift Change' },
  { value: 'expense_claim', labelKey: 'reqTypeExpense', fallback: 'Expense Reimbursement' },
  { value: 'general', labelKey: 'reqTypeGeneral', fallback: 'General HR Request' },
];

const createBlankItem = (): MaterialRequestItem => ({
  id: `item-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
  name: '',
  quantity: 1,
  unit: 'pcs',
});

const RequestsHub: React.FC<Props> = ({ user }) => {
  const [signedMoment, setSignedMoment] = useState<SignedMoment | null>(null);
  const { t, isRtl } = useLanguage();
  const { showAlert, showConfirm } = useDialog();
  const [searchParams, setSearchParams] = useSearchParams();

  const [loading, setLoading] = useState(true);
  const [workflows, setWorkflows] = useState<ApprovalWorkflow[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [employeeRequests, setEmployeeRequests] = useState<EmployeeRequest[]>([]);
  const [materialRequests, setMaterialRequests] = useState<MaterialRequest[]>([]);

  // Navigation & Filters
  const [categoryTab, setCategoryTab] = useState<RequestCategory>('employee');
  const [activeTab, setActiveTab] = useState<ScopeTab>('mine');
  const [statusFilter, setStatusFilter] = useState<'all' | RequestStatus>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  const initialTabSelectedRef = useRef(false);
  const lastHandledDeepLinkRef = useRef<string | null>(null);

  // Detail Drawer & Decision Confirm Dialog
  const [selectedRequest, setSelectedRequest] = useState<UnifiedRequest | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [confirmDecision, setConfirmDecision] = useState<DecisionConfirmState | null>(null);
  const [acting, setActing] = useState(false);

  // Return-for-correction edit & resubmit state
  const [resubmitting, setResubmitting] = useState(false);
  const [resubmissionNote, setResubmissionNote] = useState('');
  const [editEmpType, setEditEmpType] = useState<EmployeeRequestType>('leave');
  const [editEmpTitle, setEditEmpTitle] = useState('');
  const [editEmpDescription, setEditEmpDescription] = useState('');
  const [editEmpRequestDate, setEditEmpRequestDate] = useState('');
  const [editEmpStartDate, setEditEmpStartDate] = useState('');
  const [editEmpLeaveKind, setEditEmpLeaveKind] = useState('');
  const [editEmpEndDate, setEditEmpEndDate] = useState('');
  const [editMatTitle, setEditMatTitle] = useState('');
  const [editMatDescription, setEditMatDescription] = useState('');
  const [editMatRequestDate, setEditMatRequestDate] = useState('');
  const [editMatDeliveryDate, setEditMatDeliveryDate] = useState('');
  const [editMatDeliveryLocation, setEditMatDeliveryLocation] = useState('');
  const [editMatItems, setEditMatItems] = useState<MaterialRequestItem[]>([createBlankItem()]);
  const [editMatAttachments, setEditMatAttachments] = useState<
    Array<
      Pick<
        RequestAttachment,
        'id' | 'name' | 'mimeType' | 'sizeBytes' | 'dataUrl' | 'uploadedByUid' | 'uploadedByName' | 'uploadedAt'
      >
    >
  >([]);

  // Quotations / Single Source / Invoice
  const [quotationVendorName, setQuotationVendorName] = useState('');
  const [quotationNotes, setQuotationNotes] = useState('');
  const [uploadingQuotation, setUploadingQuotation] = useState(false);
  const [singleSourceReason, setSingleSourceReason] = useState('');
  const [togglingSingleSource, setTogglingSingleSource] = useState(false);
  const [uploadingInvoice, setUploadingInvoice] = useState(false);

  // In-app Preview Modal & Print Target
  const [previewFile, setPreviewFile] = useState<PreviewFileState | null>(null);
  const [printingRequest, setPrintingRequest] = useState<UnifiedRequest | null>(null);

  // Create Employee Request Modal
  const [showEmpModal, setShowEmpModal] = useState(false);
  const [empWorkflowId, setEmpWorkflowId] = useState('');
  const [empType, setEmpType] = useState<EmployeeRequestType>('leave');
  const [empTitle, setEmpTitle] = useState('');
  const [empDescription, setEmpDescription] = useState('');
  const [empProjectId, setEmpProjectId] = useState('');
  const [empRequestDate, setEmpRequestDate] = useState(() => formatLocalDateYmd(new Date()));
  const [empStartDate, setEmpStartDate] = useState('');
  const [empLeaveKind, setEmpLeaveKind] = useState('');
  const [letterFor, setLetterFor] = useState<EmployeeRequest | null>(null);
  const [givenLetter, setGivenLetter] = useState<StaffLetter | null>(null);
  const [empEndDate, setEmpEndDate] = useState('');
  const [submittingEmp, setSubmittingEmp] = useState(false);

  // Create Material Request Modal
  const [showMatModal, setShowMatModal] = useState(false);
  const [matWorkflowId, setMatWorkflowId] = useState('');
  const [matTitle, setMatTitle] = useState('');
  const [matDescription, setMatDescription] = useState('');
  const [matProjectId, setMatProjectId] = useState('');
  const [matRequestDate, setMatRequestDate] = useState(() => formatLocalDateYmd(new Date()));
  const [matDeliveryDate, setMatDeliveryDate] = useState('');
  const [matItems, setMatItems] = useState<MaterialRequestItem[]>([createBlankItem()]);
  const [matAttachments, setMatAttachments] = useState<
    Array<Pick<RequestAttachment, 'id' | 'name' | 'mimeType' | 'sizeBytes' | 'dataUrl'>>
  >([]);
  const [submittingMat, setSubmittingMat] = useState(false);
  const gridCellRefs = useRef<Record<string, HTMLInputElement | HTMLSelectElement | null>>({});

  const isPurchaseRep = useMemo(() => canUserUploadMaterialQuotations(user), [user]);
  const handlesPurchasing = useMemo(
    () => materialRequests.some((r) => r.purchasing && canUserHandlePurchasing(r, user)),
    [materialRequests, user]
  );
  const hasApprovalRole = useMemo(() => userHasApprovalRole(user) || handlesPurchasing, [user, handlesPurchasing]);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [wfList, projList, empList, matList] = await Promise.all([
        dataService.getApprovalWorkflows(),
        dataService.getProjects(),
        dataService.getEmployeeRequests(),
        dataService.getMaterialRequests(),
      ]);
      setWorkflows(wfList);
      setProjects(projList);
      setEmployeeRequests(empList);
      setMaterialRequests(matList);
    } catch (err: any) {
      await showAlert(err?.message || 'Failed to load requests.', t('error'), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [user.id, user.companyId]);

  useEffect(() => {
    const handleAfterPrint = () => {
      setPrintingRequest(null);
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => window.removeEventListener('afterprint', handleAfterPrint);
  }, []);

  useEffect(() => {
    return () => {
      if (previewFile?.blobUrl && previewFile.blobUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previewFile.blobUrl);
      }
    };
  }, [previewFile]);

  useEffect(() => {
    if (!previewFile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeFilePreview();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewFile]);

  const openFilePreview = (title: string, fileName: string, mimeType: string, dataUrl: string) => {
    if (previewFile?.blobUrl && previewFile.blobUrl.startsWith('blob:')) {
      URL.revokeObjectURL(previewFile.blobUrl);
    }
    const isImage = mimeType.toLowerCase().startsWith('image/');
    const blobUrl = isImage ? undefined : dataUrlToBlobUrl(dataUrl);
    setPreviewFile({ title, fileName, mimeType, dataUrl, blobUrl });
  };

  const closeFilePreview = () => {
    if (previewFile?.blobUrl && previewFile.blobUrl.startsWith('blob:')) {
      URL.revokeObjectURL(previewFile.blobUrl);
    }
    setPreviewFile(null);
  };

  const roleLabel = (role: ApprovalRole | string | null | undefined) => getRoleDisplayLabel(role, t);

  const activeEmpWorkflows = useMemo(
    () => workflows.filter((w) => w.active && (w.requestCategory === 'employee' || w.requestCategory === 'both')),
    [workflows]
  );

  const activeMatWorkflows = useMemo(
    () => workflows.filter((w) => w.active && (w.requestCategory === 'material' || w.requestCategory === 'both')),
    [workflows]
  );

  const allRequests = useMemo<UnifiedRequest[]>(() => {
    return [...employeeRequests, ...materialRequests].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
    );
  }, [employeeRequests, materialRequests]);

  const pendingEmpApprovals = useMemo(
    () => employeeRequests.filter((req) => canUserActOnRequest(req, user)),
    [employeeRequests, user]
  );

  const pendingMatApprovals = useMemo(
    () => materialRequests.filter((req) => canUserActOnRequest(req, user)),
    [materialRequests, user]
  );

  const pendingAllApprovalsCount = pendingEmpApprovals.length + pendingMatApprovals.length;

  const currentCategoryRequests = useMemo<UnifiedRequest[]>(
    () => (categoryTab === 'employee' ? employeeRequests : materialRequests),
    [categoryTab, employeeRequests, materialRequests]
  );

  const tabPendingMyApproval = useMemo(
    () => currentCategoryRequests.filter((req) => canUserActOnRequest(req, user)),
    [currentCategoryRequests, user]
  );

  const tabApprovalHistory = useMemo(
    () =>
      currentCategoryRequests.filter(
        (req) =>
          !canUserActOnRequest(req, user) &&
          Array.isArray(req.steps) &&
          // Also what they upload quotations or the invoice for, even if somebody else approved their step
          (req.steps.some((step) => step.actorUid === user.id) || (Boolean(req.purchasing) && canUserHandlePurchasing(req, user)))
      ),
    [currentCategoryRequests, user]
  );

  const tabMyRequests = useMemo(
    () => currentCategoryRequests.filter((req) => req.requesterId === user.id),
    [currentCategoryRequests, user.id]
  );

  const canViewAllInActiveTab =
    user.role === 'admin' || (categoryTab === 'material' && isPurchaseRep);

  const showApprovalsSection = hasApprovalRole || pendingAllApprovalsCount > 0;

  useEffect(() => {
    if (activeTab === 'all' && !canViewAllInActiveTab) {
      setActiveTab('mine');
    }
    if ((activeTab === 'approvals' || activeTab === 'history') && !loading && !showApprovalsSection) {
      setActiveTab('mine');
    }
  }, [activeTab, canViewAllInActiveTab, loading, showApprovalsSection]);

  useEffect(() => {
    const requestedCategory = searchParams.get('category');
    if (requestedCategory === 'employee' || requestedCategory === 'material') {
      setCategoryTab(requestedCategory);
    }
    const requestedTab = searchParams.get('tab');
    if (requestedTab === 'mine') {
      setActiveTab('mine');
      initialTabSelectedRef.current = true;
      return;
    }
    if (requestedTab === 'approvals' && (hasApprovalRole || pendingAllApprovalsCount > 0 || loading)) {
      setActiveTab('approvals');
      initialTabSelectedRef.current = true;
      return;
    }
    if (requestedTab === 'all' && (user.role === 'admin' || isPurchaseRep)) {
      if (isPurchaseRep && user.role !== 'admin') {
        setCategoryTab('material');
      }
      setActiveTab('all');
      initialTabSelectedRef.current = true;
      return;
    }

    if (!initialTabSelectedRef.current && !loading) {
      if (showApprovalsSection && pendingAllApprovalsCount > 0 && !searchParams.get('id')) {
        if (pendingEmpApprovals.length === 0 && pendingMatApprovals.length > 0) {
          setCategoryTab('material');
        } else if (pendingEmpApprovals.length > 0) {
          setCategoryTab('employee');
        }
        setActiveTab('approvals');
      } else if (isPurchaseRep && user.role !== 'admin' && !searchParams.get('id')) {
        setCategoryTab('material');
        setActiveTab('all');
      }
      initialTabSelectedRef.current = true;
    }
  }, [
    loading,
    hasApprovalRole,
    pendingAllApprovalsCount,
    pendingEmpApprovals.length,
    pendingMatApprovals.length,
    searchParams,
    user.role,
    isPurchaseRep,
  ]);

  const seedDetailModalForRequest = (req: UnifiedRequest) => {
    setPrintingRequest(null);
    setDecisionNote('');
    setConfirmDecision(null);
    setResubmissionNote('');
    setQuotationVendorName('');
    setQuotationNotes('');
    setSingleSourceReason(req.category === 'material' ? req.singleSourceReason || '' : '');

    if (req.category === 'employee') {
      const safeType = EMPLOYEE_TYPES.some((o) => o.value === req.requestType) ? req.requestType : 'leave';
      setEditEmpType(safeType);
      setEditEmpTitle(req.title || '');
      setEditEmpDescription(req.description || '');
      setEditEmpRequestDate(req.requestDate || formatLocalDateYmd(req.createdAt));
      setEditEmpStartDate(req.requestType === 'leave' ? req.startDate || '' : '');
      setEditEmpEndDate(req.requestType === 'leave' ? req.endDate || '' : '');
      setEditEmpLeaveKind(req.requestType === 'leave' ? req.leaveCategory || '' : '');
    } else {
      const reqDate = req.requestDate || formatLocalDateYmd(req.createdAt);
      const minDel = getMinMaterialDeliveryDate(parseLocalDateYmd(reqDate));
      setEditMatTitle(req.title || '');
      setEditMatDescription(req.description || '');
      setEditMatRequestDate(reqDate);
      setEditMatDeliveryDate(req.neededByDate && req.neededByDate >= minDel ? req.neededByDate : minDel);
      setEditMatDeliveryLocation(req.deliveryLocation || '');
      setEditMatItems(
        Array.isArray(req.items) && req.items.length > 0
          ? req.items.map((it) => ({ ...it }))
          : [createBlankItem()]
      );
      setEditMatAttachments(Array.isArray(req.attachments) ? req.attachments.map((a) => ({ ...a })) : []);
    }

    setSelectedRequest(req);
  };

  useEffect(() => {
    if (loading) return;
    const reqId = searchParams.get('id');
    const reqCat = searchParams.get('category');
    if (!reqId) {
      lastHandledDeepLinkRef.current = null;
      return;
    }
    const key = `${reqCat || ''}:${reqId}`;
    if (lastHandledDeepLinkRef.current === key) return;

    const match = allRequests.find((r) => r.id === reqId && (!reqCat || r.category === reqCat));
    if (match) {
      lastHandledDeepLinkRef.current = key;
      setCategoryTab(match.category);
      seedDetailModalForRequest(match);
      if (canUserActOnRequest(match, user)) {
        setActiveTab('approvals');
      } else if (match.requesterId === user.id) {
        setActiveTab('mine');
      } else if (user.role === 'admin' || (match.category === 'material' && isPurchaseRep)) {
        setActiveTab('all');
      }
    }
  }, [loading, allRequests, searchParams, user, isPurchaseRep, hasApprovalRole]);

  const closeDetailModal = () => {
    setSelectedRequest(null);
    setPrintingRequest(null);
    setConfirmDecision(null);
    setResubmissionNote('');
    setQuotationVendorName('');
    setQuotationNotes('');
    setSingleSourceReason('');
    if (searchParams.get('id') || searchParams.get('category')) {
      const next = new URLSearchParams(searchParams);
      next.delete('id');
      next.delete('category');
      setSearchParams(next, { replace: true });
    }
  };

  const baseList = useMemo(() => {
    if (activeTab === 'approvals') return tabPendingMyApproval;
    if (activeTab === 'history') return tabApprovalHistory;
    if (activeTab === 'mine') return tabMyRequests;
    return currentCategoryRequests;
  }, [activeTab, tabPendingMyApproval, tabApprovalHistory, tabMyRequests, currentCategoryRequests]);

  const visibleRequests = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const filtered = baseList.filter((req) => {
      if (statusFilter !== 'all' && req.status !== statusFilter) return false;
      if (!q) return true;
      return (
        req.requestCode.toLowerCase().includes(q) ||
        req.title.toLowerCase().includes(q) ||
        req.requesterName.toLowerCase().includes(q) ||
        req.workflowName.toLowerCase().includes(q) ||
        (req.projectName || '').toLowerCase().includes(q)
      );
    });

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (sortBy === 'oldest') {
        return a.createdAt.getTime() - b.createdAt.getTime();
      }
      if (sortBy === 'code') {
        return a.requestCode.localeCompare(b.requestCode);
      }
      if (sortBy === 'delivery' && a.category === 'material' && b.category === 'material') {
        const da = a.neededByDate || '9999-12-31';
        const db = b.neededByDate || '9999-12-31';
        return da.localeCompare(db);
      }
      return b.createdAt.getTime() - a.createdAt.getTime();
    });
    return sorted;
  }, [baseList, statusFilter, searchTerm, sortBy]);

  const userApprovalRoles = useMemo(() => getUserEffectiveApprovalRoles(user), [user]);

  const userAssignedProjects = useMemo(
    () => getUserAssignedProjects(user.id, projects),
    [user.id, projects]
  );

  const selectableProjects = useMemo(
    () => (userAssignedProjects.length > 0 ? userAssignedProjects : user.role === 'admin' ? projects : []),
    [user.role, projects, userAssignedProjects]
  );

  const minDeliveryDate = useMemo(
    () => getMinMaterialDeliveryDate(parseLocalDateYmd(matRequestDate)),
    [matRequestDate]
  );

  const handleEmpProjectChange = (nextProjectId: string) => {
    setEmpProjectId(nextProjectId);
    const resolved = resolveWorkflowForProject('employee', nextProjectId, projects, workflows);
    setEmpWorkflowId(resolved.workflow?.id || '');
  };

  const handleMatProjectChange = (nextProjectId: string) => {
    setMatProjectId(nextProjectId);
    const resolved = resolveWorkflowForProject('material', nextProjectId, projects, workflows);
    setMatWorkflowId(resolved.workflow?.id || '');
  };

  const handleMatRequestDateChange = (nextDate: string) => {
    setMatRequestDate(nextDate);
    const nextMin = getMinMaterialDeliveryDate(parseLocalDateYmd(nextDate));
    if (!matDeliveryDate || matDeliveryDate < nextMin) {
      setMatDeliveryDate(nextMin);
    }
  };

  const openEmpModal = () => {
    const initialProjectId = selectableProjects[0]?.id || '';
    const resolved = resolveWorkflowForProject('employee', initialProjectId, projects, workflows);
    setEmpProjectId(initialProjectId);
    setEmpWorkflowId(resolved.workflow?.id || '');
    setEmpType('leave');
    setEmpTitle('');
    setEmpDescription('');
    setEmpRequestDate(formatLocalDateYmd(new Date()));
    setEmpStartDate('');
    setEmpEndDate('');
    setEmpLeaveKind('');
    setShowEmpModal(true);
  };

  const openMatModal = () => {
    const initialProjectId = selectableProjects[0]?.id || '';
    const resolved = resolveWorkflowForProject('material', initialProjectId, projects, workflows);
    const todayStr = formatLocalDateYmd(new Date());
    const earliestDate = getMinMaterialDeliveryDate(parseLocalDateYmd(todayStr));
    setMatProjectId(initialProjectId);
    setMatWorkflowId(resolved.workflow?.id || '');
    setMatTitle('');
    setMatDescription('');
    setMatRequestDate(todayStr);
    setMatDeliveryDate(earliestDate);
    setMatItems([createBlankItem()]);
    setMatAttachments([]);
    setShowMatModal(true);
  };

  const handleMaterialAttachmentsSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files: File[] = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (!files.length) return;

    const remainingSlots = MAX_MATERIAL_ATTACHMENTS - matAttachments.length;
    if (remainingSlots <= 0) {
      await showAlert(t('attachFilesHint'), t('warning'), 'warning');
      return;
    }

    const toProcess = files.slice(0, remainingSlots);
    const added: typeof matAttachments = [];
    for (const file of toProcess) {
      try {
        const encoded = await encodeRequestFile(file);
        added.push({
          id: `draft-att-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          ...encoded,
        });
      } catch (err: any) {
        await showAlert(err?.message || t('fileEncodingError'), t('warning'), 'warning');
      }
    }
    if (added.length > 0) {
      setMatAttachments((prev) => [...prev, ...added].slice(0, MAX_MATERIAL_ATTACHMENTS));
    }
  };

  const handleSubmitEmployeeRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveProjectId = empProjectId || (selectableProjects.length === 1 ? selectableProjects[0].id : '');
    if (!effectiveProjectId) {
      await showAlert(
        selectableProjects.length === 0
          ? user.role === 'admin'
            ? t('noCompanyProjectsError')
            : t('noAssignedProjectsError')
          : t('selectAssignedProjectError'),
        t('warning'),
        'warning'
      );
      return;
    }
    const resolvedWfId =
      empWorkflowId || resolveWorkflowForProject('employee', effectiveProjectId, projects, workflows).workflow?.id || '';
    if (!resolvedWfId) {
      await showAlert(t('noActiveWorkflowWarning'), t('warning'), 'warning');
      return;
    }
    if (empTitle.trim().length < 2) {
      await showAlert(t('requestTitleError'), t('warning'), 'warning');
      return;
    }
    if (empType === 'leave') {
      if (!empLeaveKind && hasWorkplaceFeatures(user.companyId)) {
        await showAlert(isRtl ? 'اختر نوع الإجازة، فهو يحدد هل الأيام مدفوعة.' : 'Choose the kind of leave. It decides whether the days are paid.', t('warning'), 'warning');
        return;
      }
      if (!empStartDate || !empEndDate) {
        await showAlert(t('leaveDatesRequiredError'), t('warning'), 'warning');
        return;
      }
      if (empEndDate < empStartDate) {
        await showAlert(t('leaveEndBeforeStartError'), t('warning'), 'warning');
        return;
      }
    }

    const isLetter = empType === 'letter_request' && hasWorkplaceFeatures(user.companyId);
    if (isLetter && !letterKindOf({ leaveCategory: empLeaveKind })) {
      await showAlert(isRtl ? 'اختر الخطاب الذي تحتاجه.' : 'Choose which letter you need.', t('warning'), 'warning');
      return;
    }

    setSubmittingEmp(true);
    try {
      const project = projects.find((p) => p.id === effectiveProjectId);
      const created = await dataService.createEmployeeRequest({
        workflowId: resolvedWfId,
        requestType: empType,
        title: empTitle.trim(),
        description: empDescription.trim(),
        priority: 'normal',
        requestDate: empRequestDate,
        projectId: project?.id,
        projectName: project?.name,
        startDate: empType === 'leave' ? empStartDate : undefined,
        endDate: empType === 'leave' ? empEndDate : undefined,
        leaveCategory: empType === 'leave' || isLetter ? empLeaveKind : undefined,
      });
      setEmployeeRequests((prev) => [created, ...prev]);
      setShowEmpModal(false);
      setCategoryTab('employee');
      setActiveTab('mine');
    } catch (err: any) {
      await showAlert(err?.message || 'Failed to submit employee request.', t('error'), 'error');
    } finally {
      setSubmittingEmp(false);
    }
  };

  const handleSubmitMaterialRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveProjectId = matProjectId || (selectableProjects.length === 1 ? selectableProjects[0].id : '');
    if (!effectiveProjectId) {
      await showAlert(
        selectableProjects.length === 0
          ? user.role === 'admin'
            ? t('noCompanyProjectsError')
            : t('noAssignedProjectsError')
          : t('selectAssignedProjectError'),
        t('warning'),
        'warning'
      );
      return;
    }
    const resolvedWfId =
      matWorkflowId || resolveWorkflowForProject('material', effectiveProjectId, projects, workflows).workflow?.id || '';
    if (!resolvedWfId) {
      await showAlert(t('noActiveWorkflowWarning'), t('warning'), 'warning');
      return;
    }
    if (matTitle.trim().length < 2) {
      await showAlert(t('requestTitleError'), t('warning'), 'warning');
      return;
    }
    if (!isValidMaterialDeliveryDate(matDeliveryDate, parseLocalDateYmd(matRequestDate))) {
      await showAlert(t('deliveryDateMinError'), t('warning'), 'warning');
      return;
    }

    const validItems = matItems
      .filter((item) => item.name.trim().length > 0)
      .map((item) => ({
        id: item.id,
        name: item.name,
        quantity: Number(item.quantity) > 0 ? Number(item.quantity) : 0,
        unit: item.unit,
      }));
    if (validItems.length === 0 || validItems.some((item) => !Number.isFinite(item.quantity) || item.quantity <= 0)) {
      await showAlert(t('materialItemsRequired'), t('warning'), 'warning');
      return;
    }

    setSubmittingMat(true);
    try {
      const project = projects.find((p) => p.id === effectiveProjectId);
      const created = await dataService.createMaterialRequest({
        workflowId: resolvedWfId,
        requestType: 'general',
        title: matTitle.trim(),
        description: matDescription.trim(),
        priority: 'normal',
        requestDate: matRequestDate,
        projectId: project?.id,
        projectName: project?.name,
        neededByDate: matDeliveryDate,
        currency: 'SAR',
        items: validItems,
        attachments: matAttachments.map(({ name, mimeType, sizeBytes, dataUrl }) => ({
          name,
          mimeType,
          sizeBytes,
          dataUrl,
        })),
      });
      setMaterialRequests((prev) => [created, ...prev]);
      setShowMatModal(false);
      setCategoryTab('material');
      setActiveTab('mine');
    } catch (err: any) {
      await showAlert(err?.message || 'Failed to submit material request.', t('error'), 'error');
    } finally {
      setSubmittingMat(false);
    }
  };

  const syncUpdatedMaterialRequest = (updated: MaterialRequest) => {
    setMaterialRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    setSelectedRequest((prev) => (prev && prev.id === updated.id ? updated : prev));
  };

  const handleUploadQuotationFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedRequest || selectedRequest.category !== 'material') return;

    setUploadingQuotation(true);
    try {
      const encoded = await encodeRequestFile(file);
      const updated = await dataService.uploadMaterialQuotation(selectedRequest.id, {
        vendorName: quotationVendorName.trim() || undefined,
        notes: quotationNotes.trim() || undefined,
        fileName: encoded.name,
        mimeType: encoded.mimeType,
        sizeBytes: encoded.sizeBytes,
        dataUrl: encoded.dataUrl,
      });
      syncUpdatedMaterialRequest(updated);
      setQuotationVendorName('');
      setQuotationNotes('');
    } catch (err: any) {
      await showAlert(err?.message || 'Failed to upload quotation.', t('error'), 'error');
    } finally {
      setUploadingQuotation(false);
    }
  };

  const handleDeleteQuotation = async (quotationId: string) => {
    if (!selectedRequest || selectedRequest.category !== 'material') return;
    const confirmed = await showConfirm(t('confirmDeleteQuotation'), t('warning'), 'warning');
    if (!confirmed) return;

    setUploadingQuotation(true);
    try {
      const updated = await dataService.removeMaterialQuotation(selectedRequest.id, quotationId);
      syncUpdatedMaterialRequest(updated);
    } catch (err: any) {
      await showAlert(err?.message || 'Failed to remove quotation.', t('error'), 'error');
    } finally {
      setUploadingQuotation(false);
    }
  };

  const handleToggleSingleSource = async (enable: boolean) => {
    if (!selectedRequest || selectedRequest.category !== 'material') return;
    setTogglingSingleSource(true);
    try {
      const updated = await dataService.setMaterialSingleSource(
        selectedRequest.id,
        enable,
        enable ? singleSourceReason.trim() : ''
      );
      syncUpdatedMaterialRequest(updated);
      if (!enable) setSingleSourceReason('');
    } catch (err: any) {
      await showAlert(err?.message || 'Failed to update single source setting.', t('error'), 'error');
    } finally {
      setTogglingSingleSource(false);
    }
  };

  const handleUploadInvoiceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedRequest || selectedRequest.category !== 'material') return;

    setUploadingInvoice(true);
    try {
      const encoded = await encodeRequestFile(file);
      const updated = await dataService.uploadMaterialInvoice(selectedRequest.id, encoded);
      syncUpdatedMaterialRequest(updated);
    } catch (err: any) {
      await showAlert(err?.message || 'Failed to upload invoice.', t('error'), 'error');
    } finally {
      setUploadingInvoice(false);
    }
  };

  const handlePrintApprovedRequest = (req: UnifiedRequest, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (req.status !== 'approved') return;
    setPrintingRequest(req);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setTimeout(() => {
          window.print();
        }, 60);
      });
    });
  };

  const openDecisionDialog = (type: 'approve' | 'return' | 'reject') => {
    if (!selectedRequest) return;
    setConfirmDecision({
      type,
      requestCode: selectedRequest.requestCode,
      requestTitle: selectedRequest.title,
      stepTitle: selectedRequest.currentStepTitle,
      initialNote: decisionNote,
    });
  };

  const executeConfirmedDecision = async (note: string) => {
    if (!selectedRequest || !confirmDecision) return;
    const decision = confirmDecision.type;
    setActing(true);
    try {
      if (decision === 'return') {
        await dataService.returnRequestForCorrection(
          selectedRequest.category,
          selectedRequest.id,
          note
        );
      } else {
        await dataService.decideRequest(
          selectedRequest.category,
          selectedRequest.id,
          decision,
          note
        );
      }
      setDecisionNote('');
      setConfirmDecision(null);
      closeDetailModal();
      setSignedMoment({ type: decision, request: selectedRequest });
      await loadAll();
    } catch (err: any) {
      await showAlert(err?.message || 'Action failed.', t('error'), 'error');
    } finally {
      setActing(false);
    }
  };

  const handleEditMatRequestDateChange = (nextDate: string) => {
    setEditMatRequestDate(nextDate);
    const nextMin = getMinMaterialDeliveryDate(parseLocalDateYmd(nextDate));
    if (!editMatDeliveryDate || editMatDeliveryDate < nextMin) {
      setEditMatDeliveryDate(nextMin);
    }
  };

  const updateEditMatItem = (idx: number, patch: Partial<MaterialRequestItem>) => {
    setEditMatItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const handleEditMatAttachmentsSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files: File[] = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (!files.length) return;

    const remainingSlots = MAX_MATERIAL_ATTACHMENTS - editMatAttachments.length;
    if (remainingSlots <= 0) {
      await showAlert(t('attachFilesHint'), t('warning'), 'warning');
      return;
    }

    const toProcess = files.slice(0, remainingSlots);
    const added: typeof editMatAttachments = [];
    for (const file of toProcess) {
      try {
        const encoded = await encodeRequestFile(file);
        added.push({
          id: `draft-att-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          uploadedByUid: user.id,
          uploadedByName: user.name || user.email,
          uploadedAt: new Date().toISOString(),
          ...encoded,
        });
      } catch (err: any) {
        await showAlert(err?.message || t('fileEncodingError'), t('warning'), 'warning');
      }
    }
    if (added.length > 0) {
      setEditMatAttachments((prev) => [...prev, ...added].slice(0, MAX_MATERIAL_ATTACHMENTS));
    }
  };

  const handleResubmitCorrectedRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRequest || !canUserCorrectReturnedRequest(selectedRequest, user)) return;

    if (selectedRequest.category === 'employee') {
      if (editEmpTitle.trim().length < 2) {
        await showAlert(t('requestTitleError'), t('warning'), 'warning');
        return;
      }
      if (editEmpType === 'leave') {
        if (!editEmpLeaveKind && hasWorkplaceFeatures(user.companyId)) {
          await showAlert(isRtl ? 'اختر نوع الإجازة، فهو يحدد هل الأيام مدفوعة.' : 'Choose the kind of leave. It decides whether the days are paid.', t('warning'), 'warning');
          return;
        }
        if (!editEmpStartDate || !editEmpEndDate) {
          await showAlert(t('leaveDatesRequiredError'), t('warning'), 'warning');
          return;
        }
        if (editEmpEndDate < editEmpStartDate) {
          await showAlert(t('leaveEndBeforeStartError'), t('warning'), 'warning');
          return;
        }
      }

      setResubmitting(true);
      try {
        await dataService.resubmitCorrectedRequest('employee', selectedRequest.id, {
          category: 'employee',
          requestType: editEmpType,
          title: editEmpTitle.trim(),
          description: editEmpDescription.trim(),
          requestDate: editEmpRequestDate,
          startDate: editEmpType === 'leave' ? editEmpStartDate : undefined,
          endDate: editEmpType === 'leave' ? editEmpEndDate : undefined,
          leaveCategory: editEmpType === 'leave' ? editEmpLeaveKind : undefined,
          resubmissionNote: resubmissionNote.trim() || undefined,
        });
        setResubmissionNote('');
        closeDetailModal();
        await loadAll();
      } catch (err: any) {
        await showAlert(err?.message || 'Failed to resubmit request.', t('error'), 'error');
      } finally {
        setResubmitting(false);
      }
      return;
    }

    if (editMatTitle.trim().length < 2) {
      await showAlert(t('requestTitleError'), t('warning'), 'warning');
      return;
    }
    if (!isValidMaterialDeliveryDate(editMatDeliveryDate, parseLocalDateYmd(editMatRequestDate))) {
      await showAlert(t('deliveryDateMinError'), t('warning'), 'warning');
      return;
    }

    const validItems = editMatItems
      .filter((item) => item.name.trim().length > 0)
      .map((item) => ({
        ...item,
        name: item.name.trim(),
        quantity: Number(item.quantity) > 0 ? Number(item.quantity) : 0,
        unit: item.unit,
      }));
    if (validItems.length === 0 || validItems.some((item) => !Number.isFinite(item.quantity) || item.quantity <= 0)) {
      await showAlert(t('materialItemsRequired'), t('warning'), 'warning');
      return;
    }

    setResubmitting(true);
    try {
      await dataService.resubmitCorrectedRequest('material', selectedRequest.id, {
        category: 'material',
        title: editMatTitle.trim(),
        description: editMatDescription.trim(),
        requestDate: editMatRequestDate,
        neededByDate: editMatDeliveryDate,
        deliveryLocation: editMatDeliveryLocation.trim(),
        items: validItems,
        attachments: editMatAttachments,
        resubmissionNote: resubmissionNote.trim() || undefined,
      });
      setResubmissionNote('');
      closeDetailModal();
      await loadAll();
    } catch (err: any) {
      await showAlert(err?.message || 'Failed to resubmit material request.', t('error'), 'error');
    } finally {
      setResubmitting(false);
    }
  };

  // Excel-style Material Grid Keyboard Handlers (preserved verbatim)
  const updateMatItem = (idx: number, patch: Partial<MaterialRequestItem>) => {
    setMatItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const focusGridCell = (rowIdx: number, colIdx: number) => {
    requestAnimationFrame(() => {
      const el = gridCellRefs.current[`${rowIdx}-${colIdx}`];
      if (el) {
        el.focus();
        if (el instanceof HTMLInputElement && el.type === 'number') {
          el.select();
        }
      }
    });
  };

  const appendGridRowAndFocus = (focusCol: number = 0) => {
    if (matItems.length >= MAX_MATERIAL_ITEMS) return;
    const nextIdx = matItems.length;
    setMatItems((prev) => [...prev, createBlankItem()]);
    focusGridCell(nextIdx, focusCol);
  };

  const removeGridRowAndFocus = (rowIdx: number, colIdx: number) => {
    if (matItems.length <= 1) return;
    setMatItems((prev) => prev.filter((_, i) => i !== rowIdx));
    focusGridCell(Math.max(0, rowIdx - 1), colIdx);
  };

  const handleGridCellKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>,
    rowIdx: number,
    colIdx: number
  ) => {
    const isSelect = e.currentTarget instanceof HTMLSelectElement;

    if ((e.ctrlKey || e.metaKey) && (e.key === 'Backspace' || e.key === 'Delete')) {
      if (matItems.length > 1) {
        e.preventDefault();
        removeGridRowAndFocus(rowIdx, colIdx);
      }
      return;
    }
    if (e.altKey && e.key === 'Delete') {
      if (matItems.length > 1) {
        e.preventDefault();
        removeGridRowAndFocus(rowIdx, colIdx);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (rowIdx + 1 < matItems.length) {
        focusGridCell(rowIdx + 1, colIdx);
      } else {
        appendGridRowAndFocus(0);
      }
      return;
    }
    if (e.key === 'Tab' && !e.shiftKey) {
      if (rowIdx === matItems.length - 1 && colIdx === 2 && matItems.length < MAX_MATERIAL_ITEMS) {
        e.preventDefault();
        appendGridRowAndFocus(0);
      }
      return;
    }
    if (e.key === 'ArrowDown' && !isSelect) {
      e.preventDefault();
      if (rowIdx + 1 < matItems.length) {
        focusGridCell(rowIdx + 1, colIdx);
      } else if (matItems[rowIdx]?.name.trim()) {
        appendGridRowAndFocus(colIdx);
      }
      return;
    }
    if (e.key === 'ArrowUp' && !isSelect) {
      e.preventDefault();
      if (rowIdx > 0) {
        focusGridCell(rowIdx - 1, colIdx);
      }
      return;
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const moveNext = isRtl ? e.key === 'ArrowLeft' : e.key === 'ArrowRight';
      if (isSelect) {
        e.preventDefault();
        const nextCol = moveNext ? colIdx + 1 : colIdx - 1;
        if (nextCol >= 0 && nextCol <= 2) {
          focusGridCell(rowIdx, nextCol);
        }
        return;
      }
      if (e.currentTarget instanceof HTMLInputElement && e.currentTarget.type === 'text') {
        const start = e.currentTarget.selectionStart;
        const end = e.currentTarget.selectionEnd;
        const len = e.currentTarget.value.length;
        if (moveNext && start === len && end === len && colIdx < 2) {
          e.preventDefault();
          focusGridCell(rowIdx, colIdx + 1);
        } else if (!moveNext && start === 0 && end === 0 && colIdx > 0) {
          e.preventDefault();
          focusGridCell(rowIdx, colIdx - 1);
        }
        return;
      }
      if ((e.ctrlKey || e.altKey) && e.currentTarget instanceof HTMLInputElement) {
        e.preventDefault();
        const nextCol = moveNext ? colIdx + 1 : colIdx - 1;
        if (nextCol >= 0 && nextCol <= 2) {
          focusGridCell(rowIdx, nextCol);
        }
      }
    }
  };

  const renderQuotationBadge = (req: MaterialRequest) => {
    const qs = getMaterialQuotationStatus(req);
    if (qs.isSingleSource) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-2xs font-semibold bg-brand-soft text-brand border border-brand/20 whitespace-nowrap">
          {t('singleSourceBadge')}
        </span>
      );
    }
    if (qs.isComplete) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-2xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 tabular-nums whitespace-nowrap">
          {t('quotationsCompleteBadge')}
        </span>
      );
    }
    const unitWord = qs.remaining === 1 ? t('quotationSingular') : t('quotationPlural');
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-2xs font-semibold bg-amber-50 text-amber-800 border border-amber-200 tabular-nums whitespace-nowrap">
        {qs.count}/{qs.required} {unitWord}
      </span>
    );
  };

  const getRequestDisplayDate = (req: UnifiedRequest) =>
    req.requestDate || formatLocalDateYmd(req.createdAt);

  const getRequestTypeLabel = (req: UnifiedRequest) => {
    if (req.category === 'employee') {
      const found =
        EMPLOYEE_TYPES.find((x) => x.value === req.requestType) ||
        LEGACY_EMPLOYEE_TYPES.find((x) => x.value === req.requestType);
      return found ? t(found.labelKey) || found.fallback : req.requestType;
    }
    return t('materialRequestBadge');
  };

  const unitLabel = (unit: string) => {
    const found = EXPANDED_MATERIAL_UNITS.find((u) => u.value === unit);
    return found ? t(found.labelKey) || found.fallback : unit;
  };

  const getStepProgressRatio = (req: UnifiedRequest) => {
    const total = Math.max(1, req.steps.length);
    const done = req.steps.filter((s) => s.status === 'approved').length;
    return { done, total, pct: Math.round((done / total) * 100) };
  };

  const printTarget: UnifiedRequest | null =
    printingRequest || (selectedRequest?.status === 'approved' ? selectedRequest : null);

  if (loading) {
    return (
      <div className="w-full min-w-0 pb-20" dir={isRtl ? 'rtl' : 'ltr'}>
        <ListLoadingSkeleton rows={6} />
      </div>
    );
  }

  const renderRequestCard = (req: UnifiedRequest, index = 0) => {
    const actionable = canUserActOnRequest(req, user);
    const needsMyCorrection = canUserCorrectReturnedRequest(req, user);
    const reqDate = getRequestDisplayDate(req);
    const isMaterial = req.category === 'material';
    const canViewProcurement = isMaterial && canViewMaterialProcurementDetails(req, user);
    const matStatus = canViewProcurement ? getMaterialQuotationStatus(req) : null;
    const progress = getStepProgressRatio(req);

    return (
      <article
        key={`${req.category}-${req.id}`}
        onClick={() => seedDetailModalForRequest(req)}
        className="rq-row group p-4 bg-white rounded-2xl hover:bg-brand-soft transition-colors cursor-pointer flex flex-col gap-3 min-w-0"
        style={{ '--i': index } as React.CSSProperties}
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums" dir="ltr">
              #{req.requestCode}
            </span>
            <StatusIndicator status={req.status} />
            {actionable && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-2xs font-semibold bg-brand text-white">
                <span className="status-dot-live w-1.5 h-1.5 text-brand-accent" aria-hidden="true" />
                {t('actionRequiredBadge')}
              </span>
            )}
            {needsMyCorrection && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-2xs font-semibold bg-amber-600 text-white">
                {t('correctionNeededBadge')}
              </span>
            )}
          </div>
          <span className="text-2xs text-slate-400 font-mono tabular-nums shrink-0" dir="ltr">
            {reqDate}
          </span>
        </div>

        <div className="space-y-1 min-w-0">
          <h3 className="text-sm font-medium text-slate-900 group-hover:text-brand transition-colors line-clamp-2 leading-snug">
            {req.title}
          </h3>
          <p className="text-xs text-slate-500 truncate">
            {req.requesterName}
            {!isMaterial ? ` · ${getRequestTypeLabel(req)}` : ''}
            {req.projectName ? ` · ${req.projectName}` : ''}
          </p>
        </div>

        {(canViewProcurement || (isMaterial && req.attachments && req.attachments.length > 0)) && (
          <div className="flex items-center gap-2 flex-wrap">
            {canViewProcurement && renderQuotationBadge(req)}
            {canViewProcurement && req.status === 'approved' && (
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded-md text-2xs font-semibold border ${
                  matStatus?.hasInvoice
                    ? 'bg-teal-50 text-teal-800 border-teal-200'
                    : 'bg-slate-50 text-slate-600 border-slate-200'
                }`}
              >
                {matStatus?.hasInvoice ? t('invoiceUploadedBadge') : t('awaitingInvoiceBadge')}
              </span>
            )}
            {isMaterial && req.attachments && req.attachments.length > 0 && (
              <span className="text-2xs font-medium text-slate-500 inline-flex items-center gap-1 tabular-nums">
                <i className="fa-solid fa-paperclip text-2xs" aria-hidden="true" />
                {req.attachments.length}
              </span>
            )}
          </div>
        )}

        <RouteTrack steps={req.steps} status={req.status} />

        <div className="mt-auto flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            {(req.status === 'pending' || req.status === 'returned') && req.currentStepIndex >= 0 ? (
              <>
                <p className="text-2xs font-semibold text-slate-700 truncate">
                  {req.currentStepTitle}
                </p>
                <p className="text-2xs text-slate-500 truncate">
                  {req.status === 'returned' ? t('returnedAtStepLabel') : t('waitingForRole')}:{' '}
                  {roleLabel(req.currentStepRole)}
                </p>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <div className="h-1.5 w-20 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      req.status === 'approved' ? 'bg-emerald-500' : 'bg-slate-300'
                    }`}
                    style={{ width: `${progress.pct}%` }}
                  />
                </div>
                <span className="text-2xs font-medium text-slate-500 tabular-nums">
                  {progress.done}/{progress.total}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isMaterial ? (
              <span className="text-xs font-semibold text-slate-700 tabular-nums">
                {req.items.length} {t('itemsCountLabel')}
              </span>
            ) : (
              typeof req.amount === 'number' &&
              req.amount > 0 && (
                <span className="text-xs font-medium text-slate-900 font-mono tabular-nums" dir="ltr">
                  {req.amount.toFixed(2)} {req.currency || 'SAR'}
                </span>
              )
            )}
            {req.status === 'approved' && (
              <button
                type="button"
                onClick={(e) => handlePrintApprovedRequest(req, e)}
                title={t('printFormBtn')}
                aria-label={t('printFormBtn')}
                className="w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-500 hover:text-brand hover:bg-slate-50 inline-flex items-center justify-center transition-colors"
              >
                <i className="fa-solid fa-print text-2xs" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="w-full min-w-0 animate-fadeIn pb-20 text-start" dir={isRtl ? 'rtl' : 'ltr'}>
      {/* INTERACTIVE SCREEN VIEW */}
      <div className="no-print space-y-5">
        {/* COMPACT PAGE HEADER */}
        <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 min-w-0">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl sm:text-2xl font-medium text-brand tracking-tight">
              {showApprovalsSection ? t('requestsHubTitle') : t('requestsOnlyTitle')}
            </h1>
            {userApprovalRoles.length > 0 && (
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {t('yourRolesLabel')}:{' '}
                <span className="text-brand-accent-text font-medium">
                  {userApprovalRoles.map((r) => roleLabel(r)).join(', ')}
                </span>
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {user.role === 'admin' && (
              <Link
                to="/admin/workflows"
                className={`h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${BRAND_SECONDARY_BTN}`}
              >
                <i className="fa-solid fa-diagram-project text-2xs" aria-hidden="true" />
                <span>{t('manageWorkflowsBtn')}</span>
              </Link>
            )}
            <button
              type="button"
              onClick={openEmpModal}
              className={`h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${BRAND_SECONDARY_BTN}`}
            >
              <i className="fa-solid fa-plus text-2xs text-brand" aria-hidden="true" />
              <span>{t('newEmployeeRequestBtn')}</span>
            </button>
            <button
              type="button"
              onClick={openMatModal}
              className={`h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${BRAND_PRIMARY_BTN}`}
            >
              <i className="fa-solid fa-plus text-2xs" aria-hidden="true" />
              <span>{t('newMaterialRequestBtn')}</span>
            </button>
          </div>
        </header>

        {/* SINGLE CLEAN WORKSPACE CONTAINER */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {/* UNIFIED NAVIGATION BAR: CATEGORY SWITCH + SCOPE TABS */}
          <div className="px-4 py-3 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            {/* Compact Category Segmented Control */}
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg self-start shrink-0">
              {(['employee', 'material'] as const).map((cat) => {
                const isSelected = categoryTab === cat;
                const isEmp = cat === 'employee';
                const pendingCount = isEmp ? pendingEmpApprovals.length : pendingMatApprovals.length;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setCategoryTab(cat);
                      if (sortBy === 'delivery' && cat === 'employee') setSortBy('newest');
                    }}
                    className={`h-8 px-3.5 rounded-md text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition ${
                      isSelected
                        ? 'bg-white text-brand shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>{isEmp ? t('employeeRequests') : t('materialRequests')}</span>
                    {showApprovalsSection && pendingCount > 0 && (
                      <span className="w-1.5 h-1.5 rounded-full bg-brand-accent" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Clean Scope Tabs */}
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              {showApprovalsSection && (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveTab('approvals')}
                    className={`h-8 px-3 rounded-lg text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
                      activeTab === 'approvals'
                        ? 'bg-brand text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <span>{t('pendingMyApprovalTab')}</span>
                    <span
                      className={`tabular-nums text-2xs ${
                        activeTab === 'approvals' ? 'text-brand-accent-light' : 'text-slate-400'
                      }`}
                    >
                      {tabPendingMyApproval.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('history')}
                    className={`h-8 px-3 rounded-lg text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
                      activeTab === 'history'
                        ? 'bg-brand text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <span>{t('approvalHistoryTab')}</span>
                    <span
                      className={`tabular-nums text-2xs ${
                        activeTab === 'history' ? 'text-slate-300' : 'text-slate-400'
                      }`}
                    >
                      {tabApprovalHistory.length}
                    </span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setActiveTab('mine')}
                className={`h-8 px-3 rounded-lg text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
                  activeTab === 'mine'
                    ? 'bg-brand text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span>{t('myRequestsTab')}</span>
                <span
                  className={`tabular-nums text-2xs ${
                    activeTab === 'mine' ? 'text-slate-300' : 'text-slate-400'
                  }`}
                >
                  {tabMyRequests.length}
                </span>
              </button>

              {canViewAllInActiveTab && (
                <button
                  type="button"
                  onClick={() => setActiveTab('all')}
                  className={`h-8 px-3 rounded-lg text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
                    activeTab === 'all'
                      ? 'bg-brand text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span>{t('allCompanyRequestsTab')}</span>
                  <span
                    className={`tabular-nums text-2xs ${
                      activeTab === 'all' ? 'text-slate-300' : 'text-slate-400'
                    }`}
                  >
                    {currentCategoryRequests.length}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* SINGLE COMPACT FILTER ROW */}
          <div className="px-4 py-2.5 bg-slate-50/60 border-b border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <i
                className="fa-solid fa-magnifying-glass absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={t('searchRequestsPlaceholder')}
                className={`${BRAND_INPUT_CLS} h-9 ps-8 pe-3 text-xs`}
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | RequestStatus)}
              aria-label={t('colStatus')}
              className={`${BRAND_INPUT_CLS} h-9 px-3 text-xs font-medium sm:w-40 cursor-pointer`}
            >
              <option value="all">{t('filterAllViews')}</option>
              <option value="pending">{t('filterAwaiting')}</option>
              <option value="returned">{t('filterReturned')}</option>
              <option value="approved">{t('filterApproved')}</option>
              <option value="rejected">{t('filterRejected')}</option>
              <option value="cancelled">{t('filterCancelled')}</option>
            </select>
          </div>

          {/* DATA LIST */}
          {visibleRequests.length === 0 ? (
            <EmptyStateCard
              icon={categoryTab === 'employee' ? 'fa-user-check' : 'fa-boxes-stacked'}
              title={
                activeTab === 'history'
                  ? t('noApprovalHistoryMatching')
                  : categoryTab === 'employee'
                    ? t('noEmployeeRequestsMatching')
                    : t('noMaterialRequestsMatching')
              }
              description={activeTab === 'history' ? t('noApprovalHistoryHint') : undefined}
              action={
                (searchTerm || statusFilter !== 'all') ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchTerm('');
                      setStatusFilter('all');
                    }}
                    className={`h-9 px-4 rounded-lg text-xs font-semibold ${BRAND_SECONDARY_BTN}`}
                  >
                    {t('resetFiltersBtn')}
                  </button>
                ) : undefined
              }
            />
          ) : (
            <>
              {/* MOBILE CARDS (< md) */}
              <div key={`${categoryTab}-${activeTab}-${statusFilter}`} className="md:hidden p-3 space-y-2.5 bg-slate-100">
                {visibleRequests.map((req, i) => renderRequestCard(req, i))}
              </div>

              {/* DESKTOP CLEAN TABLE (>= md) */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-start border-collapse">
                  <thead>
                    <tr className="bg-slate-50/50 border-b border-slate-200 text-2xs font-semibold text-slate-500">
                      <th className="px-4 py-2.5 text-start whitespace-nowrap">{t('colCode')}</th>
                      <th className="px-4 py-2.5 text-start min-w-[240px]">{t('colRequest')}</th>
                      <th className="px-4 py-2.5 text-start whitespace-nowrap">{t('colStatus')}</th>
                      <th className="px-4 py-2.5 text-start whitespace-nowrap">{t('colStep')}</th>
                      <th className="px-4 py-2.5 text-end whitespace-nowrap">{t('colDate')}</th>
                      <th className="px-3 py-2.5 w-16 text-end" />
                    </tr>
                  </thead>
                  <tbody key={`${categoryTab}-${activeTab}-${statusFilter}`} className="divide-y divide-slate-100">
                    {visibleRequests.map((req, index) => {
                      const actionable = canUserActOnRequest(req, user);
                      const reqDate = getRequestDisplayDate(req);
                      const isMaterial = req.category === 'material';
                      const canViewProcurement =
                        isMaterial && canViewMaterialProcurementDetails(req, user);

                      return (
                        <tr
                          key={`${req.category}-${req.id}`}
                          onClick={() => seedDetailModalForRequest(req)}
                          className="rq-row group hover:bg-brand-soft/60 transition-colors cursor-pointer"
                          style={{ '--i': index } as React.CSSProperties}
                        >
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span
                              className="font-mono text-xs font-medium text-slate-500 group-hover:text-brand tabular-nums"
                              dir="ltr"
                            >
                              #{req.requestCode}
                            </span>
                          </td>

                          <td className="px-4 py-3 min-w-[240px] max-w-[380px]">
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {req.title}
                            </p>
                            <p className="text-xs text-slate-500 truncate mt-0.5">
                              {req.requesterName}
                              {req.projectName ? ` · ${req.projectName}` : ''}
                              {isMaterial
                                ? ` · ${req.items.length} ${t('itemsCountLabel')}`
                                : ` · ${getRequestTypeLabel(req)}`}
                            </p>
                          </td>

                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <StatusIndicator status={req.status} />
                              {actionable && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-2xs font-semibold bg-brand text-white whitespace-nowrap">
                                  {t('actionRequiredBadge')}
                                </span>
                              )}
                              {canViewProcurement && renderQuotationBadge(req)}
                            </div>
                          </td>

                          <td className="px-4 py-4 whitespace-nowrap text-xs text-slate-600">
                            <span className="block w-44 mb-1.5"><RouteTrack steps={req.steps} status={req.status} /></span>
                            {(req.status === 'pending' || req.status === 'returned') &&
                            req.currentStepIndex >= 0 ? (
                              <span>{roleLabel(req.currentStepRole)}</span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          <td className="px-4 py-3 whitespace-nowrap text-end">
                            <span
                              className="text-xs text-slate-500 font-mono tabular-nums"
                              dir="ltr"
                            >
                              {reqDate}
                            </span>
                          </td>

                          <td className="px-3 py-3 whitespace-nowrap text-end">
                            <div className="inline-flex items-center gap-1.5">
                              {req.status === 'approved' && (
                                <button
                                  type="button"
                                  onClick={(e) => handlePrintApprovedRequest(req, e)}
                                  title={t('printFormBtn')}
                                  aria-label={t('printFormBtn')}
                                  className="w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-400 hover:text-brand hover:bg-slate-50 inline-flex items-center justify-center transition-colors"
                                >
                                  <i className="fa-solid fa-print text-2xs" aria-hidden="true" />
                                </button>
                              )}
                              <i
                                className={`fa-solid fa-chevron-right text-2xs text-slate-300 group-hover:text-brand transition-colors ${
                                  isRtl ? 'rotate-180' : ''
                                }`}
                                aria-hidden="true"
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      </div>

      {/* CREATE EMPLOYEE REQUEST MODAL */}
      <EmployeeRequestModal
        open={showEmpModal}
        onClose={() => setShowEmpModal(false)}
        onSubmit={handleSubmitEmployeeRequest}
        user={user}
        selectableProjects={selectableProjects}
        projects={projects}
        workflows={workflows}
        activeEmpWorkflows={activeEmpWorkflows}
        employeeTypes={EMPLOYEE_TYPES}
        empProjectId={empProjectId}
        onProjectChange={handleEmpProjectChange}
        empRequestDate={empRequestDate}
        onRequestDateChange={setEmpRequestDate}
        empType={empType}
        onTypeChange={(nextType) => {
          setEmpType(nextType);
          setEmpLeaveKind('');
          if (nextType !== 'leave') {
            setEmpStartDate('');
            setEmpEndDate('');
          }
        }}
        empTitle={empTitle}
        onTitleChange={setEmpTitle}
        empStartDate={empStartDate}
        onStartDateChange={setEmpStartDate}
        empEndDate={empEndDate}
        onEndDateChange={setEmpEndDate}
        empLeaveKind={empLeaveKind}
        onLeaveKindChange={setEmpLeaveKind}
        empDescription={empDescription}
        onDescriptionChange={setEmpDescription}
        submitting={submittingEmp}
      />

      {/* CREATE MATERIAL REQUEST MODAL */}
      <MaterialRequestModal
        open={showMatModal}
        onClose={() => setShowMatModal(false)}
        onSubmit={handleSubmitMaterialRequest}
        user={user}
        selectableProjects={selectableProjects}
        projects={projects}
        workflows={workflows}
        activeMatWorkflows={activeMatWorkflows}
        matProjectId={matProjectId}
        onProjectChange={handleMatProjectChange}
        matRequestDate={matRequestDate}
        onRequestDateChange={handleMatRequestDateChange}
        matDeliveryDate={matDeliveryDate}
        minDeliveryDate={minDeliveryDate}
        onDeliveryDateChange={setMatDeliveryDate}
        matTitle={matTitle}
        onTitleChange={setMatTitle}
        matItems={matItems}
        onUpdateItem={updateMatItem}
        onAppendRow={appendGridRowAndFocus}
        onRemoveRow={removeGridRowAndFocus}
        onGridCellKeyDown={handleGridCellKeyDown}
        gridCellRefs={gridCellRefs}
        matAttachments={matAttachments}
        onAttachmentsSelected={handleMaterialAttachmentsSelected}
        onRemoveAttachment={(id) =>
          setMatAttachments((prev) => prev.filter((x) => x.id !== id))
        }
        onPreviewAttachment={(att) =>
          openFilePreview(t('requesterAttachmentsTitle'), att.name, att.mimeType, att.dataUrl)
        }
        matDescription={matDescription}
        onDescriptionChange={setMatDescription}
        submitting={submittingMat}
      />

      <DecisionMoment
        moment={signedMoment}
        onDone={() => {
          const signed = signedMoment?.type === 'approve' ? employeeRequests.find((r) => r.id === signedMoment.request.id) : undefined;
          setSignedMoment(null);
          // The last approval of a letter request: the letter is written, and only needs a look
          if (signed?.requestType === 'letter_request' && signed.status === 'approved' && user.role === 'admin' && hasWorkplaceFeatures(user.companyId)) setLetterFor(signed);
        }}
      />
      {letterFor && <LetterMaker request={letterFor} onClose={() => setLetterFor(null)} onGiven={(x) => { setLetterFor(null); setGivenLetter(x); }} />}
      {givenLetter && <LetterSheet letter={givenLetter} onClose={() => setGivenLetter(null)} />}

      {/* REQUEST DETAIL & APPROVAL SLIDE-OVER DRAWER */}
      <RequestDetailDrawer
        request={selectedRequest}
        user={user}
        isPurchaseRep={selectedRequest ? canUserHandlePurchasing(selectedRequest, user) : false}
        employeeTypes={EMPLOYEE_TYPES}
        getRequestDisplayDate={getRequestDisplayDate}
        getRequestTypeLabel={getRequestTypeLabel}
        unitLabel={unitLabel}
        renderQuotationBadge={renderQuotationBadge}
        onClose={closeDetailModal}
        onPrint={(req) => handlePrintApprovedRequest(req)}
        onPreviewFile={openFilePreview}
        decisionNote={decisionNote}
        onDecisionNoteChange={setDecisionNote}
        acting={acting}
        onRequestDecision={openDecisionDialog}
        resubmitting={resubmitting}
        resubmissionNote={resubmissionNote}
        onResubmissionNoteChange={setResubmissionNote}
        onResubmit={handleResubmitCorrectedRequest}
        editEmpType={editEmpType}
        onEditEmpTypeChange={(nextType) => {
          setEditEmpType(nextType);
          if (nextType !== 'leave') {
            setEditEmpStartDate('');
            setEditEmpEndDate('');
            setEditEmpLeaveKind('');
          }
        }}
        editEmpTitle={editEmpTitle}
        onEditEmpTitleChange={setEditEmpTitle}
        editEmpDescription={editEmpDescription}
        onEditEmpDescriptionChange={setEditEmpDescription}
        editEmpRequestDate={editEmpRequestDate}
        onEditEmpRequestDateChange={setEditEmpRequestDate}
        editEmpStartDate={editEmpStartDate}
        onEditEmpStartDateChange={setEditEmpStartDate}
        editEmpEndDate={editEmpEndDate}
        onEditEmpEndDateChange={setEditEmpEndDate}
        editEmpLeaveKind={editEmpLeaveKind}
        onEditEmpLeaveKindChange={setEditEmpLeaveKind}
        editMatTitle={editMatTitle}
        onEditMatTitleChange={setEditMatTitle}
        editMatDescription={editMatDescription}
        onEditMatDescriptionChange={setEditMatDescription}
        editMatRequestDate={editMatRequestDate}
        onEditMatRequestDateChange={handleEditMatRequestDateChange}
        editMatDeliveryDate={editMatDeliveryDate}
        onEditMatDeliveryDateChange={setEditMatDeliveryDate}
        editMatDeliveryLocation={editMatDeliveryLocation}
        onEditMatDeliveryLocationChange={setEditMatDeliveryLocation}
        editMatItems={editMatItems}
        onUpdateEditMatItem={updateEditMatItem}
        onAddEditMatItem={() => setEditMatItems((prev) => [...prev, createBlankItem()])}
        onRemoveEditMatItem={(idx) =>
          setEditMatItems((prev) => prev.filter((_, i) => i !== idx))
        }
        editMatAttachments={editMatAttachments}
        onEditMatAttachmentsSelected={handleEditMatAttachmentsSelected}
        onRemoveEditMatAttachment={(id) =>
          setEditMatAttachments((prev) => prev.filter((x) => x.id !== id))
        }
        quotationVendorName={quotationVendorName}
        onQuotationVendorNameChange={setQuotationVendorName}
        quotationNotes={quotationNotes}
        onQuotationNotesChange={setQuotationNotes}
        uploadingQuotation={uploadingQuotation}
        onUploadQuotationFile={handleUploadQuotationFile}
        onDeleteQuotation={handleDeleteQuotation}
        singleSourceReason={singleSourceReason}
        onSingleSourceReasonChange={setSingleSourceReason}
        togglingSingleSource={togglingSingleSource}
        onToggleSingleSource={handleToggleSingleSource}
        uploadingInvoice={uploadingInvoice}
        onUploadInvoiceFile={handleUploadInvoiceFile}
      />

      {/* CONFIRMATION / REASON DIALOG FOR APPROVE / RETURN / REJECT */}
      <DecisionConfirmDialog
        state={confirmDecision}
        busy={acting}
        onCancel={() => setConfirmDecision(null)}
        onConfirm={executeConfirmedDecision}
      />

      {/* IN-APP FILE PREVIEW MODAL (NO window.open) */}
      {previewFile &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[300] flex items-center justify-center p-3 sm:p-6 no-print"
            dir={isRtl ? 'rtl' : 'ltr'}
            role="dialog"
            aria-modal="true"
          >
            <div
              className="fixed inset-0 bg-slate-950/65 backdrop-blur-[2px] animate-backdropIn"
              onClick={closeFilePreview}
              aria-hidden="true"
            />
            <div className="relative z-10 bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[calc(100dvh-1.5rem)] sm:max-h-[min(90dvh,calc(100dvh-3rem))] overflow-hidden flex flex-col animate-scaleIn">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
                <div className="min-w-0 text-start">
                  <p className="text-2xs font-medium text-slate-400">{previewFile.title}</p>
                  <h3 className="text-sm font-medium text-slate-900 truncate">{previewFile.fileName}</h3>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={previewFile.dataUrl}
                    download={previewFile.fileName}
                    className={`h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${BRAND_PRIMARY_BTN}`}
                  >
                    <i className="fa-solid fa-download text-2xs" aria-hidden="true" />
                    <span className="hidden sm:inline">{t('downloadBtn')}</span>
                  </a>
                  <button
                    type="button"
                    onClick={closeFilePreview}
                    aria-label={t('closeBtn')}
                    className="w-9 h-9 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center"
                  >
                    <i className="fa-solid fa-xmark text-lg" aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div className="p-3 sm:p-4 bg-slate-100 flex-1 min-h-0 overflow-auto overscroll-contain flex items-center justify-center">
                {previewFile.mimeType.toLowerCase().startsWith('image/') ? (
                  <img
                    src={previewFile.dataUrl}
                    alt={previewFile.fileName}
                    className="max-w-full max-h-[72dvh] object-contain rounded-xl shadow"
                  />
                ) : (
                  <iframe
                    src={previewFile.blobUrl || previewFile.dataUrl}
                    title={previewFile.fileName}
                    className="w-full h-[68dvh] rounded-xl bg-white border border-slate-200"
                  />
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* OFFICIAL APPROVED REQUEST PRINT FORM (ONLY VISIBLE IN @media print) */}
      {printTarget &&
        (() => {
          const lastApprovedStep = [...printTarget.steps]
            .reverse()
            .find((s) => s.status === 'approved' && s.actedAt);
          const approvedOnDate =
            printTarget.completedAt ||
            (lastApprovedStep?.actedAt ? new Date(lastApprovedStep.actedAt) : undefined);

          return (
            <div className="print-only p-6 text-slate-900 bg-white" dir={isRtl ? 'rtl' : 'ltr'}>
              <div className="border-b-2 border-slate-900 pb-4 mb-5 flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-slate-600">
                    {user.company || printTarget.companyId}
                  </p>
                  <h1 className="text-2xl font-semibold text-slate-900 mt-1">
                    {printTarget.category === 'material'
                      ? t('officialMaterialFormTitle')
                      : t('officialEmployeeFormTitle')}
                  </h1>
                  <p className="text-sm font-medium text-slate-800 mt-1">{printTarget.title}</p>
                  {printTarget.workflowName && (
                    <p className="text-xs text-slate-600 mt-0.5">
                      {t('workflowNameLabel')}: <span className="font-medium">{printTarget.workflowName}</span>
                    </p>
                  )}
                </div>
                <div className="text-end">
                  <p className="text-lg font-mono font-semibold text-slate-900" dir="ltr">
                    #{printTarget.requestCode}
                  </p>
                  <p className="text-xs font-medium text-emerald-700 mt-1">{t('statusApproved')}</p>
                  {approvedOnDate && (
                    <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                      {t('approvedOnLabel')}: {formatLocalDateYmd(approvedOnDate)}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4 border border-slate-400 p-4 mb-5 text-xs">
                <div>
                  <p className="font-medium text-slate-500 ">{t('requesterLabel')}</p>
                  <p className="font-medium text-slate-900 mt-0.5">{printTarget.requesterName}</p>
                </div>
                <div>
                  <p className="font-medium text-slate-500 ">{t('empId')}</p>
                  <p className="font-medium text-slate-900 mt-0.5 font-mono">{printTarget.requesterEmployeeId || '—'}</p>
                </div>
                <div>
                  <p className="font-medium text-slate-500 ">{t('department')}</p>
                  <p className="font-medium text-slate-900 mt-0.5">{printTarget.requesterDepartment || '—'}</p>
                </div>
                <div>
                  <p className="font-medium text-slate-500 ">{t('projectSite')}</p>
                  <p className="font-medium text-slate-900 mt-0.5">{printTarget.projectName || '—'}</p>
                </div>
                <div>
                  <p className="font-medium text-slate-500 ">{t('requestDateLabel')}</p>
                  <p className="font-medium text-slate-900 mt-0.5 tabular-nums" dir="ltr">
                    {getRequestDisplayDate(printTarget)}
                  </p>
                </div>
                {printTarget.category === 'material' ? (
                  <div>
                    <p className="font-medium text-slate-500 ">{t('deliveryDateLabel')}</p>
                    <p className="font-medium text-slate-900 mt-0.5 tabular-nums" dir="ltr">
                      {printTarget.neededByDate || '—'}
                    </p>
                  </div>
                ) : (
                  <div>
                    <p className="font-medium text-slate-500 ">{t('requestTypeLabel')}</p>
                    <p className="font-medium text-slate-900 mt-0.5">
                      {getRequestTypeLabel(printTarget)}
                      {printTarget.leaveCategory ? ` (${letterKindOf(printTarget) ? letterName(letterKindOf(printTarget)!, isRtl) : leaveKindLabel(printTarget.leaveCategory, isRtl)})` : ''}
                    </p>
                  </div>
                )}
                {printTarget.category === 'employee' && (printTarget.startDate || printTarget.endDate) && (
                  <div>
                    <p className="font-medium text-slate-500 ">{t('period')}</p>
                    <p className="font-medium text-slate-900 mt-0.5 tabular-nums" dir="ltr">
                      {printTarget.startDate || '—'} → {printTarget.endDate || '—'}
                    </p>
                  </div>
                )}
                {printTarget.category === 'employee' && typeof printTarget.amount === 'number' && printTarget.amount > 0 && (
                  <div>
                    <p className="font-medium text-slate-500 ">{t('amountOptionalLabel')}</p>
                    <p className="font-medium text-slate-900 mt-0.5 font-mono tabular-nums" dir="ltr">
                      {printTarget.amount.toFixed(2)} {printTarget.currency || 'SAR'}
                    </p>
                  </div>
                )}
              </div>

              {printTarget.description && (
                <div className="mb-5">
                  <p className="text-xs font-medium text-slate-600 mb-1">{t('requestDetailsLabel')}</p>
                  <div className="p-3 border border-slate-400 text-xs whitespace-pre-wrap">{printTarget.description}</div>
                </div>
              )}

              {printTarget.category === 'material' && (
                <>
                  <div className="mb-5">
                    <p className="text-xs font-semibold mb-2">{t('materialItemsTitle')}</p>
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-100">
                          <th className="w-10 text-center">{t('rowNumberShort')}</th>
                          <th className="text-start">{t('itemLabel')}</th>
                          <th className="w-28 text-center">{t('qtyLabel')}</th>
                          <th className="w-36 text-start">{t('unitLabelCol')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {printTarget.items.map((it, idx) => (
                          <tr key={it.id}>
                            <td className="text-center font-mono">{idx + 1}</td>
                            <td className="font-medium">{it.name}</td>
                            <td className="text-center font-mono font-medium">{it.quantity}</td>
                            <td>{unitLabel(it.unit)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {canViewMaterialProcurementDetails(printTarget, user) && (
                    <div className="grid grid-cols-2 gap-4 border border-slate-400 p-3 mb-5 text-xs">
                      <div>
                        <span className="font-medium text-slate-600">{t('quotationsSectionTitle')}: </span>
                        <span className="font-medium">
                          {printTarget.isSingleSource
                            ? `${t('singleSourceBadge')}${
                                printTarget.singleSourceReason ? ` (${printTarget.singleSourceReason})` : ''
                              }`
                            : `${(printTarget.quotations || []).length}/3`}
                        </span>
                      </div>
                      <div>
                        <span className="font-medium text-slate-600">{t('invoiceSectionTitle')}: </span>
                        <span className="font-medium">
                          {printTarget.invoice
                            ? `${t('invoiceUploadedBadge')} (${printTarget.invoice.name})`
                            : t('awaitingInvoiceBadge')}
                        </span>
                      </div>
                    </div>
                  )}
                </>
              )}

              <div className="mb-6">
                <p className="text-xs font-semibold mb-2">{t('approverSignaturesTitle')}</p>
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="w-10 text-center">{t('rowNumberShort')}</th>
                      <th className="text-start">{t('stepTitleLabel')}</th>
                      <th className="text-start">{t('requiredRoleLabel')}</th>
                      <th className="text-start">{t('approvedBy')}</th>
                      <th className="text-start">{t('status')}</th>
                      <th className="text-start">{t('date')}</th>
                      <th className="text-start">{t('notes')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {printTarget.steps.map((step, idx) => (
                      <tr key={step.id || idx}>
                        <td className="text-center font-mono">{idx + 1}</td>
                        <td className="font-medium">{step.title}</td>
                        <td>{roleLabel(step.requiredRole)}</td>
                        <td className="font-medium">{step.actorName || '—'}</td>
                        <td>{getStepStatusLabel(step.status, t)}</td>
                        <td className="font-mono">
                          {step.actedAt ? new Date(step.actedAt).toLocaleString() : '—'}
                        </td>
                        <td>{step.note || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })()}
    </div>
  );
};

export default RequestsHub;
