import * as XLSX from 'xlsx';
import { ActivationStatus, Project, ShiftSchedule, User } from '../types';

export const MAX_IMPORT_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_IMPORT_ROWS = 500;
export const PROJECT_SEPARATOR = ';';
export const CLEAR_FIELD_TOKEN = '[CLEAR]';
const CLEAR_TOKENS_NORMALIZED = new Set(['[clear]', '[مسح]']);

export const EMPLOYEE_IMPORT_HEADERS = [
  'employeeId',
  'name',
  'email',
  'mobileNumber',
  'department',
  'jobTitle',
  'joiningDate',
  'assignedProjects',
  'shift',
  'reportingManager',
  'employmentStatus',
] as const;

export const EMPLOYEE_IMPORT_HEADERS_AR: Record<EmployeeImportColumn, string> = {
  employeeId: 'الرقم الوظيفي',
  name: 'الاسم الكامل',
  email: 'البريد الإلكتروني',
  mobileNumber: 'رقم الجوال',
  department: 'القسم',
  jobTitle: 'المسمى الوظيفي',
  joiningDate: 'تاريخ الالتحاق',
  assignedProjects: 'المشاريع المعينة',
  shift: 'الوردية',
  reportingManager: 'المدير المباشر',
  employmentStatus: 'حالة التوظيف',
};

export type EmployeeImportColumn = (typeof EMPLOYEE_IMPORT_HEADERS)[number];
export type ImportMode = 'add_only' | 'update_existing';
export type ClearableEmployeeField =
  | 'mobileNumber'
  | 'jobTitle'
  | 'joiningDate'
  | 'assignedProjects'
  | 'shift'
  | 'reportingManager';

export interface ProposedFieldChange {
  field: EmployeeImportColumn;
  labelKey: string;
  oldValue: string;
  newValue: string;
  isClear?: boolean;
}

export interface RowValidationIssue {
  key: string;
  detail?: string;
}

export interface ParsedEmployeeRow {
  rowNumber: number;
  action: 'create' | 'update' | 'unchanged' | 'invalid';
  existingUserId?: string;
  raw: Record<string, string>;
  userData: Partial<User>;
  updatePayload?: {
    updates: Partial<User>;
    clearFields: ClearableEmployeeField[];
  };
  assignedProjectIds?: string[];
  assignedProjectNames?: string[];
  assignedShiftId?: string | null;
  assignedShiftName?: string;
  proposedChanges: ProposedFieldChange[];
  errors: RowValidationIssue[];
  errorKeys: string[];
  valid: boolean;
}

export interface EmployeeImportParseResult {
  rows: ParsedEmployeeRow[];
  totalRows: number;
  newCount: number;
  updateCount: number;
  unchangedCount: number;
  validCount: number;
  invalidCount: number;
  limitExceeded?: boolean;
  detectedSheetName?: string;
}

export interface EmployeeImportContext {
  mode?: ImportMode;
  existingUsers?: User[];
  projects?: Project[];
  shifts?: ShiftSchedule[];
  departments?: string[];
}

export interface TemplateWorkbookContext {
  projects?: Project[];
  shifts?: ShiftSchedule[];
  users?: User[];
  departments?: string[];
  language?: 'en' | 'ar';
}

const CANONICAL_DEPARTMENTS = [
  'Operations',
  'Engineering',
  'Management',
  'Security',
  'HR',
  'Finance',
  'Procurement',
];

const DEPARTMENT_ALIASES: Record<string, string> = {
  operations: 'Operations',
  العمليات: 'Operations',
  العملياتالتشغيلية: 'Operations',
  engineering: 'Engineering',
  الهندسة: 'Engineering',
  الهندسةوالمشاريع: 'Engineering',
  management: 'Management',
  الإدارة: 'Management',
  الادارة: 'Management',
  الإدارةالعامة: 'Management',
  security: 'Security',
  الأمن: 'Security',
  الامن: 'Security',
  الحراساتالأمنية: 'Security',
  hr: 'HR',
  humanresources: 'HR',
  المواردالبشرية: 'HR',
  finance: 'Finance',
  المالية: 'Finance',
  الإدارةالمالية: 'Finance',
  procurement: 'Procurement',
  المشتريات: 'Procurement',
};

const HEADER_ALIASES: Record<string, EmployeeImportColumn> = {
  // employeeId
  employeeid: 'employeeId',
  staffid: 'employeeId',
  empid: 'employeeId',
  الرقمالوظيفي: 'employeeId',
  رقمالموظف: 'employeeId',
  // name
  name: 'name',
  fullname: 'name',
  fulllegalname: 'name',
  employeename: 'name',
  الاسم: 'name',
  الاسمالقانونيالكامل: 'name',
  الاسمالكامل: 'name',
  اسمالموظف: 'name',
  // email
  email: 'email',
  corporateemail: 'email',
  workemail: 'email',
  emailaddress: 'email',
  البريدالإلكتروني: 'email',
  البريدالالكتروني: 'email',
  الإيميل: 'email',
  الايميل: 'email',
  // mobileNumber
  mobilenumber: 'mobileNumber',
  mobile: 'mobileNumber',
  phone: 'mobileNumber',
  phonenumber: 'mobileNumber',
  رقمالجوال: 'mobileNumber',
  الجوال: 'mobileNumber',
  رقمالهاتف: 'mobileNumber',
  الهاتف: 'mobileNumber',
  // department
  department: 'department',
  dept: 'department',
  القسم: 'department',
  الإدارة: 'department',
  // jobTitle
  jobtitle: 'jobTitle',
  title: 'jobTitle',
  position: 'jobTitle',
  designation: 'jobTitle',
  المسمىالوظيفي: 'jobTitle',
  الوظيفة: 'jobTitle',
  // joiningDate
  joiningdate: 'joiningDate',
  joindate: 'joiningDate',
  hiredate: 'joiningDate',
  startdate: 'joiningDate',
  تاريخالالتحاق: 'joiningDate',
  تاريخالتعيين: 'joiningDate',
  تاريخالمباشرة: 'joiningDate',
  // assignedProjects
  assignedprojects: 'assignedProjects',
  assignedprojectsworksites: 'assignedProjects',
  projects: 'assignedProjects',
  worksites: 'assignedProjects',
  project: 'assignedProjects',
  worksite: 'assignedProjects',
  المشاريعالمعينة: 'assignedProjects',
  المشاريع: 'assignedProjects',
  مواقعالعمل: 'assignedProjects',
  المشروع: 'assignedProjects',
  // shift
  shift: 'shift',
  shiftschedule: 'shift',
  schedule: 'shift',
  الوردية: 'shift',
  مناوبةالعمل: 'shift',
  الجدول: 'shift',
  // reportingManager
  reportingmanager: 'reportingManager',
  employeemanager: 'reportingManager',
  manager: 'reportingManager',
  directmanager: 'reportingManager',
  المديرالمباشر: 'reportingManager',
  مديرالموظف: 'reportingManager',
  المدير: 'reportingManager',
  // employmentStatus
  employmentstatus: 'employmentStatus',
  status: 'employmentStatus',
  accountstatus: 'employmentStatus',
  حالةالتوظيف: 'employmentStatus',
  الحالةالوظيفية: 'employmentStatus',
  الحالة: 'employmentStatus',
};

const HELP_SHEET_NAMES = new Set(['instructions', 'referencedata', 'التعليمات', 'البياناتالمرجعية']);

const normalizeKey = (raw: string): string =>
  String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-()/:.]+/g, '');

const normalizeTextValue = (raw: string): string =>
  String(raw || '').trim().replace(/\s+/g, ' ').toLowerCase();

const isClearToken = (raw: string): boolean => CLEAR_TOKENS_NORMALIZED.has(raw.trim().toLowerCase());

export const validateImportFile = (file: { name: string; size: number }): { valid: boolean; errorKey?: string } => {
  const lowerName = (file?.name || '').trim().toLowerCase();
  if (!lowerName.endsWith('.xlsx')) {
    return { valid: false, errorKey: 'invalidFileTypeError' };
  }
  if (file.size <= 0) {
    return { valid: false, errorKey: 'emptySpreadsheetError' };
  }
  if (file.size > MAX_IMPORT_FILE_SIZE_BYTES) {
    return { valid: false, errorKey: 'fileTooLargeError' };
  }
  return { valid: true };
};

interface ExtractedCell {
  rawValue: unknown;
  text: string;
  hasFormula: boolean;
}

const isDangerousFormulaText = (text: string, allowPhonePlus: boolean): boolean => {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('=')) return true;
  if (trimmed.startsWith('@')) return true;
  if (trimmed.startsWith('+')) {
    if (allowPhonePlus && /^\+\d[\d\s\-()]{3,25}$/.test(trimmed)) {
      return false;
    }
    return true;
  }
  if (trimmed.startsWith('-') && /^-[A-Za-z_=(]/.test(trimmed)) {
    return true;
  }
  return false;
};

const readCell = (sheet: XLSX.WorkSheet, row: number, col: number, preserveLeadingZeros: boolean): ExtractedCell => {
  const addr = XLSX.utils.encode_cell({ r: row, c: col });
  const cell = sheet[addr] as XLSX.CellObject | undefined;
  if (!cell) {
    return { rawValue: '', text: '', hasFormula: false };
  }

  const hasSheetFormula = typeof cell.f === 'string' && cell.f.trim().length > 0;
  let text = '';

  if (cell.t === 'd' && cell.v instanceof Date && !Number.isNaN(cell.v.getTime())) {
    text = cell.v.toISOString().slice(0, 10);
  } else if (cell.t === 's') {
    text = String(cell.v ?? '').trim();
  } else if (cell.t === 'n') {
    if (preserveLeadingZeros) {
      if (typeof cell.w === 'string' && cell.w.trim().length > 0) {
        text = cell.w.trim();
      } else if (typeof cell.z === 'string' && /^0+$/.test(cell.z.trim()) && Number.isInteger(cell.v)) {
        text = String(cell.v).padStart(cell.z.trim().length, '0');
      } else {
        text = String(cell.v ?? '').trim();
      }
    } else {
      text = String(cell.v ?? '').trim();
    }
  } else if (cell.t === 'b') {
    text = cell.v ? 'true' : 'false';
  } else if (cell.w !== undefined) {
    text = String(cell.w).trim();
  } else if (cell.v !== undefined && cell.v !== null) {
    text = String(cell.v).trim();
  }

  return {
    rawValue: cell.v ?? '',
    text,
    hasFormula: hasSheetFormula,
  };
};

const cellToString = (val: unknown): string => {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  return String(val).trim();
};

const parseExcelSerialToIso = (serial: number): string | null => {
  if (!Number.isFinite(serial) || serial <= 0 || serial > 2958465) return null;
  const ssf = (XLSX as any)?.SSF || (XLSX as any)?.default?.SSF;
  if (ssf?.parse_date_code) {
    const parsed = ssf.parse_date_code(serial);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      const y = String(parsed.y).padStart(4, '0');
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    return null;
  }
  const adjustedDays = serial >= 60 ? Math.floor(serial) : Math.floor(serial) + 1;
  const utcMs = Date.UTC(1899, 11, 30) + adjustedDays * 86400000;
  const dt = new Date(utcMs);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString().slice(0, 10);
};

export const normalizeSpreadsheetDate = (val: unknown): { value?: string; valid: boolean } => {
  if (val === null || val === undefined || cellToString(val) === '') {
    return { value: undefined, valid: true };
  }

  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return { value: val.toISOString().slice(0, 10), valid: true };
  }

  if (typeof val === 'number' && Number.isFinite(val)) {
    const iso = parseExcelSerialToIso(val);
    return iso ? { value: iso, valid: true } : { valid: false };
  }

  const s = cellToString(val);
  if (/^\d{4,6}$/.test(s)) {
    const iso = parseExcelSerialToIso(Number(s));
    if (iso) {
      return { value: iso, valid: true };
    }
  }

  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    const [, y, mRaw, dRaw] = isoMatch;
    const m = mRaw.padStart(2, '0');
    const d = dRaw.padStart(2, '0');
    const testDate = new Date(`${y}-${m}-${d}T00:00:00Z`);
    if (
      !Number.isNaN(testDate.getTime()) &&
      testDate.getUTCFullYear() === Number(y) &&
      testDate.getUTCMonth() + 1 === Number(m) &&
      testDate.getUTCDate() === Number(d)
    ) {
      return { value: `${y}-${m}-${d}`, valid: true };
    }
  }

  return { valid: false };
};

const parseEmploymentStatusCell = (
  raw: string
): { disabled: boolean; activationStatus: ActivationStatus; valid: boolean } => {
  const s = raw.trim().toLowerCase();
  if (!s) {
    return { disabled: false, activationStatus: 'active', valid: true };
  }
  if (['active', 'enabled', 'true', 'yes', 'نشط', 'مفعل', 'على رأس العمل'].includes(s)) {
    return { disabled: false, activationStatus: 'active', valid: true };
  }
  if (['suspended', 'inactive', 'disabled', 'false', 'terminated', 'موقوف', 'معطل', 'غير نشط'].includes(s)) {
    return { disabled: true, activationStatus: 'suspended', valid: true };
  }
  return { disabled: false, activationStatus: 'active', valid: false };
};

const formatUserStatusDisplay = (u: Pick<User, 'disabled' | 'activationStatus'>): string => {
  if (u.disabled || u.activationStatus === 'suspended') return 'suspended';
  return 'active';
};

const normalizeMobileNumber = (raw: string): { value: string; valid: boolean } => {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return { value: '', valid: true };
  const stripped = cleaned.replace(/[\s\-()]/g, '');
  if (!/^\+?\d{7,15}$/.test(stripped)) {
    return { value: cleaned, valid: false };
  }
  return { value: stripped, valid: true };
};

const resolveDepartment = (
  raw: string,
  allowedDepartments: Map<string, string>
): { value?: string; valid: boolean } => {
  const trimmed = raw.trim();
  if (!trimmed) return { value: undefined, valid: true };
  const aliased = DEPARTMENT_ALIASES[normalizeKey(trimmed)];
  if (aliased) {
    return { value: aliased, valid: true };
  }
  const existingMatch = allowedDepartments.get(normalizeKey(trimmed));
  if (existingMatch) {
    return { value: existingMatch, valid: true };
  }
  return { valid: false };
};

const resolveProjectsCell = (
  raw: string,
  projects: Project[]
): { ids: string[]; names: string[]; unknownTokens: string[]; ambiguousTokens: string[] } => {
  const tokens = raw
    .split(/[;|؛]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const ids = new Set<string>();
  const names: string[] = [];
  const unknownTokens: string[] = [];
  const ambiguousTokens: string[] = [];

  for (const token of tokens) {
    const exactIdMatch = projects.find((p) => p.id.trim().toLowerCase() === token.toLowerCase());
    if (exactIdMatch) {
      if (!ids.has(exactIdMatch.id)) {
        ids.add(exactIdMatch.id);
        names.push(exactIdMatch.name);
      }
      continue;
    }

    const nameMatches = projects.filter(
      (p) => normalizeTextValue(p.name) === normalizeTextValue(token)
    );
    if (nameMatches.length === 1) {
      const m = nameMatches[0];
      if (!ids.has(m.id)) {
        ids.add(m.id);
        names.push(m.name);
      }
    } else if (nameMatches.length > 1) {
      ambiguousTokens.push(token);
    } else {
      unknownTokens.push(token);
    }
  }

  return {
    ids: Array.from(ids),
    names,
    unknownTokens,
    ambiguousTokens,
  };
};

const resolveShiftCell = (
  raw: string,
  shifts: ShiftSchedule[]
): { shift?: ShiftSchedule; status: 'empty' | 'matched' | 'unknown' | 'ambiguous' } => {
  const token = raw.trim();
  if (!token) return { status: 'empty' };

  const idMatch = shifts.find((s) => s.id.trim().toLowerCase() === token.toLowerCase());
  if (idMatch) {
    return { shift: idMatch, status: 'matched' };
  }

  const nameMatches = shifts.filter(
    (s) => normalizeTextValue(s.name) === normalizeTextValue(token)
  );
  if (nameMatches.length === 1) {
    return { shift: nameMatches[0], status: 'matched' };
  }
  if (nameMatches.length > 1) {
    return { status: 'ambiguous' };
  }
  return { status: 'unknown' };
};

const resolveManagerCell = (
  raw: string,
  existingUsers: User[]
): { manager?: User; status: 'empty' | 'matched' | 'unknown' | 'ambiguous' } => {
  const token = raw.trim();
  if (!token) return { status: 'empty' };

  const activeEligible = existingUsers;
  const uidMatch = activeEligible.find((u) => u.id === token);
  if (uidMatch) return { manager: uidMatch, status: 'matched' };

  const empIdMatches = activeEligible.filter(
    (u) => (u.employeeId || '').trim().toLowerCase() === token.toLowerCase()
  );
  if (empIdMatches.length === 1) return { manager: empIdMatches[0], status: 'matched' };
  if (empIdMatches.length > 1) return { status: 'ambiguous' };

  const emailMatches = activeEligible.filter(
    (u) => (u.email || '').trim().toLowerCase() === token.toLowerCase()
  );
  if (emailMatches.length === 1) return { manager: emailMatches[0], status: 'matched' };
  if (emailMatches.length > 1) return { status: 'ambiguous' };

  const nameMatches = activeEligible.filter(
    (u) => normalizeTextValue(u.name || '') === normalizeTextValue(token)
  );
  if (nameMatches.length === 1) return { manager: nameMatches[0], status: 'matched' };
  if (nameMatches.length > 1) return { status: 'ambiguous' };

  return { status: 'unknown' };
};

const pickTargetSheetName = (sheetNames: string[]): string | null => {
  if (!sheetNames || sheetNames.length === 0) return null;
  const explicit = sheetNames.find((name) => {
    const norm = normalizeKey(name);
    return norm === 'employees' || norm === 'الموظفون' || norm === 'الموظفين';
  });
  if (explicit) return explicit;
  const nonHelp = sheetNames.find((name) => !HELP_SHEET_NAMES.has(normalizeKey(name)));
  return nonHelp || sheetNames[0];
};

export const parseEmployeeSpreadsheet = (
  data: ArrayBuffer | Uint8Array,
  contextOrEmails: EmployeeImportContext | Set<string> = {}
): EmployeeImportParseResult => {
  const ctx: EmployeeImportContext =
    contextOrEmails instanceof Set
      ? {
          mode: 'add_only',
          existingUsers: Array.from(contextOrEmails).map((email, i) => ({
            id: `legacy-email-${i}`,
            email: email.trim().toLowerCase(),
            name: '',
            employeeId: '',
            department: 'Operations',
            role: 'employee',
          })),
        }
      : contextOrEmails;

  const mode: ImportMode = ctx.mode || 'add_only';
  const existingUsers = ctx.existingUsers || [];
  const projects = ctx.projects || [];
  const shifts = ctx.shifts || [];

  const allowedDepartments = new Map<string, string>();
  for (const d of CANONICAL_DEPARTMENTS) {
    allowedDepartments.set(normalizeKey(d), d);
  }
  for (const d of ctx.departments || []) {
    if (d && d.trim()) allowedDepartments.set(normalizeKey(d), d.trim());
  }
  for (const u of existingUsers) {
    if (u.department && u.department.trim()) {
      const k = normalizeKey(u.department);
      if (!allowedDepartments.has(k)) {
        allowedDepartments.set(k, u.department.trim());
      }
    }
  }

  const workbook = XLSX.read(data, {
    type: 'array',
    cellDates: false,
    cellFormula: true,
    cellNF: true,
  });

  const targetSheetName = pickTargetSheetName(workbook.SheetNames);
  if (!targetSheetName) {
    return {
      rows: [],
      totalRows: 0,
      newCount: 0,
      updateCount: 0,
      unchangedCount: 0,
      validCount: 0,
      invalidCount: 0,
    };
  }

  const sheet = workbook.Sheets[targetSheetName];
  const ref = sheet?.['!ref'];
  if (!sheet || !ref) {
    return {
      rows: [],
      totalRows: 0,
      newCount: 0,
      updateCount: 0,
      unchangedCount: 0,
      validCount: 0,
      invalidCount: 0,
      detectedSheetName: targetSheetName,
    };
  }

  const range = XLSX.utils.decode_range(ref);
  if (range.e.r <= range.s.r) {
    return {
      rows: [],
      totalRows: 0,
      newCount: 0,
      updateCount: 0,
      unchangedCount: 0,
      validCount: 0,
      invalidCount: 0,
      detectedSheetName: targetSheetName,
    };
  }

  const colIndexMap = new Map<number, EmployeeImportColumn>();
  for (let c = range.s.c; c <= range.e.c; c++) {
    const headerCell = readCell(sheet, range.s.r, c, false);
    const h = headerCell.text;
    if (!h) continue;
    const direct = (EMPLOYEE_IMPORT_HEADERS as readonly string[]).find(
      (k) => k.toLowerCase() === h.toLowerCase()
    ) as EmployeeImportColumn | undefined;
    if (direct) {
      colIndexMap.set(c, direct);
      continue;
    }
    const alias = HEADER_ALIASES[normalizeKey(h)];
    if (alias) {
      colIndexMap.set(c, alias);
    }
  }

  const existingByEmail = new Map<string, User>();
  const existingByEmployeeId = new Map<string, User>();
  for (const u of existingUsers) {
    const em = (u.email || '').trim().toLowerCase();
    if (em) existingByEmail.set(em, u);
    const eid = (u.employeeId || '').trim().toLowerCase();
    if (eid) existingByEmployeeId.set(eid, u);
  }

  const seenEmailsInSheet = new Set<string>();
  const seenEmployeeIdsInSheet = new Set<string>();

  const rows: ParsedEmployeeRow[] = [];
  let dataRowCount = 0;

  for (let r = range.s.r + 1; r <= range.e.r; r++) {
    const rowCells = new Map<EmployeeImportColumn, ExtractedCell>();
    let anyNonEmpty = false;

    colIndexMap.forEach((fieldKey, colIdx) => {
      const preserveZeros = fieldKey === 'employeeId' || fieldKey === 'mobileNumber';
      const extracted = readCell(sheet, r, colIdx, preserveZeros);
      if (extracted.text !== '' || extracted.hasFormula) {
        anyNonEmpty = true;
      }
      rowCells.set(fieldKey, extracted);
    });

    if (!anyNonEmpty) {
      continue;
    }

    dataRowCount++;
    if (dataRowCount > MAX_IMPORT_ROWS) {
      return {
        rows,
        totalRows: dataRowCount,
        newCount: rows.filter((x) => x.action === 'create').length,
        updateCount: rows.filter((x) => x.action === 'update').length,
        unchangedCount: rows.filter((x) => x.action === 'unchanged').length,
        validCount: rows.filter((x) => x.action === 'create' || x.action === 'update').length,
        invalidCount: rows.filter((x) => !x.valid).length,
        limitExceeded: true,
        detectedSheetName: targetSheetName,
      };
    }

    const displayRaw: Record<string, string> = {};
    const issues: RowValidationIssue[] = [];
    const addIssue = (key: string, detail?: string) => {
      if (!issues.some((i) => i.key === key && i.detail === detail)) {
        issues.push({ key, detail });
      }
    };

    colIndexMap.forEach((fieldKey) => {
      const cell = rowCells.get(fieldKey);
      displayRaw[fieldKey] = cell?.text || '';
      if (cell) {
        const allowPhonePlus = fieldKey === 'mobileNumber';
        if (cell.hasFormula || isDangerousFormulaText(cell.text, allowPhonePlus)) {
          addIssue('formulaNotAllowedError', fieldKey);
        }
      }
    });

    const empIdRaw = rowCells.get('employeeId')?.text || '';
    const nameRaw = rowCells.get('name')?.text || '';
    const emailRaw = (rowCells.get('email')?.text || '').toLowerCase();
    const mobileRaw = rowCells.get('mobileNumber')?.text || '';
    const deptRaw = rowCells.get('department')?.text || '';
    const jobTitleRaw = rowCells.get('jobTitle')?.text || '';
    const joiningCell = rowCells.get('joiningDate');
    const joiningRaw = joiningCell?.text || '';
    const projectsRaw = rowCells.get('assignedProjects')?.text || '';
    const shiftRaw = rowCells.get('shift')?.text || '';
    const managerRaw = rowCells.get('reportingManager')?.text || '';
    const statusRaw = rowCells.get('employmentStatus')?.text || '';

    const normalizedEmpIdKey = empIdRaw.trim().toLowerCase();
    const normalizedEmailKey = emailRaw.trim().toLowerCase();

    // Check duplicates within uploaded file
    if (normalizedEmpIdKey) {
      if (seenEmployeeIdsInSheet.has(normalizedEmpIdKey)) {
        addIssue('duplicateEmployeeIdInSheet', empIdRaw);
      }
      seenEmployeeIdsInSheet.add(normalizedEmpIdKey);
    }
    if (normalizedEmailKey) {
      if (seenEmailsInSheet.has(normalizedEmailKey)) {
        addIssue('duplicateEmailInSheet', emailRaw);
      }
      seenEmailsInSheet.add(normalizedEmailKey);
    }

    if (emailRaw && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw)) {
      addIssue('invalidEmailSheetError', emailRaw);
    }

    // Resolve existing user match
    const matchByEmpId = normalizedEmpIdKey ? existingByEmployeeId.get(normalizedEmpIdKey) : undefined;
    const matchByEmail = normalizedEmailKey ? existingByEmail.get(normalizedEmailKey) : undefined;

    let matchedExisting: User | undefined;
    if (mode === 'add_only') {
      if (matchByEmpId) {
        addIssue('employeeIdAlreadyExistsError', empIdRaw);
      }
      if (matchByEmail) {
        addIssue('emailAlreadyExistsError', emailRaw);
      }
    } else {
      if (matchByEmpId && matchByEmail && matchByEmpId.id !== matchByEmail.id) {
        addIssue('identityConflictError', `${empIdRaw} / ${emailRaw}`);
      } else {
        matchedExisting = matchByEmpId || matchByEmail;
        if (matchedExisting) {
          if (
            normalizedEmpIdKey &&
            (matchedExisting.employeeId || '').trim().toLowerCase() !== normalizedEmpIdKey
          ) {
            addIssue('immutableIdentityMismatchError', empIdRaw);
          }
          if (
            normalizedEmailKey &&
            (matchedExisting.email || '').trim().toLowerCase() !== normalizedEmailKey
          ) {
            addIssue('immutableIdentityMismatchError', emailRaw);
          }
        }
      }
    }

    const isUpdate = Boolean(mode === 'update_existing' && matchedExisting);

    // Check required fields
    if (!isUpdate) {
      if (!empIdRaw.trim() || !nameRaw.trim() || !emailRaw.trim()) {
        addIssue('missingRequiredFieldError');
      }
      if (
        isClearToken(empIdRaw) ||
        isClearToken(nameRaw) ||
        isClearToken(emailRaw) ||
        isClearToken(deptRaw) ||
        isClearToken(statusRaw)
      ) {
        addIssue('cannotClearRequiredFieldError');
      }
    } else {
      if (
        isClearToken(empIdRaw) ||
        isClearToken(nameRaw) ||
        isClearToken(emailRaw) ||
        isClearToken(deptRaw) ||
        isClearToken(statusRaw)
      ) {
        addIssue('cannotClearRequiredFieldError');
      }
    }

    // Mobile number
    const mobileCleared = isClearToken(mobileRaw);
    const mobileParsed = mobileCleared
      ? { value: '', valid: true }
      : normalizeMobileNumber(mobileRaw);
    if (!mobileParsed.valid) {
      addIssue('invalidMobileSheetError', mobileRaw);
    }

    // Department
    const deptParsed =
      !deptRaw.trim() || isClearToken(deptRaw)
        ? { value: undefined, valid: true }
        : resolveDepartment(deptRaw, allowedDepartments);
    if (!deptParsed.valid) {
      addIssue('unknownDepartmentError', deptRaw);
    }

    // Joining Date
    const joiningCleared = isClearToken(joiningRaw);
    const joiningInput =
      joiningCell && typeof joiningCell.rawValue === 'number'
        ? joiningCell.rawValue
        : joiningRaw;
    const joiningRes = joiningCleared
      ? { value: undefined, valid: true }
      : normalizeSpreadsheetDate(joiningInput);
    if (!joiningRes.valid) {
      addIssue('invalidDateSheetError', joiningRaw);
    }

    // Projects
    const projectsCleared = isClearToken(projectsRaw);
    const projectsResolved =
      !projectsRaw.trim() || projectsCleared
        ? { ids: [] as string[], names: [] as string[], unknownTokens: [] as string[], ambiguousTokens: [] as string[] }
        : resolveProjectsCell(projectsRaw, projects);
    for (const unk of projectsResolved.unknownTokens) {
      addIssue('unknownProjectError', unk);
    }
    for (const amb of projectsResolved.ambiguousTokens) {
      addIssue('ambiguousProjectError', amb);
    }

    // Shift
    const shiftCleared = isClearToken(shiftRaw);
    const shiftResolved =
      !shiftRaw.trim() || shiftCleared
        ? { status: 'empty' as const }
        : resolveShiftCell(shiftRaw, shifts);
    if (shiftResolved.status === 'unknown') {
      addIssue('unknownShiftError', shiftRaw);
    } else if (shiftResolved.status === 'ambiguous') {
      addIssue('ambiguousShiftError', shiftRaw);
    }

    // Reporting Manager
    const managerCleared = isClearToken(managerRaw);
    const normalizedManagerToken = managerRaw.trim().toLowerCase();
    const isSelfManagerInput =
      Boolean(normalizedManagerToken) &&
      !managerCleared &&
      ((normalizedEmpIdKey && normalizedManagerToken === normalizedEmpIdKey) ||
        (normalizedEmailKey && normalizedManagerToken === normalizedEmailKey) ||
        (matchedExisting &&
          (normalizedManagerToken === matchedExisting.id.toLowerCase() ||
            (matchedExisting.employeeId &&
              normalizedManagerToken === matchedExisting.employeeId.trim().toLowerCase()) ||
            (matchedExisting.email &&
              normalizedManagerToken === matchedExisting.email.trim().toLowerCase()))));

    const managerResolved =
      !managerRaw.trim() || managerCleared || isSelfManagerInput
        ? { status: 'empty' as const }
        : resolveManagerCell(managerRaw, existingUsers);
    if (isSelfManagerInput) {
      addIssue('selfManagerError', managerRaw);
    } else if (managerResolved.status === 'unknown') {
      addIssue('unknownManagerError', managerRaw);
    } else if (managerResolved.status === 'ambiguous') {
      addIssue('ambiguousManagerError', managerRaw);
    } else if (managerResolved.status === 'matched' && managerResolved.manager) {
      const m = managerResolved.manager;
      if (
        (matchedExisting && m.id === matchedExisting.id) ||
        (normalizedEmpIdKey && (m.employeeId || '').trim().toLowerCase() === normalizedEmpIdKey) ||
        (normalizedEmailKey && (m.email || '').trim().toLowerCase() === normalizedEmailKey)
      ) {
        addIssue('selfManagerError', managerRaw);
      }
    }

    // Employment Status
    const statusRes = parseEmploymentStatusCell(statusRaw);
    if (!statusRes.valid) {
      addIssue('invalidEmploymentStatusError', statusRaw);
    }

    const errorKeys = issues.map((i) => i.key);

    if (!isUpdate) {
      const userData: Partial<User> = {
        employeeId: empIdRaw.trim(),
        name: nameRaw.trim(),
        email: emailRaw.trim(),
        department: deptParsed.value || 'Operations',
        role: 'employee',
        workflowRoles: [],
        disabled: statusRes.disabled,
        activationStatus: statusRes.activationStatus,
        ...(mobileParsed.value ? { mobileNumber: mobileParsed.value } : {}),
        ...(jobTitleRaw.trim() && !isClearToken(jobTitleRaw) ? { jobTitle: jobTitleRaw.trim() } : {}),
        ...(joiningRes.value ? { joiningDate: joiningRes.value } : {}),
        ...(managerResolved.manager
          ? { managerId: managerResolved.manager.id, managerName: managerResolved.manager.name }
          : {}),
      };

      const valid = issues.length === 0;
      rows.push({
        rowNumber: r + 1,
        action: valid ? 'create' : 'invalid',
        raw: displayRaw,
        userData,
        assignedProjectIds: projectsResolved.ids,
        assignedProjectNames: projectsResolved.names,
        assignedShiftId: shiftResolved.shift ? shiftResolved.shift.id : undefined,
        assignedShiftName: shiftResolved.shift?.name,
        proposedChanges: [],
        errors: issues,
        errorKeys,
        valid,
      });
    } else if (matchedExisting) {
      const proposedChanges: ProposedFieldChange[] = [];
      const updates: Partial<User> = {};
      const clearFields: ClearableEmployeeField[] = [];

      // Name
      if (nameRaw.trim() && nameRaw.trim() !== (matchedExisting.name || '').trim()) {
        updates.name = nameRaw.trim();
        proposedChanges.push({
          field: 'name',
          labelKey: 'fullLegalName',
          oldValue: matchedExisting.name || '—',
          newValue: nameRaw.trim(),
        });
      }

      // Mobile
      if (mobileCleared) {
        if (matchedExisting.mobileNumber) {
          clearFields.push('mobileNumber');
          proposedChanges.push({
            field: 'mobileNumber',
            labelKey: 'mobileNumberLabel',
            oldValue: matchedExisting.mobileNumber,
            newValue: CLEAR_FIELD_TOKEN,
            isClear: true,
          });
        }
      } else if (mobileRaw.trim() && mobileParsed.value !== (matchedExisting.mobileNumber || '')) {
        updates.mobileNumber = mobileParsed.value;
        proposedChanges.push({
          field: 'mobileNumber',
          labelKey: 'mobileNumberLabel',
          oldValue: matchedExisting.mobileNumber || '—',
          newValue: mobileParsed.value,
        });
      }

      // Department
      if (deptRaw.trim() && deptParsed.value && deptParsed.value !== (matchedExisting.department || '')) {
        updates.department = deptParsed.value;
        proposedChanges.push({
          field: 'department',
          labelKey: 'department',
          oldValue: matchedExisting.department || '—',
          newValue: deptParsed.value,
        });
      }

      // Job Title
      if (isClearToken(jobTitleRaw)) {
        if (matchedExisting.jobTitle) {
          clearFields.push('jobTitle');
          proposedChanges.push({
            field: 'jobTitle',
            labelKey: 'jobTitleLabel',
            oldValue: matchedExisting.jobTitle,
            newValue: CLEAR_FIELD_TOKEN,
            isClear: true,
          });
        }
      } else if (jobTitleRaw.trim() && jobTitleRaw.trim() !== (matchedExisting.jobTitle || '').trim()) {
        updates.jobTitle = jobTitleRaw.trim();
        proposedChanges.push({
          field: 'jobTitle',
          labelKey: 'jobTitleLabel',
          oldValue: matchedExisting.jobTitle || '—',
          newValue: jobTitleRaw.trim(),
        });
      }

      // Joining Date
      if (joiningCleared) {
        if (matchedExisting.joiningDate) {
          clearFields.push('joiningDate');
          proposedChanges.push({
            field: 'joiningDate',
            labelKey: 'joiningDateLabel',
            oldValue: matchedExisting.joiningDate,
            newValue: CLEAR_FIELD_TOKEN,
            isClear: true,
          });
        }
      } else if (joiningRaw.trim() && joiningRes.value && joiningRes.value !== (matchedExisting.joiningDate || '')) {
        updates.joiningDate = joiningRes.value;
        proposedChanges.push({
          field: 'joiningDate',
          labelKey: 'joiningDateLabel',
          oldValue: matchedExisting.joiningDate || '—',
          newValue: joiningRes.value,
        });
      }

      // Assigned Projects
      const existingProjectsForUser = projects.filter((p) =>
        (p.assignedUserIds || []).includes(matchedExisting.id)
      );
      const existingProjectIds = existingProjectsForUser.map((p) => p.id).sort();
      let assignedProjectIds: string[] | undefined;
      let assignedProjectNames: string[] | undefined = existingProjectsForUser.map((p) => p.name);

      if (projectsCleared) {
        if (existingProjectIds.length > 0) {
          clearFields.push('assignedProjects');
          assignedProjectIds = [];
          assignedProjectNames = [];
          proposedChanges.push({
            field: 'assignedProjects',
            labelKey: 'assignedProjectsLabel',
            oldValue: existingProjectsForUser.map((p) => p.name).join('; ') || '—',
            newValue: CLEAR_FIELD_TOKEN,
            isClear: true,
          });
        }
      } else if (projectsRaw.trim()) {
        const nextSorted = [...projectsResolved.ids].sort();
        const same =
          nextSorted.length === existingProjectIds.length &&
          nextSorted.every((id, i) => id === existingProjectIds[i]);
        if (!same) {
          assignedProjectIds = projectsResolved.ids;
          assignedProjectNames = projectsResolved.names;
          proposedChanges.push({
            field: 'assignedProjects',
            labelKey: 'assignedProjectsLabel',
            oldValue: existingProjectsForUser.map((p) => p.name).join('; ') || '—',
            newValue: projectsResolved.names.join('; ') || '—',
          });
        }
      }

      // Shift
      const existingShift = shifts.find((s) =>
        (s.assignedUserIds || []).includes(matchedExisting.id)
      );
      let assignedShiftId: string | null | undefined;
      let assignedShiftName: string | undefined = existingShift?.name;

      if (shiftCleared) {
        if (existingShift) {
          clearFields.push('shift');
          assignedShiftId = null;
          assignedShiftName = undefined;
          proposedChanges.push({
            field: 'shift',
            labelKey: 'shiftScheduleLabel',
            oldValue: existingShift.name,
            newValue: CLEAR_FIELD_TOKEN,
            isClear: true,
          });
        }
      } else if (shiftRaw.trim() && shiftResolved.shift && shiftResolved.shift.id !== existingShift?.id) {
        assignedShiftId = shiftResolved.shift.id;
        assignedShiftName = shiftResolved.shift.name;
        proposedChanges.push({
          field: 'shift',
          labelKey: 'shiftScheduleLabel',
          oldValue: existingShift?.name || '—',
          newValue: shiftResolved.shift.name,
        });
      }

      // Reporting Manager
      if (managerCleared) {
        if (matchedExisting.managerId) {
          clearFields.push('reportingManager');
          proposedChanges.push({
            field: 'reportingManager',
            labelKey: 'reportingManagerLabel',
            oldValue: matchedExisting.managerName || matchedExisting.managerId,
            newValue: CLEAR_FIELD_TOKEN,
            isClear: true,
          });
        }
      } else if (
        managerRaw.trim() &&
        managerResolved.manager &&
        managerResolved.manager.id !== (matchedExisting.managerId || '')
      ) {
        updates.managerId = managerResolved.manager.id;
        updates.managerName = managerResolved.manager.name;
        proposedChanges.push({
          field: 'reportingManager',
          labelKey: 'reportingManagerLabel',
          oldValue: matchedExisting.managerName || '—',
          newValue: managerResolved.manager.name,
        });
      }

      // Employment Status
      if (statusRaw.trim() && statusRes.valid) {
        const nextStatus = statusRes.disabled ? 'suspended' : 'active';
        const prevStatus = formatUserStatusDisplay(matchedExisting);
        if (nextStatus !== prevStatus) {
          updates.disabled = statusRes.disabled;
          updates.activationStatus = statusRes.activationStatus;
          proposedChanges.push({
            field: 'employmentStatus',
            labelKey: 'employmentStatusLabel',
            oldValue: prevStatus,
            newValue: nextStatus,
          });
        }
      }

      const valid = issues.length === 0;
      const action = !valid ? 'invalid' : proposedChanges.length > 0 ? 'update' : 'unchanged';

      rows.push({
        rowNumber: r + 1,
        action,
        existingUserId: matchedExisting.id,
        raw: displayRaw,
        userData: {
          ...matchedExisting,
          ...updates,
        },
        updatePayload: {
          updates,
          clearFields,
        },
        assignedProjectIds,
        assignedProjectNames,
        assignedShiftId,
        assignedShiftName,
        proposedChanges,
        errors: issues,
        errorKeys,
        valid,
      });
    }
  }

  const newCount = rows.filter((r) => r.action === 'create').length;
  const updateCount = rows.filter((r) => r.action === 'update').length;
  const unchangedCount = rows.filter((r) => r.action === 'unchanged').length;
  const invalidCount = rows.filter((r) => !r.valid).length;

  return {
    rows,
    totalRows: rows.length,
    newCount,
    updateCount,
    unchangedCount,
    validCount: newCount + updateCount,
    invalidCount,
    detectedSheetName: targetSheetName,
  };
};

export const buildEmployeeTemplateWorkbook = (context: TemplateWorkbookContext = {}): XLSX.WorkBook => {
  const wb = XLSX.utils.book_new();
  const isArabic = context.language === 'ar';

  const headers = EMPLOYEE_IMPORT_HEADERS.map((key) =>
    isArabic ? EMPLOYEE_IMPORT_HEADERS_AR[key] : key
  );

  // Keep Employees sheet clean (headers only) so example rows are never accidentally imported
  const ws = XLSX.utils.aoa_to_sheet([headers]);
  ws['!cols'] = [
    { wch: 15 }, // employeeId
    { wch: 24 }, // name
    { wch: 28 }, // email
    { wch: 18 }, // mobileNumber
    { wch: 16 }, // department
    { wch: 20 }, // jobTitle
    { wch: 15 }, // joiningDate
    { wch: 30 }, // assignedProjects
    { wch: 20 }, // shift
    { wch: 22 }, // reportingManager
    { wch: 18 }, // employmentStatus
  ];

  // Format sensitive text columns (@) across first 500 rows to protect leading zeros & '+'
  const textColIndices = [0, 3, 6]; // employeeId, mobileNumber, joiningDate
  for (let r = 1; r <= 50; r++) {
    for (const c of textColIndices) {
      const addr = XLSX.utils.encode_cell({ r, c });
      if (!ws[addr]) {
        ws[addr] = { t: 's', v: '', z: '@' };
      } else {
        ws[addr].z = '@';
      }
    }
  }

  XLSX.utils.book_append_sheet(wb, ws, 'Employees');

  // Sheet 2: Company-scoped Reference Data
  const refRows: any[][] = [
    ['PROJECTS (Use Project ID or exact Project Name; separate multiple with ;)'],
    ['Project ID', 'Project Name'],
    ...(context.projects && context.projects.length > 0
      ? context.projects.map((p) => [p.id, p.name])
      : [['(No projects configured yet)', 'Create projects in Worksite settings first']]),
    [],
    ['SHIFTS (Use Shift ID or exact Shift Name)'],
    ['Shift ID', 'Shift Name', 'Timing'],
    ...(context.shifts && context.shifts.length > 0
      ? context.shifts.map((s) => [s.id, s.name, `${s.startTime} - ${s.endTime}`])
      : [['(No shifts configured yet)', 'Using company default schedule', '']]),
    [],
    ['DEPARTMENTS'],
    ['Accepted Department Names'],
    ...Array.from(
      new Set([
        ...CANONICAL_DEPARTMENTS,
        ...(context.departments || []),
        ...(context.users || []).map((u) => u.department).filter(Boolean),
      ])
    ).map((d) => [d]),
    [],
    ['REPORTING MANAGERS (Use Employee ID or Email to avoid name ambiguity)'],
    ['Employee ID', 'Full Name', 'Email', 'Department'],
    ...(context.users && context.users.length > 0
      ? context.users.map((u) => [u.employeeId, u.name, u.email, u.department])
      : [['(No existing staff yet)', '', '', '']]),
    [],
    ['EMPLOYMENT STATUS'],
    ['Accepted Values', 'Description'],
    ['active', 'Active employee account (can access workspace)'],
    ['suspended', 'Suspended / inactive employee account'],
  ];
  const wsRef = XLSX.utils.aoa_to_sheet(refRows);
  wsRef['!cols'] = [{ wch: 24 }, { wch: 28 }, { wch: 28 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, wsRef, 'Reference Data');

  // Sheet 3: Bilingual Instructions & Fictional Examples (Never Imported)
  const instructionsRows: any[][] = [
    ['TeamFlow Employee Import Guide / دليل استيراد الموظفين'],
    ['Limits / الحدود', `Max ${MAX_IMPORT_ROWS} rows per file, max 5 MB, .xlsx files only / بحد أقصى ${MAX_IMPORT_ROWS} صفاً و 5 ميجابايت بصيغة .xlsx فقط`],
    ['Leading Zeros / الأصفار البادئة', 'Keep employeeId and mobileNumber formatted as Text (prefix with \' e.g. \'00421, \'+966501234567) so Excel keeps leading zeros.'],
    ['Multiple Projects / تعدد المشاريع', 'Separate multiple project IDs or names with semicolon (;) e.g. Tower A; Site B'],
    ['Update Mode / وضع التحديث', 'Blank cells preserve existing values. Enter [CLEAR] in optional fields (mobileNumber, jobTitle, joiningDate, assignedProjects, shift, reportingManager) to clear them. employeeId and email cannot be changed.'],
    ['Security / الأمان', 'Passwords, admin privileges, and workflow approval permissions cannot be set via Excel import.'],
    [],
    ['Column / العمود', 'Required? / إلزامي؟', 'Accepted Format / الصيغة المقبولة'],
    ['employeeId / الرقم الوظيفي', 'Yes / نعم', 'Unique company employee ID (preserves leading zeros e.g. 00421)'],
    ['name / الاسم الكامل', 'Yes / نعم', 'Full employee name (English or Arabic)'],
    ['email / البريد الإلكتروني', 'Yes (new) / نعم للجديد', 'Unique work email address used for login'],
    ['mobileNumber / رقم الجوال', 'No / لا', 'Preserve country code and leading zeros e.g. +966501234567 or 0501234567'],
    ['department / القسم', 'No (default: Operations)', 'Must match an existing company or standard department'],
    ['jobTitle / المسمى الوظيفي', 'No / لا', 'Employee job title e.g. Site Engineer'],
    ['joiningDate / تاريخ الالتحاق', 'No / لا', 'YYYY-MM-DD or Excel date cell'],
    ['assignedProjects / المشاريع المعينة', 'No / لا', 'Project IDs or exact names separated by ; (see Reference Data sheet)'],
    ['shift / الوردية', 'No / لا', 'Shift ID or exact shift name (see Reference Data sheet)'],
    ['reportingManager / المدير المباشر', 'No / لا', 'Manager Employee ID, Email, or unique Full Name'],
    ['employmentStatus / حالة التوظيف', 'No (default: active)', 'active or suspended (نشط / موقوف)'],
    [],
    ['FICTIONAL EXAMPLES (For reference only — NOT imported / أمثلة توضيحية لا يتم استيرادها)'],
    [...EMPLOYEE_IMPORT_HEADERS],
    [
      '00421',
      'Faisal Al-Harbi',
      'faisal.example@company.invalid',
      '+966501234567',
      'Operations',
      'Site Supervisor',
      '2025-01-15',
      'Tower A; Site B',
      'Morning Shift',
      '00100',
      'active',
    ],
    [
      '00422',
      'سارة العتيبي',
      'sara.example@company.invalid',
      '0559876543',
      'Engineering',
      'مهندسة مشاريع',
      '2024-11-01',
      'Tower A',
      '',
      'manager@company.invalid',
      'active',
    ],
  ];
  const wsHelp = XLSX.utils.aoa_to_sheet(instructionsRows);
  wsHelp['!cols'] = [{ wch: 30 }, { wch: 24 }, { wch: 68 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, wsHelp, 'Instructions');

  return wb;
};

export const downloadEmployeeImportTemplate = (context: TemplateWorkbookContext = {}) => {
  const wb = buildEmployeeTemplateWorkbook(context);
  XLSX.writeFile(wb, 'teamflow-employee-import-template.xlsx');
};

const sanitizeCsvCell = (value: unknown): string => {
  let s = String(value ?? '').replace(/\r?\n/g, ' ');
  // Neutralize spreadsheet formula execution when opened in Excel
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
};

export interface ImportErrorReportRow {
  rowNumber: number;
  action: string;
  employeeId: string;
  name: string;
  email: string;
  errors: string;
}

export const buildErrorReportCsv = (rows: ImportErrorReportRow[]): string => {
  const headers = ['Row', 'Action', 'Employee ID', 'Name', 'Email', 'Errors'];
  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.rowNumber,
        row.action,
        row.employeeId,
        row.name,
        row.email,
        row.errors,
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
  }
  return '\uFEFF' + lines.join('\r\n');
};

export const downloadImportErrorReport = (rows: ImportErrorReportRow[], baseFileName = 'import-errors') => {
  const csv = buildErrorReportCsv(rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${baseFileName.replace(/\.xlsx$/i, '')}-errors.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
