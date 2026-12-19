import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  User,
} from '../types';
import { useLanguage } from '../utils/LanguageContext';
import { useDialog } from '../utils/DialogContext';
import {
  APPROVAL_ROLES,
  canUserActOnRequest,
  canUserCorrectReturnedRequest,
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
  MAX_MATERIAL_QUOTATIONS,
  parseLocalDateYmd,
  resolveWorkflowForProject,
  userHasApprovalRole,
} from '../utils/workflowEngine';
import {
  dataUrlToBlobUrl,
  encodeRequestFile,
  formatFileSizeKb,
} from '../utils/fileAttachmentHelper';

interface Props {
  user: User;
}

type UnifiedRequest = EmployeeRequest | MaterialRequest;

interface PreviewFileState {
  title: string;
  fileName: string;
  mimeType: string;
  dataUrl: string;
  blobUrl?: string;
}

const EMPLOYEE_TYPES: { value: EmployeeRequestType; labelKey: string; fallback: string }[] = [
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

const LEGACY_EMPLOYEE_TYPES: { value: EmployeeRequestType; labelKey: string; fallback: string }[] = [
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
  const { t, isRtl } = useLanguage();
  const { showAlert, showConfirm } = useDialog();
  const [searchParams, setSearchParams] = useSearchParams();

  const [loading, setLoading] = useState(true);
  const [workflows, setWorkflows] = useState<ApprovalWorkflow[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [employeeRequests, setEmployeeRequests] = useState<EmployeeRequest[]>([]);
  const [materialRequests, setMaterialRequests] = useState<MaterialRequest[]>([]);

  // Two Separate Top-Level Category Tabs + Scopes & Filters
  const [categoryTab, setCategoryTab] = useState<RequestCategory>('employee');
  const [activeTab, setActiveTab] = useState<'approvals' | 'mine' | 'all'>('mine');
  const [statusFilter, setStatusFilter] = useState<'all' | RequestStatus>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const initialTabSelectedRef = useRef(false);
  const lastHandledDeepLinkRef = useRef<string | null>(null);

  // Detail modal
  const [selectedRequest, setSelectedRequest] = useState<UnifiedRequest | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [acting, setActing] = useState(false);

  // Return-for-correction edit & resubmit state (requester only)
  const [resubmitting, setResubmitting] = useState(false);
  const [resubmissionNote, setResubmissionNote] = useState('');
  const [editEmpType, setEditEmpType] = useState<EmployeeRequestType>('leave');
  const [editEmpTitle, setEditEmpTitle] = useState('');
  const [editEmpDescription, setEditEmpDescription] = useState('');
  const [editEmpRequestDate, setEditEmpRequestDate] = useState('');
  const [editEmpStartDate, setEditEmpStartDate] = useState('');
  const [editEmpEndDate, setEditEmpEndDate] = useState('');
  const [editMatTitle, setEditMatTitle] = useState('');
  const [editMatDescription, setEditMatDescription] = useState('');
  const [editMatRequestDate, setEditMatRequestDate] = useState('');
  const [editMatDeliveryDate, setEditMatDeliveryDate] = useState('');
  const [editMatDeliveryLocation, setEditMatDeliveryLocation] = useState('');
  const [editMatItems, setEditMatItems] = useState<MaterialRequestItem[]>([createBlankItem()]);
  const [editMatAttachments, setEditMatAttachments] = useState<
    Array<Pick<RequestAttachment, 'id' | 'name' | 'mimeType' | 'sizeBytes' | 'dataUrl' | 'uploadedByUid' | 'uploadedByName' | 'uploadedAt'>>
  >([]);

  // Quotations / Single Source / Invoice state in Detail Modal
  const [quotationVendorName, setQuotationVendorName] = useState('');
  const [quotationNotes, setQuotationNotes] = useState('');
  const [uploadingQuotation, setUploadingQuotation] = useState(false);
  const [singleSourceReason, setSingleSourceReason] = useState('');
  const [togglingSingleSource, setTogglingSingleSource] = useState(false);
  const [uploadingInvoice, setUploadingInvoice] = useState(false);

  // In-app Preview Modal & Official Print Target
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
  const hasApprovalRole = useMemo(() => userHasApprovalRole(user), [user]);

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

  const roleLabel = (role: ApprovalRole | string | null | undefined) => {
    if (!role) return '';
    const found = APPROVAL_ROLES.find((r) => r.value === role);
    return found ? (t(found.labelKey) || found.defaultLabel) : String(role);
  };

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

  // Per-tab collections so Employee Requests & Material Requests stay completely separate
  const currentCategoryRequests = useMemo<UnifiedRequest[]>(
    () => (categoryTab === 'employee' ? employeeRequests : materialRequests),
    [categoryTab, employeeRequests, materialRequests]
  );

  const tabPendingMyApproval = useMemo(
    () => currentCategoryRequests.filter((req) => canUserActOnRequest(req, user)),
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
    if (activeTab === 'approvals' && !loading && !showApprovalsSection) {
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

    const match = allRequests.find(
      (r) => r.id === reqId && (!reqCat || r.category === reqCat)
    );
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

  const seedDetailModalForRequest = (req: UnifiedRequest) => {
    setPrintingRequest(null);
    setDecisionNote('');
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

  const closeDetailModal = () => {
    setSelectedRequest(null);
    setPrintingRequest(null);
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

  const openDetailModal = (req: UnifiedRequest) => {
    seedDetailModalForRequest(req);
  };

  const baseList = useMemo(() => {
    if (activeTab === 'approvals') return tabPendingMyApproval;
    if (activeTab === 'mine') return tabMyRequests;
    return currentCategoryRequests;
  }, [activeTab, tabPendingMyApproval, tabMyRequests, currentCategoryRequests]);

  const visibleRequests = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return baseList.filter((req) => {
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
  }, [baseList, statusFilter, searchTerm]);

  const empOpenCount = useMemo(
    () => employeeRequests.filter((r) => r.status === 'pending' || r.status === 'returned').length,
    [employeeRequests]
  );

  const matOpenCount = useMemo(
    () => materialRequests.filter((r) => r.status === 'pending' || r.status === 'returned').length,
    [materialRequests]
  );

  const stats = useMemo(() => {
    const scopeList = showApprovalsSection ? currentCategoryRequests : tabMyRequests;
    return {
      awaitingMe: showApprovalsSection ? pendingAllApprovalsCount : 0,
      openTotal: scopeList.filter((r) => r.status === 'pending' || r.status === 'returned').length,
      approvedTotal: scopeList.filter((r) => r.status === 'approved').length,
      rejectedOrCancelled: scopeList.filter(
        (r) => r.status === 'rejected' || r.status === 'cancelled'
      ).length,
    };
  }, [showApprovalsSection, pendingAllApprovalsCount, currentCategoryRequests, tabMyRequests]);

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
      if (!empStartDate || !empEndDate) {
        await showAlert(t('leaveDatesRequiredError'), t('warning'), 'warning');
        return;
      }
      if (empEndDate < empStartDate) {
        await showAlert(t('leaveEndBeforeStartError'), t('warning'), 'warning');
        return;
      }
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
    if (validItems.length === 0) {
      await showAlert(t('materialItemsRequired'), t('warning'), 'warning');
      return;
    }
    if (validItems.some((item) => !Number.isFinite(item.quantity) || item.quantity <= 0)) {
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

  const handleDecision = async (decision: 'approve' | 'return' | 'reject') => {
    if (!selectedRequest) return;
    if (decision === 'reject' && !decisionNote.trim()) {
      await showAlert(t('rejectionReasonRequired'), t('warning'), 'warning');
      return;
    }
    if (decision === 'return' && !decisionNote.trim()) {
      await showAlert(t('returnReasonRequired'), t('warning'), 'warning');
      return;
    }
    setActing(true);
    try {
      if (decision === 'return') {
        await dataService.returnRequestForCorrection(
          selectedRequest.category,
          selectedRequest.id,
          decisionNote.trim()
        );
      } else {
        await dataService.decideRequest(
          selectedRequest.category,
          selectedRequest.id,
          decision,
          decisionNote.trim()
        );
      }
      setDecisionNote('');
      closeDetailModal();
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

  const getStatusBadge = (status: RequestStatus) => {
    switch (status) {
      case 'approved':
        return { cls: 'bg-emerald-50 text-emerald-700', label: t('statusApproved') };
      case 'returned':
        return { cls: 'bg-amber-100 text-amber-800 border border-amber-200', label: t('statusReturned') };
      case 'rejected':
        return { cls: 'bg-rose-50 text-rose-700', label: t('statusRejected') };
      case 'cancelled':
        return { cls: 'bg-slate-100 text-slate-600', label: t('statusCancelled') };
      default:
        return { cls: 'bg-amber-50 text-amber-700', label: t('statusPending') };
    }
  };

  const renderQuotationBadge = (req: MaterialRequest) => {
    const qs = getMaterialQuotationStatus(req);
    if (qs.isSingleSource) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-violet-50 text-violet-700 border border-violet-200 animate-badgeIn">
          {t('singleSourceBadge')}
        </span>
      );
    }
    if (qs.isComplete) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 tabular-nums animate-badgeIn">
          {t('quotationsCompleteBadge')}
        </span>
      );
    }
    const unitWord = qs.remaining === 1 ? t('quotationSingular') : t('quotationPlural');
    return (
      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 tabular-nums animate-badgeIn">
        {t('remainingQuotationsLabel')} {qs.remaining} {unitWord} ({qs.count}/{qs.required})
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
      return found ? (t(found.labelKey) || found.fallback) : req.requestType;
    }
    return t('materialRequestBadge');
  };

  const unitLabel = (unit: string) => {
    const found = EXPANDED_MATERIAL_UNITS.find((u) => u.value === unit);
    return found ? (t(found.labelKey) || found.fallback) : unit;
  };

  const stepStatusLabel = (status: string) => {
    switch (status) {
      case 'waiting':
        return t('stepStatusWaiting');
      case 'pending':
        return t('stepStatusPending');
      case 'returned':
        return t('stepStatusReturned');
      case 'approved':
        return t('stepStatusApproved');
      case 'rejected':
        return t('stepStatusRejected');
      case 'skipped':
        return t('stepStatusSkipped');
      default:
        return status;
    }
  };

  const printTarget: UnifiedRequest | null =
    printingRequest || (selectedRequest?.status === 'approved' ? selectedRequest : null);

  if (loading) {
    return (
      <div className="p-20 text-center">
        <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
        <p className="text-slate-400 font-black text-xs uppercase tracking-widest">{t('loading')}</p>
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 animate-fadeIn pb-20 text-start" dir={isRtl ? 'rtl' : 'ltr'}>
      {/* INTERACTIVE SCREEN VIEW (HIDDEN WHEN PRINTING) */}
      <div className="no-print space-y-6">
        {/* HEADER */}
        <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4 min-w-0">
          <div className="text-start min-w-0 flex-1">
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
              {showApprovalsSection ? t('requestsHubTitle') : t('requestsOnlyTitle')}
            </h1>
            <p className="text-slate-500 text-sm mt-1 leading-relaxed">
              {showApprovalsSection ? t('requestsHubSub') : t('requestsOnlySub')}
              {userAssignedProjects.length > 0 && (
                <span className="ms-2 text-slate-700 font-semibold inline-block">
                  · {t('yourProjectLabel')}: {userAssignedProjects.map((p) => p.name).join(', ')}
                </span>
              )}
              {userApprovalRoles.length > 0 && (
                <span className="ms-2 text-indigo-600 font-semibold inline-block">
                  · {t('yourRolesLabel')}: {userApprovalRoles.map((r) => roleLabel(r)).join(', ')}
                </span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2.5 flex-wrap w-full xl:w-auto min-w-0">
            {user.role === 'admin' && (
              <Link
                to="/admin/workflows"
                className="h-10 px-4 bg-white border border-slate-200 text-slate-700 rounded-xl font-bold text-sm hover:bg-slate-50 transition-all inline-flex items-center gap-2 whitespace-nowrap"
              >
                <i className="fa-solid fa-diagram-project"></i>
                <span>{t('manageWorkflowsBtn')}</span>
              </Link>
            )}
            <button
              type="button"
              onClick={openEmpModal}
              className="h-10 px-4 bg-indigo-600 text-white rounded-xl font-bold text-sm hover:bg-indigo-700 transition-all inline-flex items-center gap-2 whitespace-nowrap shadow-sm"
            >
              <i className="fa-solid fa-user-check"></i>
              <span>{t('newEmployeeRequestBtn')}</span>
            </button>
            <button
              type="button"
              onClick={openMatModal}
              className="h-10 px-4 bg-slate-900 text-white rounded-xl font-bold text-sm hover:bg-slate-800 transition-all inline-flex items-center gap-2 whitespace-nowrap shadow-sm"
            >
              <i className="fa-solid fa-boxes-stacked"></i>
              <span>{t('newMaterialRequestBtn')}</span>
            </button>
          </div>
        </div>

        {/* SUMMARY KPI ROW */}
        <div
          className={`grid gap-3 w-full ${
            showApprovalsSection ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-3'
          }`}
        >
          {showApprovalsSection && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 text-start min-w-0">
              <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider truncate">{t('awaitingMyApproval')}</p>
              <p className="text-2xl font-black text-indigo-600 mt-1 tabular-nums">{stats.awaitingMe}</p>
            </div>
          )}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 text-start min-w-0">
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider truncate">{t('openInProgress')}</p>
            <p className="text-2xl font-black text-amber-600 mt-1 tabular-nums">{stats.openTotal}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4 text-start min-w-0">
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider truncate">{t('statusApproved')}</p>
            <p className="text-2xl font-black text-emerald-600 mt-1 tabular-nums">{stats.approvedTotal}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4 text-start min-w-0">
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider truncate">{t('closedRequests')}</p>
            <p className="text-2xl font-black text-slate-700 mt-1 tabular-nums">{stats.rejectedOrCancelled}</p>
          </div>
        </div>

        {/* TWO SEPARATE CATEGORY TABS (EMPLOYEE REQUESTS | MATERIAL REQUESTS) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
          <button
            type="button"
            onClick={() => setCategoryTab('employee')}
            className={`p-4 rounded-2xl border-2 text-start transition-all flex items-center justify-between gap-3 ${
              categoryTab === 'employee'
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-md'
                : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <span
                className={`w-10 h-10 rounded-xl inline-flex items-center justify-center text-sm shrink-0 ${
                  categoryTab === 'employee' ? 'bg-white/20 text-white' : 'bg-indigo-50 text-indigo-600'
                }`}
              >
                <i className="fa-solid fa-user-check"></i>
              </span>
              <div className="min-w-0">
                <p className="text-sm font-black truncate">{t('employeeRequests')}</p>
                <p
                  className={`text-[11px] font-semibold truncate ${
                    categoryTab === 'employee' ? 'text-indigo-100' : 'text-slate-400'
                  }`}
                >
                  {showApprovalsSection
                    ? `${pendingEmpApprovals.length} ${t('awaitingMyApproval')}`
                    : `${empOpenCount} ${t('openInProgress')}`}
                </p>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg text-xs font-black tabular-nums shrink-0 ${
                categoryTab === 'employee' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {employeeRequests.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setCategoryTab('material')}
            className={`p-4 rounded-2xl border-2 text-start transition-all flex items-center justify-between gap-3 ${
              categoryTab === 'material'
                ? 'bg-slate-900 text-white border-slate-900 shadow-md'
                : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <span
                className={`w-10 h-10 rounded-xl inline-flex items-center justify-center text-sm shrink-0 ${
                  categoryTab === 'material' ? 'bg-white/15 text-white' : 'bg-slate-100 text-slate-800'
                }`}
              >
                <i className="fa-solid fa-boxes-stacked"></i>
              </span>
              <div className="min-w-0">
                <p className="text-sm font-black truncate">{t('materialRequests')}</p>
                <p
                  className={`text-[11px] font-semibold truncate ${
                    categoryTab === 'material' ? 'text-slate-300' : 'text-slate-400'
                  }`}
                >
                  {showApprovalsSection
                    ? `${pendingMatApprovals.length} ${t('awaitingMyApproval')}`
                    : `${matOpenCount} ${t('openInProgress')}`}
                </p>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg text-xs font-black tabular-nums shrink-0 ${
                categoryTab === 'material' ? 'bg-white/15 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {materialRequests.length}
            </span>
          </button>
        </div>

        {/* ACTIVE CATEGORY SCOPE TABS, FILTERS & LIST */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 w-full min-w-0">
          <div className="space-y-3 w-full min-w-0">
            {showApprovalsSection || canViewAllInActiveTab ? (
              <div className="flex flex-wrap items-center gap-2 w-full">
                {showApprovalsSection && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('approvals')}
                    className={`h-10 px-3.5 sm:px-4 rounded-xl text-xs font-bold border transition-all whitespace-nowrap inline-flex items-center gap-2 ${
                      activeTab === 'approvals'
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span>{t('pendingMyApprovalTab')}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[11px] tabular-nums ${
                        activeTab === 'approvals' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {tabPendingMyApproval.length}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setActiveTab('mine')}
                  className={`h-10 px-3.5 sm:px-4 rounded-xl text-xs font-bold border transition-all whitespace-nowrap inline-flex items-center gap-2 ${
                    activeTab === 'mine'
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span>{t('myRequestsTab')}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[11px] tabular-nums ${
                      activeTab === 'mine' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {tabMyRequests.length}
                  </span>
                </button>

                {canViewAllInActiveTab && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('all')}
                    className={`h-10 px-3.5 sm:px-4 rounded-xl text-xs font-bold border transition-all whitespace-nowrap inline-flex items-center gap-2 ${
                      activeTab === 'all'
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span>{t('allCompanyRequestsTab')}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[11px] tabular-nums ${
                        activeTab === 'all' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {currentCategoryRequests.length}
                    </span>
                  </button>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-black text-slate-900">
                  {t('myRequestsTab')}{' '}
                  <span className="text-slate-400 font-bold tabular-nums">({tabMyRequests.length})</span>
                </h2>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="h-10 w-full min-w-0 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none text-start"
              >
                <option value="all">{t('allStatusesOption')}</option>
                <option value="pending">{t('statusPending')}</option>
                <option value="returned">{t('statusReturned')}</option>
                <option value="approved">{t('statusApproved')}</option>
                <option value="rejected">{t('statusRejected')}</option>
                <option value="cancelled">{t('statusCancelled')}</option>
              </select>
              <div className="relative w-full min-w-0">
                <i className="fa-solid fa-magnifying-glass absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={t('searchRequestsPlaceholder')}
                  className="h-10 w-full min-w-0 ps-8 pe-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500 text-start"
                />
              </div>
            </div>
          </div>

          {/* ACTIVE CATEGORY LIST */}
          <div className="pt-2 border-t border-slate-100">
            {visibleRequests.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-1.5">
                <p className="text-slate-600 font-bold text-sm">
                  {categoryTab === 'employee'
                    ? t('noEmployeeRequestsMatching')
                    : t('noMaterialRequestsMatching')}
                </p>
                <p className="text-slate-400 text-xs">{t('noRequestsHint')}</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleRequests.map((req) => {
                  const badge = getStatusBadge(req.status);
                  const actionable = canUserActOnRequest(req, user);
                  const needsMyCorrection = canUserCorrectReturnedRequest(req, user);
                  const reqDate = getRequestDisplayDate(req);
                  const isMaterial = req.category === 'material';
                  const canViewProcurement = isMaterial && canViewMaterialProcurementDetails(req, user);
                  const matStatus = canViewProcurement ? getMaterialQuotationStatus(req) : null;

                  return (
                    <div
                      key={`${req.category}-${req.id}`}
                      onClick={() => openDetailModal(req)}
                      className="py-3.5 px-2 sm:px-3 hover:bg-slate-50/80 rounded-xl transition-colors cursor-pointer flex flex-col md:flex-row md:items-center justify-between gap-3 md:gap-4 min-w-0"
                    >
                      <div className="space-y-1.5 text-start min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-bold text-slate-600 tabular-nums" dir="ltr">
                            #{req.requestCode}
                          </span>
                          <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-bold animate-badgeIn ${badge.cls}`}>
                            {(req.status === 'pending' || req.status === 'returned') && (
                              <span
                                className={`status-dot-live w-1.5 h-1.5 ${
                                  req.status === 'returned' ? 'text-amber-600' : 'text-amber-500'
                                }`}
                                aria-hidden="true"
                              ></span>
                            )}
                            {badge.label}
                          </span>
                          {actionable && (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-600 text-white animate-badgeIn animate-statusPulse">
                              <span className="status-dot-live w-1.5 h-1.5 text-white" aria-hidden="true"></span>
                              {t('actionRequiredBadge')}
                            </span>
                          )}
                          {needsMyCorrection && (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-600 text-white animate-badgeIn animate-statusPulse">
                              <span className="status-dot-live w-1.5 h-1.5 text-white" aria-hidden="true"></span>
                              {t('correctionNeededBadge')}
                            </span>
                          )}
                          {canViewProcurement && renderQuotationBadge(req)}
                          {canViewProcurement && req.status === 'approved' && (
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold animate-badgeIn ${
                                matStatus?.hasInvoice
                                  ? 'bg-teal-50 text-teal-700 border border-teal-200'
                                  : 'bg-slate-100 text-slate-600 border border-slate-200'
                              }`}
                            >
                              {matStatus?.hasInvoice ? t('invoiceUploadedBadge') : t('awaitingInvoiceBadge')}
                            </span>
                          )}
                          {isMaterial && req.attachments && req.attachments.length > 0 && (
                            <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-600 inline-flex items-center gap-1 animate-badgeIn">
                              <i className="fa-solid fa-paperclip text-[10px]"></i>
                              {req.attachments.length}
                            </span>
                          )}
                        </div>

                        <h3 className="text-sm font-bold text-slate-900 truncate">{req.title}</h3>
                        <p className="text-xs text-slate-500 truncate">
                          {req.requesterName}
                          {req.category === 'employee' ? ` · ${getRequestTypeLabel(req)}` : ''}
                          {req.projectName ? ` · ${req.projectName}` : ''}
                          {isMaterial && req.neededByDate ? ` · ${t('deliveryDateLabel')}: ${req.neededByDate}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center justify-between md:justify-end gap-3 sm:gap-4 min-w-0 pt-2 md:pt-0 border-t md:border-t-0 border-slate-100">
                        <div className="md:w-44 min-w-0 text-start md:text-end">
                          {(req.status === 'pending' || req.status === 'returned') && req.currentStepIndex >= 0 ? (
                            <>
                              <p className="text-xs font-bold text-slate-800 truncate">
                                {t('stepLabel')} {req.currentStepIndex + 1}/{req.steps.length}: {req.currentStepTitle}
                              </p>
                              <p className={`text-[11px] truncate ${req.status === 'returned' ? 'text-amber-700 font-semibold' : 'text-slate-500'}`}>
                                {req.status === 'returned' ? t('returnedAtStepLabel') : t('waitingForRole')}:{' '}
                                {roleLabel(req.currentStepRole)}
                              </p>
                            </>
                          ) : (
                            <p className="text-xs font-medium text-slate-500 tabular-nums" dir="ltr">
                              {reqDate}
                            </p>
                          )}
                        </div>

                        <div className="text-end shrink-0">
                          {isMaterial ? (
                            <p className="text-xs font-bold text-slate-800 tabular-nums">
                              {req.items.length} {t('itemsCountLabel')}
                            </p>
                          ) : (
                            typeof req.amount === 'number' &&
                            req.amount > 0 && (
                              <p className="text-xs font-bold text-slate-900 font-mono tabular-nums">
                                {req.amount.toFixed(2)} {req.currency || 'SAR'}
                              </p>
                            )
                          )}
                          <p className="text-[11px] text-slate-500 font-mono tabular-nums" dir="ltr">
                            {reqDate}
                          </p>
                        </div>

                        {req.status === 'approved' && (
                          <button
                            type="button"
                            onClick={(e) => handlePrintApprovedRequest(req, e)}
                            className="h-8 px-2.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                            title={t('printFormBtn')}
                          >
                            <i className="fa-solid fa-print"></i>
                            <span className="hidden sm:inline">{t('printFormBtn')}</span>
                          </button>
                        )}

                        <i
                          className={`fa-solid ${isRtl ? 'fa-chevron-left' : 'fa-chevron-right'} text-slate-300 text-xs shrink-0`}
                        ></i>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* CREATE EMPLOYEE REQUEST MODAL */}
      {showEmpModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[200] flex items-center justify-center p-4 no-print">
          <form
            onSubmit={handleSubmitEmployeeRequest}
            className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[88vh] overflow-hidden flex flex-col"
            dir={isRtl ? 'rtl' : 'ltr'}
          >
            <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div className="text-start">
                <h2 className="text-xl font-black text-slate-900">{t('newEmployeeRequestBtn')}</h2>
              </div>
              <button type="button" onClick={() => setShowEmpModal(false)} className="text-slate-400 hover:text-slate-700">
                <i className="fa-solid fa-xmark text-xl"></i>
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Project / Worksite (Required) */}
                {selectableProjects.length === 0 ? (
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold text-start">
                    {user.role === 'admin' ? t('noCompanyProjectsError') : t('noAssignedProjectsError')}
                  </div>
                ) : selectableProjects.length === 1 ? (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5 text-start">
                      {t('projectRequiredLabel')} <span className="text-rose-500">*</span>
                    </label>
                    <div className="w-full px-3.5 py-2.5 bg-slate-100 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 text-start">
                      {selectableProjects[0].name}
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5 text-start">
                      {t('projectRequiredLabel')} <span className="text-rose-500">*</span>
                    </label>
                    <select
                      required
                      value={empProjectId}
                      onChange={(e) => handleEmpProjectChange(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      {selectableProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Request Date (Default Today) */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5 text-start">
                    {t('requestDateLabel')} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={empRequestDate}
                    onChange={(e) => setEmpRequestDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {activeEmpWorkflows.length === 0 && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 font-medium text-start">
                  {t('noActiveWorkflowWarning')}
                </div>
              )}

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs flex items-center justify-between gap-2 text-start">
                <span className="font-bold text-slate-600">{t('employeeManagerLabel')}:</span>
                <span className={`font-black ${user.managerName ? 'text-indigo-700' : 'text-amber-700'}`}>
                  {user.managerName || t('noManagerAssignedOption')}
                </span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5 text-start">{t('requestTypeLabel')}</label>
                <select
                  value={empType}
                  onChange={(e) => {
                    const nextType = e.target.value as EmployeeRequestType;
                    setEmpType(nextType);
                    if (nextType !== 'leave') {
                      setEmpStartDate('');
                      setEmpEndDate('');
                    }
                  }}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  {EMPLOYEE_TYPES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {t(opt.labelKey) || opt.fallback}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5 text-start">{t('requestTitleLabel')}</label>
                <input
                  type="text"
                  required
                  value={empTitle}
                  onChange={(e) => setEmpTitle(e.target.value)}
                  placeholder={t('empTitlePlaceholder')}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {empType === 'leave' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5 text-start">
                      {t('fromDate')} <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={empStartDate}
                      onChange={(e) => setEmpStartDate(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5 text-start">
                      {t('toDate')} <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="date"
                      required
                      min={empStartDate || undefined}
                      value={empEndDate}
                      onChange={(e) => setEmpEndDate(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5 text-start">{t('requestDetailsLabel')}</label>
                <textarea
                  rows={3}
                  value={empDescription}
                  onChange={(e) => setEmpDescription(e.target.value)}
                  placeholder={t('requestDetailsPlaceholder')}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setShowEmpModal(false)}
                className="px-5 py-2.5 bg-white border border-slate-200 text-slate-700 rounded-xl font-bold text-xs hover:bg-slate-100"
              >
                {t('cancel')}
              </button>
              <button
                type="submit"
                disabled={submittingEmp || activeEmpWorkflows.length === 0 || selectableProjects.length === 0}
                className="px-6 py-2.5 bg-indigo-600 text-white rounded-xl font-bold text-xs hover:bg-indigo-700 disabled:opacity-50"
              >
                {submittingEmp ? t('loading') : t('submitRequestBtn')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CREATE MATERIAL REQUEST MODAL */}
      {showMatModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[200] flex items-end sm:items-center justify-center p-0 sm:p-4 no-print">
          <form
            onSubmit={handleSubmitMaterialRequest}
            className="bg-white rounded-t-3xl sm:rounded-3xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[92vh] sm:max-h-[90vh] overflow-hidden flex flex-col"
            dir={isRtl ? 'rtl' : 'ltr'}
          >
            <div className="px-4 sm:px-6 py-4 sm:py-5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div className="text-start">
                <h2 className="text-lg sm:text-xl font-black text-slate-900">{t('newMaterialRequestBtn')}</h2>
              </div>
              <button type="button" onClick={() => setShowMatModal(false)} className="text-slate-400 hover:text-slate-700 p-1">
                <i className="fa-solid fa-xmark text-xl"></i>
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Project / Worksite (Required) */}
                {selectableProjects.length === 0 ? (
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold text-start">
                    {user.role === 'admin' ? t('noCompanyProjectsError') : t('noAssignedProjectsError')}
                  </div>
                ) : selectableProjects.length === 1 ? (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5 text-start">
                      {t('projectRequiredLabel')} <span className="text-rose-500">*</span>
                    </label>
                    <div className="w-full px-3.5 py-2.5 bg-slate-100 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 text-start">
                      {selectableProjects[0].name}
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5 text-start">
                      {t('projectRequiredLabel')} <span className="text-rose-500">*</span>
                    </label>
                    <select
                      required
                      value={matProjectId}
                      onChange={(e) => handleMatProjectChange(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      {selectableProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Request Date (Default Today) */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5 text-start">
                    {t('requestDateLabel')} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={matRequestDate}
                    onChange={(e) => handleMatRequestDateChange(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                {/* Delivery Date (Min = Request Date + 3 Days) */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5 text-start">
                    {t('deliveryDateLabel')} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    min={minDeliveryDate}
                    value={matDeliveryDate}
                    onChange={(e) => setMatDeliveryDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <p className="text-[11px] text-slate-400 mt-1 text-start">{t('deliveryDateMinHint')}</p>
                </div>
              </div>

              {activeMatWorkflows.length === 0 && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 font-medium text-start">
                  {t('noActiveWorkflowWarning')}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5 text-start">{t('requestTitleLabel')}</label>
                <input
                  type="text"
                  required
                  value={matTitle}
                  onChange={(e) => setMatTitle(e.target.value)}
                  placeholder={t('matTitlePlaceholder')}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* REQUESTED ITEMS: STACKED TOUCH CARDS ON MOBILE + EXCEL WORKSHEET ON DESKTOP */}
              <div className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-black text-slate-900">
                    {t('materialItemsTitle')}{' '}
                    <span className="text-slate-400 font-bold tabular-nums">({matItems.length})</span>
                  </label>
                  <button
                    type="button"
                    tabIndex={-1}
                    disabled={matItems.length >= MAX_MATERIAL_ITEMS}
                    onClick={() => appendGridRowAndFocus(0)}
                    className="h-8 px-3 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-40 text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <i className="fa-solid fa-plus"></i>
                    <span>{t('addLineItemBtn')}</span>
                  </button>
                </div>

                {/* Mobile Card Stack (< md) */}
                <div className="md:hidden space-y-2.5">
                  {matItems.map((item, idx) => (
                    <div
                      key={item.id}
                      className="p-3 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono font-black text-slate-500 tabular-nums">
                          #{idx + 1}
                        </span>
                        <button
                          type="button"
                          disabled={matItems.length <= 1}
                          onClick={() => removeGridRowAndFocus(idx, 0)}
                          className="h-7 px-2 rounded-lg text-rose-500 hover:bg-rose-50 disabled:opacity-25 text-xs inline-flex items-center gap-1"
                          title={t('delete')}
                        >
                          <i className="fa-solid fa-trash-can"></i>
                        </button>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-500 mb-1 text-start">
                          {t('itemLabel')}
                        </label>
                        <input
                          type="text"
                          value={item.name}
                          onChange={(e) => updateMatItem(idx, { name: e.target.value })}
                          placeholder={t('itemNamePlaceholder')}
                          className="w-full h-11 px-3 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500 text-start"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-500 mb-1 text-start">
                            {t('qtyLabel')}
                          </label>
                          <input
                            type="number"
                            inputMode="decimal"
                            min={1}
                            step="any"
                            value={item.quantity === 0 ? '' : item.quantity}
                            onFocus={(e) => e.currentTarget.select()}
                            onBlur={(e) => {
                              const val = Number(e.target.value);
                              if (!Number.isFinite(val) || val <= 0) {
                                updateMatItem(idx, { quantity: 1 });
                              }
                            }}
                            onChange={(e) => {
                              const raw = e.target.value;
                              updateMatItem(idx, { quantity: raw === '' ? 0 : Number(raw) });
                            }}
                            className="w-full h-11 px-3 bg-white border border-slate-200 rounded-xl text-sm font-mono font-bold text-slate-900 text-center outline-none focus:ring-2 focus:ring-indigo-500 tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-500 mb-1 text-start">
                            {t('unitLabelCol')}
                          </label>
                          <select
                            value={item.unit}
                            onChange={(e) => updateMatItem(idx, { unit: e.target.value })}
                            className="w-full h-11 px-2.5 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500 text-start"
                          >
                            {EXPANDED_MATERIAL_UNITS.map((u) => (
                              <option key={u.value} value={u.value}>
                                {t(u.labelKey) || u.fallback}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  ))}

                  <button
                    type="button"
                    disabled={matItems.length >= MAX_MATERIAL_ITEMS}
                    onClick={() => appendGridRowAndFocus(0)}
                    className="w-full h-10 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/50 text-indigo-700 hover:bg-indigo-50 disabled:opacity-40 text-xs font-bold inline-flex items-center justify-center gap-1.5"
                  >
                    <i className="fa-solid fa-plus"></i>
                    <span>{t('addLineItemBtn')}</span>
                  </button>
                </div>

                {/* Desktop Excel-Style Worksheet (>= md) */}
                <div className="hidden md:block border border-slate-300 rounded-xl overflow-hidden bg-white shadow-xs">
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-start">
                      <thead>
                        <tr className="bg-slate-100 border-b border-slate-300 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                          <th className="w-10 px-2 py-2 text-center border-e border-slate-200">{t('rowNumberShort')}</th>
                          <th className="min-w-[240px] px-3 py-2 text-start border-e border-slate-200">{t('itemLabel')}</th>
                          <th className="w-28 px-2 py-2 text-center border-e border-slate-200">{t('qtyLabel')}</th>
                          <th className="w-40 px-2 py-2 text-start border-e border-slate-200">{t('unitLabelCol')}</th>
                          <th className="w-10 px-1 py-2 text-center"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {matItems.map((item, idx) => (
                          <tr key={item.id} className="border-b border-slate-200 last:border-b-0 focus-within:bg-indigo-50/40">
                            <td className="px-2 py-1 text-center text-[11px] font-mono font-bold text-slate-400 bg-slate-50/70 border-e border-slate-200 select-none tabular-nums">
                              {idx + 1}
                            </td>
                            <td className="p-0 border-e border-slate-200">
                              <input
                                ref={(el) => {
                                  gridCellRefs.current[`${idx}-0`] = el;
                                }}
                                type="text"
                                value={item.name}
                                onChange={(e) => updateMatItem(idx, { name: e.target.value })}
                                onKeyDown={(e) => handleGridCellKeyDown(e, idx, 0)}
                                placeholder={t('itemNamePlaceholder')}
                                className="w-full h-9 px-2.5 bg-transparent text-xs font-semibold text-slate-900 outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-indigo-500 text-start"
                              />
                            </td>
                            <td className="p-0 border-e border-slate-200">
                              <input
                                ref={(el) => {
                                  gridCellRefs.current[`${idx}-1`] = el;
                                }}
                                type="number"
                                min={1}
                                step="any"
                                value={item.quantity === 0 ? '' : item.quantity}
                                onFocus={(e) => e.currentTarget.select()}
                                onBlur={(e) => {
                                  const val = Number(e.target.value);
                                  if (!Number.isFinite(val) || val <= 0) {
                                    updateMatItem(idx, { quantity: 1 });
                                  }
                                }}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  updateMatItem(idx, { quantity: raw === '' ? 0 : Number(raw) });
                                }}
                                onKeyDown={(e) => handleGridCellKeyDown(e, idx, 1)}
                                className="w-full h-9 px-2 bg-transparent text-xs font-mono font-bold text-slate-900 text-center outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-indigo-500 tabular-nums"
                              />
                            </td>
                            <td className="p-0 border-e border-slate-200">
                              <select
                                ref={(el) => {
                                  gridCellRefs.current[`${idx}-2`] = el;
                                }}
                                value={item.unit}
                                onChange={(e) => updateMatItem(idx, { unit: e.target.value })}
                                onKeyDown={(e) => handleGridCellKeyDown(e, idx, 2)}
                                className="w-full h-9 px-2 bg-transparent text-xs font-semibold text-slate-800 outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-indigo-500 text-start cursor-pointer"
                              >
                                {EXPANDED_MATERIAL_UNITS.map((u) => (
                                  <option key={u.value} value={u.value}>
                                    {t(u.labelKey) || u.fallback}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="p-0 text-center bg-slate-50/40">
                              <button
                                type="button"
                                tabIndex={-1}
                                disabled={matItems.length <= 1}
                                onClick={() => removeGridRowAndFocus(idx, 0)}
                                className="w-full h-9 text-rose-500 hover:bg-rose-50 disabled:opacity-25 text-xs inline-flex items-center justify-center"
                                title={t('delete')}
                              >
                                <i className="fa-solid fa-trash-can"></i>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* REQUESTER ATTACHMENTS */}
              <div className="space-y-2 p-4 rounded-2xl bg-slate-50 border border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="block text-xs font-black text-slate-900">{t('requesterAttachmentsLabel')}</label>
                    <p className="text-[11px] text-slate-500">{t('attachFilesHint')}</p>
                  </div>
                  <label
                    className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all ${
                      matAttachments.length >= MAX_MATERIAL_ATTACHMENTS
                        ? 'bg-slate-200 text-slate-400 pointer-events-none'
                        : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <i className="fa-solid fa-paperclip"></i>
                    <span>{t('uploadAttachmentBtn')}</span>
                    <input
                      type="file"
                      multiple
                      accept="image/*,.pdf,application/pdf"
                      onChange={handleMaterialAttachmentsSelected}
                      disabled={matAttachments.length >= MAX_MATERIAL_ATTACHMENTS}
                      className="hidden"
                    />
                  </label>
                </div>

                {matAttachments.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {matAttachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <i
                            className={`fa-solid ${
                              att.mimeType.startsWith('image/') ? 'fa-file-image text-indigo-500' : 'fa-file-pdf text-rose-500'
                            }`}
                          ></i>
                          <span className="text-xs font-bold text-slate-800 truncate">{att.name}</span>
                          <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                            {formatFileSizeKb(att.sizeBytes)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => openFilePreview(t('requesterAttachmentsTitle'), att.name, att.mimeType, att.dataUrl)}
                            className="text-xs font-bold text-indigo-600 hover:underline"
                          >
                            {t('previewBtn')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setMatAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                            className="text-rose-500 hover:text-rose-700 text-xs"
                            title={t('delete')}
                          >
                            <i className="fa-solid fa-trash-can"></i>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5 text-start">{t('requestDetailsLabel')}</label>
                <textarea
                  rows={2}
                  value={matDescription}
                  onChange={(e) => setMatDescription(e.target.value)}
                  placeholder={t('requestDetailsPlaceholder')}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setShowMatModal(false)}
                className="px-5 py-2.5 bg-white border border-slate-200 text-slate-700 rounded-xl font-bold text-xs hover:bg-slate-100"
              >
                {t('cancel')}
              </button>
              <button
                type="submit"
                disabled={submittingMat || activeMatWorkflows.length === 0 || selectableProjects.length === 0}
                className="px-6 py-2.5 bg-slate-900 text-white rounded-xl font-bold text-xs hover:bg-slate-800 disabled:opacity-50"
              >
                {submittingMat ? t('loading') : t('submitRequestBtn')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* REQUEST DETAIL & APPROVAL TIMELINE MODAL */}
      {selectedRequest && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[200] flex items-center justify-center p-4 no-print">
          <div
            className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[90vh] overflow-hidden flex flex-col animate-fadeIn"
            dir={isRtl ? 'rtl' : 'ltr'}
          >
            <div className="px-6 py-5 border-b border-slate-200 flex items-start justify-between gap-4 shrink-0">
              <div className="text-start space-y-1 min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs font-bold text-slate-500 tabular-nums" dir="ltr">
                    #{selectedRequest.requestCode}
                  </span>
                  <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-bold animate-badgeIn ${getStatusBadge(selectedRequest.status).cls}`}>
                    {(selectedRequest.status === 'pending' || selectedRequest.status === 'returned') && (
                      <span
                        className={`status-dot-live w-1.5 h-1.5 ${
                          selectedRequest.status === 'returned' ? 'text-amber-600' : 'text-amber-500'
                        }`}
                        aria-hidden="true"
                      ></span>
                    )}
                    {getStatusBadge(selectedRequest.status).label}
                  </span>
                  {selectedRequest.category === 'material' &&
                    canViewMaterialProcurementDetails(selectedRequest, user) &&
                    renderQuotationBadge(selectedRequest)}
                </div>
                <h2 className="text-xl font-black text-slate-900">{selectedRequest.title}</h2>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {selectedRequest.status === 'approved' && (
                  <button
                    type="button"
                    onClick={() => handlePrintApprovedRequest(selectedRequest)}
                    className="h-9 px-3.5 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 inline-flex items-center gap-1.5"
                  >
                    <i className="fa-solid fa-print"></i>
                    <span>{t('printFormBtn')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeDetailModal}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <i className="fa-solid fa-xmark text-xl"></i>
                </button>
              </div>
            </div>

            <div className="p-6 space-y-6 overflow-y-auto flex-1 text-start">
              {/* METADATA GRID */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-200">
                <div>
                  <p className="text-[11px] font-bold text-slate-400 uppercase">{t('requesterLabel')}</p>
                  <p className="text-xs font-bold text-slate-900 mt-0.5">{selectedRequest.requesterName}</p>
                </div>
                <div>
                  <p className="text-[11px] font-bold text-slate-400 uppercase">{t('department')}</p>
                  <p className="text-xs font-bold text-slate-900 mt-0.5">{selectedRequest.requesterDepartment || '—'}</p>
                </div>
                <div>
                  <p className="text-[11px] font-bold text-slate-400 uppercase">{t('requestDateLabel')}</p>
                  <p className="text-xs font-bold text-slate-900 mt-0.5 tabular-nums" dir="ltr">
                    {getRequestDisplayDate(selectedRequest)}
                  </p>
                </div>
                {selectedRequest.category === 'employee' && (
                  <div>
                    <p className="text-[11px] font-bold text-slate-400 uppercase">{t('requestTypeLabel')}</p>
                    <p className="text-xs font-bold text-slate-900 mt-0.5">{getRequestTypeLabel(selectedRequest)}</p>
                  </div>
                )}
                <div>
                  <p className="text-[11px] font-bold text-slate-400 uppercase">{t('projectSite')}</p>
                  <p className="text-xs font-bold text-slate-900 mt-0.5">{selectedRequest.projectName || '—'}</p>
                </div>
                {selectedRequest.category === 'employee' && (selectedRequest.startDate || selectedRequest.endDate) && (
                  <div className="col-span-2">
                    <p className="text-[11px] font-bold text-slate-400 uppercase">{t('period')}</p>
                    <p className="text-xs font-bold text-slate-900 mt-0.5 tabular-nums">
                      {selectedRequest.startDate || '—'} → {selectedRequest.endDate || '—'}
                    </p>
                  </div>
                )}
                {selectedRequest.category === 'employee' && typeof selectedRequest.amount === 'number' && (
                  <div className="col-span-2">
                    <p className="text-[11px] font-bold text-slate-400 uppercase">{t('amountOptionalLabel')}</p>
                    <p className="text-xs font-black text-slate-900 font-mono tabular-nums mt-0.5">
                      {selectedRequest.amount.toFixed(2)} {selectedRequest.currency || 'SAR'}
                    </p>
                  </div>
                )}
                {selectedRequest.category === 'material' && (
                  <>
                    <div>
                      <p className="text-[11px] font-bold text-slate-400 uppercase">{t('deliveryDateLabel')}</p>
                      <p className="text-xs font-bold text-slate-900 mt-0.5 tabular-nums">{selectedRequest.neededByDate || '—'}</p>
                    </div>
                    {selectedRequest.deliveryLocation && (
                      <div>
                        <p className="text-[11px] font-bold text-slate-400 uppercase">{t('deliveryLocationLabel')}</p>
                        <p className="text-xs font-bold text-slate-900 mt-0.5">{selectedRequest.deliveryLocation}</p>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* RETURNED FOR CORRECTION BANNER */}
              {selectedRequest.status === 'returned' && (
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 space-y-1.5 text-start">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 text-xs font-black text-amber-900">
                      <i className="fa-solid fa-rotate-left"></i>
                      <span>{t('correctionBannerTitle')}</span>
                    </span>
                    {selectedRequest.returnedByName && (
                      <span className="text-xs font-bold text-amber-800">
                        · {selectedRequest.returnedByName}
                      </span>
                    )}
                    {selectedRequest.currentStepTitle && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-200/70 text-[11px] font-bold text-amber-950">
                        {selectedRequest.currentStepTitle}
                      </span>
                    )}
                  </div>
                  {selectedRequest.returnReason && (
                    <p className="text-sm font-medium text-amber-950 whitespace-pre-wrap">
                      {selectedRequest.returnReason}
                    </p>
                  )}
                </div>
              )}

              {/* LAST CORRECTION NOTE FROM REQUESTER (SHOWN TO APPROVER ONCE RESUBMITTED) */}
              {selectedRequest.status === 'pending' && selectedRequest.resubmissionNote && (
                <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 space-y-1 text-start">
                  <p className="text-[11px] font-black text-sky-900 uppercase tracking-wider">
                    <i className="fa-solid fa-reply me-1.5"></i>
                    {t('lastCorrectionNoteLabel')}
                  </p>
                  <p className="text-xs font-medium text-sky-950 whitespace-pre-wrap">
                    {selectedRequest.resubmissionNote}
                  </p>
                </div>
              )}

              {/* REQUESTER CORRECTION & RESUBMIT FORM */}
              {canUserCorrectReturnedRequest(selectedRequest, user) && (
                <form
                  onSubmit={handleResubmitCorrectedRequest}
                  className="p-4 sm:p-5 rounded-2xl bg-white border-2 border-amber-300 shadow-sm space-y-4 text-start"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap border-b border-amber-100 pb-3">
                    <h3 className="text-sm font-black text-slate-900">
                      <i className="fa-solid fa-pen-to-square text-amber-600 me-2"></i>
                      {t('editAndResubmitTitle')}
                    </h3>
                    {selectedRequest.currentStepTitle && (
                      <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 text-[11px] font-bold">
                        {selectedRequest.currentStepTitle}
                      </span>
                    )}
                  </div>

                  {selectedRequest.category === 'employee' ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1 text-start">
                            {t('requestTypeLabel')}
                          </label>
                          <select
                            value={editEmpType}
                            onChange={(e) => {
                              const nextType = e.target.value as EmployeeRequestType;
                              setEditEmpType(nextType);
                              if (nextType !== 'leave') {
                                setEditEmpStartDate('');
                                setEditEmpEndDate('');
                              }
                            }}
                            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                          >
                            {EMPLOYEE_TYPES.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {t(opt.labelKey) || opt.fallback}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1 text-start">
                            {t('requestDateLabel')} <span className="text-rose-500">*</span>
                          </label>
                          <input
                            type="date"
                            required
                            value={editEmpRequestDate}
                            onChange={(e) => setEditEmpRequestDate(e.target.value)}
                            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1 text-start">
                          {t('requestTitleLabel')} <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={editEmpTitle}
                          onChange={(e) => setEditEmpTitle(e.target.value)}
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>

                      {editEmpType === 'leave' && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1 text-start">
                              {t('fromDate')} <span className="text-rose-500">*</span>
                            </label>
                            <input
                              type="date"
                              required
                              value={editEmpStartDate}
                              onChange={(e) => setEditEmpStartDate(e.target.value)}
                              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1 text-start">
                              {t('toDate')} <span className="text-rose-500">*</span>
                            </label>
                            <input
                              type="date"
                              required
                              min={editEmpStartDate || undefined}
                              value={editEmpEndDate}
                              onChange={(e) => setEditEmpEndDate(e.target.value)}
                              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                          </div>
                        </div>
                      )}

                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1 text-start">
                          {t('requestDetailsLabel')}
                        </label>
                        <textarea
                          rows={3}
                          value={editEmpDescription}
                          onChange={(e) => setEditEmpDescription(e.target.value)}
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1 text-start">
                            {t('requestDateLabel')} <span className="text-rose-500">*</span>
                          </label>
                          <input
                            type="date"
                            required
                            value={editMatRequestDate}
                            onChange={(e) => handleEditMatRequestDateChange(e.target.value)}
                            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1 text-start">
                            {t('deliveryDateLabel')} <span className="text-rose-500">*</span>
                          </label>
                          <input
                            type="date"
                            required
                            min={getMinMaterialDeliveryDate(parseLocalDateYmd(editMatRequestDate))}
                            value={editMatDeliveryDate}
                            onChange={(e) => setEditMatDeliveryDate(e.target.value)}
                            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1 text-start">
                            {t('deliveryLocationLabel')}
                          </label>
                          <input
                            type="text"
                            value={editMatDeliveryLocation}
                            onChange={(e) => setEditMatDeliveryLocation(e.target.value)}
                            placeholder={t('deliveryLocationPlaceholder')}
                            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1 text-start">
                          {t('requestTitleLabel')} <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={editMatTitle}
                          onChange={(e) => setEditMatTitle(e.target.value)}
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>

                      {/* Editable Material Items */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-xs font-black text-slate-900">
                            {t('materialItemsTitle')} ({editMatItems.length})
                          </label>
                          <button
                            type="button"
                            disabled={editMatItems.length >= MAX_MATERIAL_ITEMS}
                            onClick={() => setEditMatItems((prev) => [...prev, createBlankItem()])}
                            className="h-8 px-3 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-40 text-xs font-bold inline-flex items-center gap-1"
                          >
                            <i className="fa-solid fa-plus"></i>
                            <span>{t('addLineItemBtn')}</span>
                          </button>
                        </div>

                        <div className="space-y-2">
                          {editMatItems.map((item, idx) => (
                            <div
                              key={item.id || idx}
                              className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                            >
                              <div className="sm:col-span-6">
                                <input
                                  type="text"
                                  value={item.name}
                                  onChange={(e) => updateEditMatItem(idx, { name: e.target.value })}
                                  placeholder={t('itemNamePlaceholder')}
                                  className="w-full h-9 px-2.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                                />
                              </div>
                              <div className="sm:col-span-2">
                                <input
                                  type="number"
                                  min={1}
                                  step="any"
                                  value={item.quantity === 0 ? '' : item.quantity}
                                  onBlur={(e) => {
                                    const val = Number(e.target.value);
                                    if (!Number.isFinite(val) || val <= 0) {
                                      updateEditMatItem(idx, { quantity: 1 });
                                    }
                                  }}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    updateEditMatItem(idx, { quantity: raw === '' ? 0 : Number(raw) });
                                  }}
                                  className="w-full h-9 px-2 bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold text-center outline-none focus:ring-2 focus:ring-indigo-500"
                                />
                              </div>
                              <div className="sm:col-span-3">
                                <select
                                  value={item.unit}
                                  onChange={(e) => updateEditMatItem(idx, { unit: e.target.value })}
                                  className="w-full h-9 px-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                                >
                                  {EXPANDED_MATERIAL_UNITS.map((u) => (
                                    <option key={u.value} value={u.value}>
                                      {t(u.labelKey) || u.fallback}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div className="sm:col-span-1 flex justify-end">
                                <button
                                  type="button"
                                  disabled={editMatItems.length <= 1}
                                  onClick={() => setEditMatItems((prev) => prev.filter((_, i) => i !== idx))}
                                  className="h-9 w-9 rounded-lg text-rose-500 hover:bg-rose-50 disabled:opacity-25 text-xs inline-flex items-center justify-center"
                                  title={t('delete')}
                                >
                                  <i className="fa-solid fa-trash-can"></i>
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Editable Material Attachments */}
                      <div className="space-y-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-xs font-bold text-slate-700">{t('requesterAttachmentsLabel')}</span>
                          <label
                            className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                              editMatAttachments.length >= MAX_MATERIAL_ATTACHMENTS
                                ? 'bg-slate-200 text-slate-400 pointer-events-none'
                                : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <i className="fa-solid fa-paperclip"></i>
                            <span>{t('uploadAttachmentBtn')}</span>
                            <input
                              type="file"
                              multiple
                              accept="image/*,.pdf,application/pdf"
                              onChange={handleEditMatAttachmentsSelected}
                              disabled={editMatAttachments.length >= MAX_MATERIAL_ATTACHMENTS}
                              className="hidden"
                            />
                          </label>
                        </div>
                        {editMatAttachments.length > 0 && (
                          <div className="space-y-1">
                            {editMatAttachments.map((att) => (
                              <div
                                key={att.id}
                                className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                              >
                                <span className="text-xs font-semibold text-slate-800 truncate">{att.name}</span>
                                <button
                                  type="button"
                                  onClick={() => setEditMatAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                                  className="text-rose-500 hover:text-rose-700 text-xs shrink-0"
                                  title={t('delete')}
                                >
                                  <i className="fa-solid fa-trash-can"></i>
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1 text-start">
                          {t('requestDetailsLabel')}
                        </label>
                        <textarea
                          rows={2}
                          value={editMatDescription}
                          onChange={(e) => setEditMatDescription(e.target.value)}
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1 text-start">
                      {t('resubmissionNoteLabel')}
                    </label>
                    <input
                      type="text"
                      value={resubmissionNote}
                      onChange={(e) => setResubmissionNote(e.target.value)}
                      placeholder={t('resubmissionNotePlaceholder')}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={resubmitting}
                      className="px-5 py-2.5 bg-indigo-600 text-white rounded-xl font-bold text-xs hover:bg-indigo-700 disabled:opacity-50 inline-flex items-center gap-2"
                    >
                      <i className="fa-solid fa-paper-plane"></i>
                      <span>
                        {resubmitting
                          ? t('loading')
                          : `${t('resubmitToApproverBtn')}${selectedRequest.currentStepTitle ? ` (${selectedRequest.currentStepTitle})` : ''}`}
                      </span>
                    </button>
                  </div>
                </form>
              )}

              {!canUserCorrectReturnedRequest(selectedRequest, user) && selectedRequest.description && (
                <div className="space-y-1">
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">{t('requestDetailsLabel')}</p>
                  <p className="text-sm text-slate-700 whitespace-pre-wrap">{selectedRequest.description}</p>
                </div>
              )}

              {/* MATERIAL ITEMS TABLE */}
              {!canUserCorrectReturnedRequest(selectedRequest, user) && selectedRequest.category === 'material' &&
                (() => {
                  const hasAnySku = selectedRequest.items.some((it) => Boolean(it.sku?.trim()));
                  const hasAnyCosts =
                    selectedRequest.totalEstimatedCost > 0 ||
                    selectedRequest.items.some((it) => Number(it.estimatedUnitCost || 0) > 0);
                  return (
                    <>
                      {/* Mobile Item Cards (< sm) */}
                      <div className="sm:hidden space-y-2">
                        <p className="text-xs font-black text-slate-900 uppercase tracking-wider">
                          {t('materialItemsTitle')}{' '}
                          <span className="text-slate-400 font-bold tabular-nums">
                            ({selectedRequest.items.length})
                          </span>
                        </p>
                        <div className="divide-y divide-slate-200 border border-slate-200 rounded-2xl overflow-hidden bg-white">
                          {selectedRequest.items.map((it, idx) => {
                            const rowTotal = (Number(it.quantity) || 0) * (Number(it.estimatedUnitCost) || 0);
                            return (
                              <div key={it.id} className="p-3.5 space-y-1">
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0 flex-1">
                                    <p className="text-xs font-bold text-slate-900 leading-snug">
                                      <span className="text-slate-400 font-mono me-1.5 tabular-nums">
                                        {idx + 1}.
                                      </span>
                                      {it.name}
                                    </p>
                                    {hasAnySku && it.sku && (
                                      <p className="text-[11px] font-mono text-slate-500 mt-0.5">{it.sku}</p>
                                    )}
                                  </div>
                                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-xs font-mono font-bold text-slate-800 whitespace-nowrap shrink-0 tabular-nums">
                                    {it.quantity} {unitLabel(it.unit)}
                                  </span>
                                </div>
                                {hasAnyCosts && (
                                  <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                                    {t('unitCostShort')}: {(it.estimatedUnitCost || 0).toFixed(2)} · {t('subtotalLabel')}: {rowTotal.toFixed(2)}
                                  </p>
                                )}
                              </div>
                            );
                          })}
                          {hasAnyCosts && (
                            <div className="px-3.5 py-2.5 bg-slate-50 flex items-center justify-between text-xs font-black text-slate-900">
                              <span>{t('estimatedTotalLabel')}</span>
                              <span className="font-mono tabular-nums">
                                {selectedRequest.totalEstimatedCost.toFixed(2)} {selectedRequest.currency || 'SAR'}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Desktop Items Table (>= sm) */}
                      <div className="hidden sm:block border border-slate-200 rounded-2xl overflow-hidden">
                        <div className="overflow-x-auto">
                          <table className="w-full text-start border-collapse">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200">
                                <th className="px-4 py-2.5 text-[11px] font-bold text-slate-500 text-start whitespace-nowrap">
                                  {t('itemLabel')}
                                </th>
                                {hasAnySku && (
                                  <th className="px-4 py-2.5 text-[11px] font-bold text-slate-500 text-start whitespace-nowrap">
                                    {t('skuLabel')}
                                  </th>
                                )}
                                <th className="px-4 py-2.5 text-[11px] font-bold text-slate-500 text-end whitespace-nowrap">
                                  {t('qtyLabel')}
                                </th>
                                {hasAnyCosts && (
                                  <>
                                    <th className="px-4 py-2.5 text-[11px] font-bold text-slate-500 text-end whitespace-nowrap">
                                      {t('unitCostShort')}
                                    </th>
                                    <th className="px-4 py-2.5 text-[11px] font-bold text-slate-500 text-end whitespace-nowrap">
                                      {t('subtotalLabel')}
                                    </th>
                                  </>
                                )}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {selectedRequest.items.map((it) => {
                                const rowTotal = (Number(it.quantity) || 0) * (Number(it.estimatedUnitCost) || 0);
                                return (
                                  <tr key={it.id}>
                                    <td className="px-4 py-2.5 text-xs font-bold text-slate-900">{it.name}</td>
                                    {hasAnySku && (
                                      <td className="px-4 py-2.5 text-xs font-mono text-slate-500">{it.sku || '—'}</td>
                                    )}
                                    <td className="px-4 py-2.5 text-xs font-mono font-bold text-slate-800 text-end tabular-nums whitespace-nowrap">
                                      {it.quantity} {unitLabel(it.unit)}
                                    </td>
                                    {hasAnyCosts && (
                                      <>
                                        <td className="px-4 py-2.5 text-xs font-mono text-slate-600 text-end tabular-nums">
                                          {(it.estimatedUnitCost || 0).toFixed(2)}
                                        </td>
                                        <td className="px-4 py-2.5 text-xs font-mono font-bold text-slate-900 text-end tabular-nums">
                                          {rowTotal.toFixed(2)}
                                        </td>
                                      </>
                                    )}
                                  </tr>
                                );
                              })}
                            </tbody>
                            {hasAnyCosts && (
                              <tfoot>
                                <tr className="bg-slate-50 border-t border-slate-200">
                                  <td
                                    colSpan={hasAnySku ? 4 : 3}
                                    className="px-4 py-2.5 text-xs font-black text-slate-700 text-end"
                                  >
                                    {t('estimatedTotalLabel')}
                                  </td>
                                  <td className="px-4 py-2.5 text-xs font-mono font-black text-slate-900 text-end tabular-nums whitespace-nowrap">
                                    {selectedRequest.totalEstimatedCost.toFixed(2)} {selectedRequest.currency || 'SAR'}
                                  </td>
                                </tr>
                              </tfoot>
                            )}
                          </table>
                        </div>
                      </div>
                    </>
                  );
                })()}

              {/* MATERIAL REQUESTER ATTACHMENTS */}
              {selectedRequest.category === 'material' && (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                      {t('requesterAttachmentsTitle')}
                    </h3>
                    <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                      {(selectedRequest.attachments || []).length}
                    </span>
                  </div>
                  {!selectedRequest.attachments || selectedRequest.attachments.length === 0 ? (
                    <p className="text-xs text-slate-400">{t('noAttachmentsLabel')}</p>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedRequest.attachments.map((att) => (
                        <div
                          key={att.id}
                          className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <i
                              className={`fa-solid ${
                                att.mimeType.startsWith('image/')
                                  ? 'fa-file-image text-indigo-500'
                                  : 'fa-file-pdf text-rose-500'
                              }`}
                            ></i>
                            <span className="text-xs font-bold text-slate-800 truncate">{att.name}</span>
                            <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                              {formatFileSizeKb(att.sizeBytes)}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                openFilePreview(t('requesterAttachmentsTitle'), att.name, att.mimeType, att.dataUrl)
                              }
                              className="text-xs font-bold text-indigo-600 hover:underline"
                            >
                              {t('previewBtn')}
                            </button>
                            <a
                              href={att.dataUrl}
                              download={att.name}
                              className="text-xs font-bold text-slate-700 hover:underline"
                            >
                              {t('downloadBtn')}
                            </a>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* QUOTATIONS & SINGLE SOURCE (MATERIAL REQUESTS ONLY — APPROVERS / PROCUREMENT / ADMIN) */}
              {selectedRequest.category === 'material' &&
                canViewMaterialProcurementDetails(selectedRequest, user) &&
                (() => {
                  const qStatus = getMaterialQuotationStatus(selectedRequest);
                  const quotations = Array.isArray(selectedRequest.quotations) ? selectedRequest.quotations : [];
                  const isMutableStage =
                    selectedRequest.status === 'pending' || selectedRequest.status === 'approved';
                  return (
                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                            {t('quotationsSectionTitle')}
                          </h3>
                          {renderQuotationBadge(selectedRequest)}
                        </div>
                        <span className="text-xs font-bold text-slate-600 tabular-nums">
                          {quotations.length} / {qStatus.required}
                        </span>
                      </div>

                      {/* ADMIN SINGLE SOURCE TOGGLE */}
                      {user.role === 'admin' && isMutableStage && (
                        <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2">
                          {qStatus.isSingleSource ? (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="text-xs text-violet-900">
                                <span className="font-bold">{t('singleSourceApprovedBy')}: </span>
                                <span>{selectedRequest.singleSourceByName || user.name}</span>
                                {selectedRequest.singleSourceReason && (
                                  <span className="block text-slate-500 mt-0.5">
                                    "{selectedRequest.singleSourceReason}"
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                disabled={togglingSingleSource}
                                onClick={() => handleToggleSingleSource(false)}
                                className="h-8 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold disabled:opacity-50"
                              >
                                {t('removeSingleSourceBtn')}
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                              <input
                                type="text"
                                value={singleSourceReason}
                                onChange={(e) => setSingleSourceReason(e.target.value)}
                                placeholder={t('singleSourceReasonPlaceholder')}
                                className="flex-1 h-9 px-3 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold outline-none focus:ring-2 focus:ring-violet-500"
                              />
                              <button
                                type="button"
                                disabled={togglingSingleSource}
                                onClick={() => handleToggleSingleSource(true)}
                                className="h-9 px-3.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold whitespace-nowrap disabled:opacity-50"
                              >
                                <i className="fa-solid fa-star me-1.5"></i>
                                {t('markSingleSourceBtn')}
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* SINGLE SOURCE READ-ONLY INFO FOR NON-ADMINS */}
                      {user.role !== 'admin' && qStatus.isSingleSource && (
                        <div className="p-3 rounded-xl bg-violet-50 border border-violet-200 text-xs text-violet-900">
                          <span className="font-bold">{t('singleSourceApprovedBy')}: </span>
                          <span>{selectedRequest.singleSourceByName || 'Admin'}</span>
                          {selectedRequest.singleSourceReason && (
                            <span className="block text-violet-700 mt-0.5">"{selectedRequest.singleSourceReason}"</span>
                          )}
                        </div>
                      )}

                      {/* UPLOADED QUOTATIONS LIST */}
                      {quotations.length === 0 ? (
                        <p className="text-xs text-slate-500">{t('noQuotationsYet')}</p>
                      ) : (
                        <div className="space-y-2">
                          {quotations.map((quo, idx) => (
                            <div
                              key={quo.id}
                              className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5"
                            >
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-[11px] font-black text-indigo-600 tabular-nums">#{idx + 1}</span>
                                  <span className="text-xs font-bold text-slate-900 truncate">
                                    {quo.vendorName || quo.fileName}
                                  </span>
                                  {quo.vendorName && (
                                    <span className="text-[11px] text-slate-500 truncate">({quo.fileName})</span>
                                  )}
                                  <span className="text-[11px] text-slate-400 tabular-nums">
                                    {formatFileSizeKb(quo.sizeBytes)}
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-500">
                                  {quo.uploadedByName} · {new Date(quo.uploadedAt).toLocaleString()}
                                  {quo.notes ? ` · "${quo.notes}"` : ''}
                                </p>
                              </div>
                              <div className="flex items-center gap-3 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    openFilePreview(
                                      `${t('quotationsProgressLabel')} #${idx + 1}`,
                                      quo.fileName,
                                      quo.mimeType,
                                      quo.dataUrl
                                    )
                                  }
                                  className="text-xs font-bold text-indigo-600 hover:underline"
                                >
                                  {t('previewBtn')}
                                </button>
                                <a
                                  href={quo.dataUrl}
                                  download={quo.fileName}
                                  className="text-xs font-bold text-slate-700 hover:underline"
                                >
                                  {t('downloadBtn')}
                                </a>
                                {isPurchaseRep && isMutableStage && (
                                  <button
                                    type="button"
                                    disabled={uploadingQuotation}
                                    onClick={() => handleDeleteQuotation(quo.id)}
                                    className="text-rose-500 hover:text-rose-700 text-xs disabled:opacity-40"
                                    title={t('delete')}
                                  >
                                    <i className="fa-solid fa-trash-can"></i>
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* PURCHASE REPRESENTATIVE UPLOAD CONTROLS (ANY STAGE WHILE PENDING/APPROVED) */}
                      {isMutableStage && isPurchaseRep && quotations.length < MAX_MATERIAL_QUOTATIONS && (
                        <div className="p-3 rounded-xl bg-white border border-indigo-200 space-y-2.5">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={quotationVendorName}
                              onChange={(e) => setQuotationVendorName(e.target.value)}
                              placeholder={t('vendorNamePlaceholder')}
                              className="h-9 px-3 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                            <input
                              type="text"
                              value={quotationNotes}
                              onChange={(e) => setQuotationNotes(e.target.value)}
                              placeholder={t('quotationNotesPlaceholder')}
                              className="h-9 px-3 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                          </div>
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-[11px] text-slate-500">{t('attachFilesHint')}</span>
                            <label
                              className={`h-9 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                                uploadingQuotation ? 'opacity-50 pointer-events-none' : ''
                              }`}
                            >
                              <i className="fa-solid fa-file-arrow-up"></i>
                              <span>{uploadingQuotation ? t('loading') : t('uploadQuotationBtn')}</span>
                              <input
                                type="file"
                                accept="image/*,.pdf,application/pdf"
                                onChange={handleUploadQuotationFile}
                                disabled={uploadingQuotation}
                                className="hidden"
                              />
                            </label>
                          </div>
                        </div>
                      )}

                      {isMutableStage && !isPurchaseRep && !qStatus.isComplete && (
                        <p className="text-[11px] text-slate-500">{t('onlyPurchaseRepCanUploadQuotations')}</p>
                      )}
                    </div>
                  );
                })()}

              {/* PURCHASE INVOICE SECTION (ONLY AFTER FULL APPROVAL FOR MATERIAL REQUESTS — APPROVERS / PROCUREMENT / ADMIN) */}
              {selectedRequest.category === 'material' &&
                canViewMaterialProcurementDetails(selectedRequest, user) && (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                      {t('invoiceSectionTitle')}
                    </h3>
                    {selectedRequest.status === 'approved' && (
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold animate-badgeIn ${
                          selectedRequest.invoice
                            ? 'bg-teal-50 text-teal-700 border border-teal-200'
                            : 'bg-amber-50 text-amber-700 border border-amber-200'
                        }`}
                      >
                        {selectedRequest.invoice ? t('invoiceUploadedBadge') : t('awaitingInvoiceBadge')}
                      </span>
                    )}
                  </div>

                  {selectedRequest.status !== 'approved' ? (
                    <p className="text-xs text-slate-500">{t('invoiceApprovedOnlyHint')}</p>
                  ) : (
                    <>
                      {selectedRequest.invoice ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-900 truncate">{selectedRequest.invoice.name}</p>
                            <p className="text-[11px] text-slate-500">
                              {selectedRequest.invoice.uploadedByName} ·{' '}
                              {new Date(selectedRequest.invoice.uploadedAt).toLocaleString()} ·{' '}
                              {formatFileSizeKb(selectedRequest.invoice.sizeBytes)}
                            </p>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                openFilePreview(
                                  t('invoiceSectionTitle'),
                                  selectedRequest.invoice!.name,
                                  selectedRequest.invoice!.mimeType,
                                  selectedRequest.invoice!.dataUrl
                                )
                              }
                              className="text-xs font-bold text-indigo-600 hover:underline"
                            >
                              {t('previewBtn')}
                            </button>
                            <a
                              href={selectedRequest.invoice.dataUrl}
                              download={selectedRequest.invoice.name}
                              className="text-xs font-bold text-slate-700 hover:underline"
                            >
                              {t('downloadBtn')}
                            </a>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500">{t('noInvoiceUploadedYet')}</p>
                      )}

                      {(user.role === 'admin' || isPurchaseRep) && (
                        <div className="flex justify-end pt-1">
                          <label
                            className={`h-9 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                              uploadingInvoice ? 'opacity-50 pointer-events-none' : ''
                            }`}
                          >
                            <i className="fa-solid fa-file-invoice-dollar"></i>
                            <span>
                              {uploadingInvoice
                                ? t('loading')
                                : selectedRequest.invoice
                                  ? t('replaceInvoiceBtn')
                                  : t('uploadInvoiceBtn')}
                            </span>
                            <input
                              type="file"
                              accept="image/*,.pdf,application/pdf"
                              onChange={handleUploadInvoiceFile}
                              disabled={uploadingInvoice}
                              className="hidden"
                            />
                          </label>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* APPROVAL WORKFLOW TIMELINE */}
              <div className="space-y-3">
                <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">
                  {t('approvalTimelineTitle')}
                </h3>
                <div className="space-y-2.5">
                  {selectedRequest.steps.map((step, idx) => {
                    const statusStyle =
                      step.status === 'approved'
                        ? 'border-emerald-200 bg-emerald-50/50'
                        : step.status === 'returned'
                          ? 'border-amber-300 bg-amber-50/70'
                          : step.status === 'rejected'
                            ? 'border-rose-200 bg-rose-50/60'
                            : step.status === 'pending'
                              ? 'border-indigo-300 bg-indigo-50/60'
                              : 'border-slate-200 bg-white';
                    return (
                      <div
                        key={step.id || idx}
                        className={`p-3.5 rounded-xl border ${statusStyle} flex flex-col sm:flex-row sm:items-center justify-between gap-2`}
                      >
                        <div className="space-y-0.5 text-start">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-black text-slate-900 tabular-nums">
                              {idx + 1}. {step.title}
                            </span>
                            <span className="text-[11px] font-semibold text-slate-500">
                              ({roleLabel(step.requiredRole)}
                              {step.specificUserName ? ` · ${step.specificUserName}` : ''})
                            </span>
                          </div>
                          {step.actorName && (
                            <p className="text-xs text-slate-600">
                              {step.actorName}
                              {step.actedAt ? ` · ${new Date(step.actedAt).toLocaleString()}` : ''}
                            </p>
                          )}
                          {step.note && <p className="text-xs text-slate-700 italic">"{step.note}"</p>}
                        </div>

                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 self-start sm:self-center animate-badgeIn ${
                            step.status === 'approved'
                              ? 'bg-emerald-100 text-emerald-700'
                              : step.status === 'returned'
                                ? 'bg-amber-100 text-amber-800 animate-statusPulse'
                                : step.status === 'rejected'
                                  ? 'bg-rose-100 text-rose-700'
                                  : step.status === 'pending'
                                    ? 'bg-indigo-600 text-white animate-statusPulse'
                                    : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {step.status === 'pending' && (
                            <span className="status-dot-live w-1.5 h-1.5 text-white" aria-hidden="true"></span>
                          )}
                          {step.status === 'returned' && (
                            <span className="status-dot-live w-1.5 h-1.5 text-amber-600" aria-hidden="true"></span>
                          )}
                          {stepStatusLabel(step.status)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* APPROVER ACTION PANEL */}
              {canUserActOnRequest(selectedRequest, user) && (
                <div className="p-4 rounded-2xl bg-indigo-50/60 border border-indigo-200 space-y-3">
                  <label className="block text-xs font-black text-indigo-950">
                    {t('approverDecisionLabel')} — {selectedRequest.currentStepTitle}
                  </label>
                  <textarea
                    rows={2}
                    value={decisionNote}
                    onChange={(e) => setDecisionNote(e.target.value)}
                    placeholder={t('decisionNotePlaceholder')}
                    className="w-full px-3.5 py-2 bg-white border border-indigo-200 rounded-xl text-xs font-medium outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <div className="flex items-center gap-3 flex-wrap">
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => handleDecision('approve')}
                      className="px-5 py-2.5 bg-emerald-600 text-white rounded-xl font-bold text-xs hover:bg-emerald-700 transition-all disabled:opacity-50"
                    >
                      <i className="fa-solid fa-check me-1.5"></i>
                      {t('approveStepBtn')}
                    </button>
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => handleDecision('return')}
                      className="px-5 py-2.5 bg-amber-500 text-white rounded-xl font-bold text-xs hover:bg-amber-600 transition-all disabled:opacity-50"
                    >
                      <i className="fa-solid fa-rotate-left me-1.5"></i>
                      {t('returnForCorrectionBtn')}
                    </button>
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => handleDecision('reject')}
                      className="px-5 py-2.5 bg-rose-600 text-white rounded-xl font-bold text-xs hover:bg-rose-700 transition-all disabled:opacity-50"
                    >
                      <i className="fa-solid fa-xmark me-1.5"></i>
                      {t('rejectRequestBtn')}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-3 flex-wrap shrink-0">
              <div className="flex items-center gap-2.5">
                {selectedRequest.status === 'approved' && (
                  <button
                    type="button"
                    onClick={() => handlePrintApprovedRequest(selectedRequest)}
                    className="px-4 py-2.5 bg-indigo-600 text-white rounded-xl font-bold text-xs hover:bg-indigo-700 inline-flex items-center gap-1.5"
                  >
                    <i className="fa-solid fa-print"></i>
                    <span>{t('printFormBtn')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeDetailModal}
                  className="px-5 py-2.5 bg-slate-900 text-white rounded-xl font-bold text-xs hover:bg-slate-800"
                >
                  {t('closeBtn')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* IN-APP FILE PREVIEW MODAL (NO window.open) */}
      {previewFile && (
        <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-sm z-[300] flex items-center justify-center p-4 no-print">
          <div
            className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col"
            dir={isRtl ? 'rtl' : 'ltr'}
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0 text-start">
                <p className="text-[11px] font-bold text-slate-400 uppercase">{previewFile.title}</p>
                <h3 className="text-sm font-black text-slate-900 truncate">{previewFile.fileName}</h3>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <a
                  href={previewFile.dataUrl}
                  download={previewFile.fileName}
                  className="h-9 px-4 bg-indigo-600 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 hover:bg-indigo-700"
                >
                  <i className="fa-solid fa-download"></i>
                  <span>{t('downloadBtn')}</span>
                </a>
                <button
                  type="button"
                  onClick={closeFilePreview}
                  className="text-slate-400 hover:text-slate-700 p-1"
                >
                  <i className="fa-solid fa-xmark text-xl"></i>
                </button>
              </div>
            </div>
            <div className="p-4 bg-slate-100 flex-1 overflow-auto flex items-center justify-center min-h-[60vh]">
              {previewFile.mimeType.toLowerCase().startsWith('image/') ? (
                <img
                  src={previewFile.dataUrl}
                  alt={previewFile.fileName}
                  className="max-w-full max-h-[72vh] object-contain rounded-xl shadow"
                />
              ) : (
                <iframe
                  src={previewFile.blobUrl || previewFile.dataUrl}
                  title={previewFile.fileName}
                  className="w-full h-[70vh] rounded-xl bg-white border border-slate-200"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* OFFICIAL APPROVED REQUEST PRINT FORM (ONLY VISIBLE IN @media print) */}
      {printTarget && (() => {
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
              <p className="text-xs font-bold uppercase tracking-wider text-slate-600">
                {user.company || printTarget.companyId}
              </p>
              <h1 className="text-2xl font-black text-slate-900 mt-1">
                {printTarget.category === 'material'
                  ? t('officialMaterialFormTitle')
                  : t('officialEmployeeFormTitle')}
              </h1>
              <p className="text-sm font-bold text-slate-800 mt-1">{printTarget.title}</p>
              {printTarget.workflowName && (
                <p className="text-xs text-slate-600 mt-0.5">
                  {t('workflowNameLabel')}: <span className="font-bold">{printTarget.workflowName}</span>
                </p>
              )}
            </div>
            <div className="text-end">
              <p className="text-lg font-mono font-black text-slate-900" dir="ltr">
                #{printTarget.requestCode}
              </p>
              <p className="text-xs font-bold uppercase text-emerald-700 mt-1">{t('statusApproved')}</p>
              {approvedOnDate && (
                <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                  {t('approvedOnLabel')}: {formatLocalDateYmd(approvedOnDate)}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4 border border-slate-400 p-4 mb-5 text-xs">
            <div>
              <p className="font-bold text-slate-500 uppercase">{t('requesterLabel')}</p>
              <p className="font-bold text-slate-900 mt-0.5">{printTarget.requesterName}</p>
            </div>
            <div>
              <p className="font-bold text-slate-500 uppercase">{t('empId')}</p>
              <p className="font-bold text-slate-900 mt-0.5 font-mono">{printTarget.requesterEmployeeId || '—'}</p>
            </div>
            <div>
              <p className="font-bold text-slate-500 uppercase">{t('department')}</p>
              <p className="font-bold text-slate-900 mt-0.5">{printTarget.requesterDepartment || '—'}</p>
            </div>
            <div>
              <p className="font-bold text-slate-500 uppercase">{t('projectSite')}</p>
              <p className="font-bold text-slate-900 mt-0.5">{printTarget.projectName || '—'}</p>
            </div>
            <div>
              <p className="font-bold text-slate-500 uppercase">{t('requestDateLabel')}</p>
              <p className="font-bold text-slate-900 mt-0.5 tabular-nums" dir="ltr">
                {getRequestDisplayDate(printTarget)}
              </p>
            </div>
            {printTarget.category === 'material' ? (
              <div>
                <p className="font-bold text-slate-500 uppercase">{t('deliveryDateLabel')}</p>
                <p className="font-bold text-slate-900 mt-0.5 tabular-nums" dir="ltr">
                  {printTarget.neededByDate || '—'}
                </p>
              </div>
            ) : (
              <div>
                <p className="font-bold text-slate-500 uppercase">{t('requestTypeLabel')}</p>
                <p className="font-bold text-slate-900 mt-0.5">
                  {getRequestTypeLabel(printTarget)}
                  {printTarget.leaveCategory ? ` (${printTarget.leaveCategory})` : ''}
                </p>
              </div>
            )}
            {printTarget.category === 'employee' && (printTarget.startDate || printTarget.endDate) && (
              <div>
                <p className="font-bold text-slate-500 uppercase">{t('period')}</p>
                <p className="font-bold text-slate-900 mt-0.5 tabular-nums" dir="ltr">
                  {printTarget.startDate || '—'} → {printTarget.endDate || '—'}
                </p>
              </div>
            )}
            {printTarget.category === 'employee' && typeof printTarget.amount === 'number' && printTarget.amount > 0 && (
              <div>
                <p className="font-bold text-slate-500 uppercase">{t('amountOptionalLabel')}</p>
                <p className="font-bold text-slate-900 mt-0.5 font-mono tabular-nums" dir="ltr">
                  {printTarget.amount.toFixed(2)} {printTarget.currency || 'SAR'}
                </p>
              </div>
            )}
          </div>

          {printTarget.description && (
            <div className="mb-5">
              <p className="text-xs font-bold text-slate-600 uppercase mb-1">{t('requestDetailsLabel')}</p>
              <div className="p-3 border border-slate-400 text-xs whitespace-pre-wrap">{printTarget.description}</div>
            </div>
          )}

          {printTarget.category === 'material' && (
            <>
              <div className="mb-5">
                <p className="text-xs font-black uppercase mb-2">{t('materialItemsTitle')}</p>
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
                        <td className="font-bold">{it.name}</td>
                        <td className="text-center font-mono font-bold">{it.quantity}</td>
                        <td>{unitLabel(it.unit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {canViewMaterialProcurementDetails(printTarget, user) && (
                <div className="grid grid-cols-2 gap-4 border border-slate-400 p-3 mb-5 text-xs">
                  <div>
                    <span className="font-bold text-slate-600">{t('quotationsSectionTitle')}: </span>
                    <span className="font-bold">
                      {printTarget.isSingleSource
                        ? `${t('singleSourceBadge')}${
                            printTarget.singleSourceReason ? ` (${printTarget.singleSourceReason})` : ''
                          }`
                        : `${(printTarget.quotations || []).length}/3`}
                    </span>
                  </div>
                  <div>
                    <span className="font-bold text-slate-600">{t('invoiceSectionTitle')}: </span>
                    <span className="font-bold">
                      {printTarget.invoice ? `${t('invoiceUploadedBadge')} (${printTarget.invoice.name})` : t('awaitingInvoiceBadge')}
                    </span>
                  </div>
                </div>
              )}
            </>
          )}

          <div className="mb-6">
            <p className="text-xs font-black uppercase mb-2">{t('approverSignaturesTitle')}</p>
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
                    <td className="font-bold">{step.title}</td>
                    <td>{roleLabel(step.requiredRole)}</td>
                    <td className="font-bold">{step.actorName || '—'}</td>
                    <td>{stepStatusLabel(step.status)}</td>
                    <td className="font-mono">{step.actedAt ? new Date(step.actedAt).toLocaleString() : '—'}</td>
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
