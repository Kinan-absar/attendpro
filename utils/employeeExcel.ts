import * as XLSX from 'xlsx';
import { ApprovalRole, User, UserRole } from '../types';

export const EMPLOYEE_IMPORT_HEADERS = [
  'name',
  'email',
  'password',
  'employeeId',
  'department',
  'role',
  'workflowRoles',
  'grossSalary',
  'standardHours',
  'disableOvertime',
  'disableDeductions',
  'isOnLeave',
  'leaveStartDate',
  'leaveEndDate',
  'iqamaNumber',
  'bankCode',
  'ibanNumber',
  'basicSalary',
  'housingAllowance',
  'otherAllowances',
  'disabled'
] as const;

export type EmployeeImportColumn = (typeof EMPLOYEE_IMPORT_HEADERS)[number];

export interface ParsedEmployeeRow {
  rowNumber: number;
  raw: Record<string, string>;
  userData: Partial<User>;
  password: string;
  errorKeys: string[];
  valid: boolean;
}

export interface EmployeeImportParseResult {
  rows: ParsedEmployeeRow[];
  totalRows: number;
  validCount: number;
  invalidCount: number;
}

const VALID_APPROVAL_ROLES: ApprovalRole[] = [
  'supervisor',
  'project_manager',
  'hr_manager',
  'finance_manager',
  'procurement_officer',
  'purchase_representative',
  'admin'
];

const HEADER_ALIASES: Record<string, EmployeeImportColumn> = {
  // name
  name: 'name',
  fullname: 'name',
  fulllegalname: 'name',
  employeename: 'name',
  الاسم: 'name',
  الاسمالقانونيالكامل: 'name',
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
  // password
  password: 'password',
  securitykey: 'password',
  initialpassword: 'password',
  كلمةالمرور: 'password',
  مفتاحالأمان: 'password',
  // employeeId
  employeeid: 'employeeId',
  staffid: 'employeeId',
  empid: 'employeeId',
  الرقمالوظيفي: 'employeeId',
  رقمالموظف: 'employeeId',
  // department
  department: 'department',
  dept: 'department',
  القسم: 'department',
  // role
  role: 'role',
  systemrole: 'role',
  الصلاحية: 'role',
  صلاحيةالنظام: 'role',
  // workflowRoles
  workflowroles: 'workflowRoles',
  approvalroles: 'workflowRoles',
  أدوارالاعتماد: 'workflowRoles',
  ادوارالاعتماد: 'workflowRoles',
  // grossSalary
  grosssalary: 'grossSalary',
  salary: 'grossSalary',
  إجماليالراتب: 'grossSalary',
  اجماليالراتب: 'grossSalary',
  الراتب: 'grossSalary',
  // standardHours
  standardhours: 'standardHours',
  targetmonthlyhours: 'standardHours',
  monthlyhours: 'standardHours',
  الساعاتالشهرية: 'standardHours',
  الساعاتالقياسية: 'standardHours',
  // disableOvertime
  disableovertime: 'disableOvertime',
  تعطيلالإضافي: 'disableOvertime',
  تعطيلالعملالإضافي: 'disableOvertime',
  // disableDeductions
  disabledeductions: 'disableDeductions',
  تعطيلالخصومات: 'disableDeductions',
  تعطيلالاستقطاعات: 'disableDeductions',
  // isOnLeave
  isonleave: 'isOnLeave',
  onleave: 'isOnLeave',
  فيإجازة: 'isOnLeave',
  حالةالإجازة: 'isOnLeave',
  // leaveStartDate
  leavestartdate: 'leaveStartDate',
  تاريخبدءالإجازة: 'leaveStartDate',
  // leaveEndDate
  leaveenddate: 'leaveEndDate',
  تاريخانتهاءالإجازة: 'leaveEndDate',
  // iqamaNumber
  iqamanumber: 'iqamaNumber',
  iqama: 'iqamaNumber',
  nationalid: 'iqamaNumber',
  رقمالإقامة: 'iqamaNumber',
  رقمالإقامةالهويةالوطنية: 'iqamaNumber',
  رقمالهوية: 'iqamaNumber',
  // bankCode
  bankcode: 'bankCode',
  رمزالبنك: 'bankCode',
  // ibanNumber
  ibannumber: 'ibanNumber',
  iban: 'ibanNumber',
  رقمالآيبان: 'ibanNumber',
  الآيبان: 'ibanNumber',
  // basicSalary
  basicsalary: 'basicSalary',
  الراتبالأساسي: 'basicSalary',
  // housingAllowance
  housingallowance: 'housingAllowance',
  بدلالسكن: 'housingAllowance',
  // otherAllowances
  otherallowances: 'otherAllowances',
  البدلاتالأخرى: 'otherAllowances',
  // disabled
  disabled: 'disabled',
  suspended: 'disabled',
  معطل: 'disabled',
  موقوف: 'disabled'
};

const ROLE_ALIASES: Record<string, UserRole> = {
  admin: 'admin',
  administrator: 'admin',
  مسؤول: 'admin',
  مدير: 'admin',
  employee: 'employee',
  staff: 'employee',
  user: 'employee',
  موظف: 'employee'
};

const WORKFLOW_ROLE_ALIASES: Record<string, ApprovalRole> = {
  supervisor: 'supervisor',
  sitesupervisor: 'supervisor',
  directsupervisor: 'supervisor',
  مشرف: 'supervisor',
  المشرفالمباشر: 'supervisor',
  project_manager: 'project_manager',
  projectmanager: 'project_manager',
  pm: 'project_manager',
  مديرالمشروع: 'project_manager',
  hr_manager: 'hr_manager',
  hrmanager: 'hr_manager',
  hr: 'hr_manager',
  مديرالمواردالبشرية: 'hr_manager',
  procurement_officer: 'procurement_officer',
  procurementofficer: 'procurement_officer',
  procurement: 'procurement_officer',
  مسؤولالمشتريات: 'procurement_officer',
  purchase_representative: 'purchase_representative',
  purchaserepresentative: 'purchase_representative',
  purchasingrep: 'purchase_representative',
  purchasingrepresentative: 'purchase_representative',
  مندوبالمشتريات: 'purchase_representative',
  ممثلالمشتريات: 'purchase_representative',
  finance_manager: 'finance_manager',
  financemanager: 'finance_manager',
  finance: 'finance_manager',
  المديرالمالي: 'finance_manager',
  admin: 'admin',
  companyadmin: 'admin',
  مسؤولالشركة: 'admin'
};

const DEPARTMENT_ALIASES: Record<string, string> = {
  operations: 'Operations',
  العمليات: 'Operations',
  العملياتالتشغيلية: 'Operations',
  engineering: 'Engineering',
  الهندسة: 'Engineering',
  الهندسةوالمشاريع: 'Engineering',
  management: 'Management',
  الإدارة: 'Management',
  الإدارةالعامة: 'Management',
  security: 'Security',
  الأمن: 'Security',
  الحراساتالأمنية: 'Security'
};

const normalizeKey = (raw: string): string =>
  String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-()/:]+/g, '');

const cellToString = (val: unknown): string => {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  return String(val).trim();
};

export const parseBooleanCell = (val: unknown, defaultValue: boolean): boolean => {
  const s = cellToString(val).toLowerCase();
  if (!s) return defaultValue;
  if (['true', '1', 'yes', 'y', 'on', 'نعم', 'صحيح'].includes(s)) return true;
  if (['false', '0', 'no', 'n', 'off', 'لا', 'خطأ'].includes(s)) return false;
  return defaultValue;
};

export const parseNumericCell = (val: unknown, defaultValue = 0): number => {
  const s = cellToString(val).replace(/,/g, '');
  if (!s) return defaultValue;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : defaultValue;
};

const parseExcelSerialToIso = (serial: number): string | null => {
  if (!Number.isFinite(serial) || serial <= 0) return null;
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
    const iso = val.toISOString().slice(0, 10);
    return { value: iso, valid: true };
  }

  if (typeof val === 'number' && Number.isFinite(val)) {
    const iso = parseExcelSerialToIso(val);
    return iso ? { value: iso, valid: true } : { valid: false };
  }

  const s = cellToString(val);
  // Check numeric serial passed as string (5 digits e.g. 45678)
  if (/^\d{5}$/.test(s)) {
    const iso = parseExcelSerialToIso(Number(s));
    if (iso) {
      return { value: iso, valid: true };
    }
  }

  // ISO YYYY-MM-DD or YYYY/MM/DD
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

export const parseWorkflowRolesCell = (val: unknown): ApprovalRole[] => {
  const raw = cellToString(val);
  if (!raw) return [];
  const tokens = raw.split(/[,;|،]+/).map((part) => part.trim()).filter(Boolean);
  const resolved = new Set<ApprovalRole>();
  for (const token of tokens) {
    const exactLower = token.toLowerCase();
    if ((VALID_APPROVAL_ROLES as string[]).includes(exactLower)) {
      resolved.add(exactLower as ApprovalRole);
      continue;
    }
    const aliased = WORKFLOW_ROLE_ALIASES[normalizeKey(token)];
    if (aliased) {
      resolved.add(aliased);
    }
  }
  return Array.from(resolved);
};

export const parseEmployeeSpreadsheet = (
  data: ArrayBuffer | Uint8Array,
  existingEmails: Set<string> = new Set()
): EmployeeImportParseResult => {
  const workbook = XLSX.read(data, { type: 'array', cellDates: false });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    return { rows: [], totalRows: 0, validCount: 0, invalidCount: 0 };
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawMatrix = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: '' });
  if (rawMatrix.length < 2) {
    return { rows: [], totalRows: 0, validCount: 0, invalidCount: 0 };
  }

  const headerRow = rawMatrix[0].map((cell) => cellToString(cell));
  const colIndexMap = new Map<number, EmployeeImportColumn>();
  headerRow.forEach((h, idx) => {
    if (!h) return;
    const direct = (EMPLOYEE_IMPORT_HEADERS as readonly string[]).find(
      (k) => k.toLowerCase() === h.toLowerCase()
    ) as EmployeeImportColumn | undefined;
    if (direct) {
      colIndexMap.set(idx, direct);
      return;
    }
    const alias = HEADER_ALIASES[normalizeKey(h)];
    if (alias) {
      colIndexMap.set(idx, alias);
    }
  });

  const normalizedExisting = new Set(Array.from(existingEmails).map((e) => e.trim().toLowerCase()));
  const seenEmailsInSheet = new Set<string>();
  const rows: ParsedEmployeeRow[] = [];

  for (let r = 1; r < rawMatrix.length; r++) {
    const rowArr = rawMatrix[r];
    if (!Array.isArray(rowArr) || rowArr.every((cell) => cellToString(cell) === '')) {
      continue;
    }

    const mappedRaw: Record<string, any> = {};
    const displayRaw: Record<string, string> = {};
    colIndexMap.forEach((fieldKey, colIdx) => {
      mappedRaw[fieldKey] = rowArr[colIdx];
      displayRaw[fieldKey] = cellToString(rowArr[colIdx]);
    });

    const errorKeys = new Set<string>();

    const name = cellToString(mappedRaw.name);
    const email = cellToString(mappedRaw.email).toLowerCase();
    const password = cellToString(mappedRaw.password);
    const employeeId = cellToString(mappedRaw.employeeId);
    const deptRaw = cellToString(mappedRaw.department);
    const department = deptRaw ? (DEPARTMENT_ALIASES[normalizeKey(deptRaw)] || deptRaw) : 'Operations';

    if (!name || !email || !employeeId) {
      errorKeys.add('missingRequiredFieldError');
    }

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errorKeys.add('invalidEmailSheetError');
    }

    if (email) {
      if (normalizedExisting.has(email)) {
        errorKeys.add('emailAlreadyExistsError');
      }
      if (seenEmailsInSheet.has(email)) {
        errorKeys.add('duplicateEmailInSheet');
      }
      seenEmailsInSheet.add(email);
    }

    if (!password || password.length < 6) {
      errorKeys.add('invalidPasswordSheetError');
    }

    const roleRaw = cellToString(mappedRaw.role);
    let role: UserRole = 'employee';
    if (roleRaw) {
      const resolvedRole = ROLE_ALIASES[normalizeKey(roleRaw)];
      if (!resolvedRole) {
        errorKeys.add('invalidRoleSheetError');
      } else {
        role = resolvedRole;
      }
    }

    const workflowRoles = parseWorkflowRolesCell(mappedRaw.workflowRoles);
    const grossSalary = parseNumericCell(mappedRaw.grossSalary, 0);
    const standardHours = parseNumericCell(mappedRaw.standardHours, 0);
    const disableOvertime = parseBooleanCell(mappedRaw.disableOvertime, true);
    const disableDeductions = parseBooleanCell(mappedRaw.disableDeductions, false);
    const isOnLeave = parseBooleanCell(mappedRaw.isOnLeave, false);

    const startRes = normalizeSpreadsheetDate(mappedRaw.leaveStartDate);
    if (!startRes.valid) errorKeys.add('invalidDateSheetError');
    const endRes = normalizeSpreadsheetDate(mappedRaw.leaveEndDate);
    if (!endRes.valid) errorKeys.add('invalidDateSheetError');

    const iqamaNumber = cellToString(mappedRaw.iqamaNumber);
    if (iqamaNumber && !/^\d{10}$/.test(iqamaNumber)) {
      errorKeys.add('invalidIqamaSheetError');
    }

    const bankCode = cellToString(mappedRaw.bankCode).toUpperCase();
    if (bankCode && !/^[A-Z0-9]{3,4}$/.test(bankCode)) {
      errorKeys.add('invalidBankCodeSheetError');
    }

    const ibanNumber = cellToString(mappedRaw.ibanNumber).replace(/\s+/g, '').toUpperCase();
    if (ibanNumber && !/^SA[A-Z0-9]{22}$/.test(ibanNumber)) {
      errorKeys.add('invalidIbanSheetError');
    }

    const basicSalary = parseNumericCell(mappedRaw.basicSalary, 0);
    const housingAllowance = parseNumericCell(mappedRaw.housingAllowance, 0);
    const otherAllowances = parseNumericCell(mappedRaw.otherAllowances, 0);
    const disabled = parseBooleanCell(mappedRaw.disabled, false);

    const userData: Partial<User> = {
      name,
      email,
      employeeId,
      department,
      role,
      workflowRoles,
      grossSalary,
      standardHours,
      disableOvertime,
      disableDeductions,
      isOnLeave,
      leaveStartDate: startRes.value,
      leaveEndDate: endRes.value,
      iqamaNumber: iqamaNumber || undefined,
      bankCode: bankCode || undefined,
      ibanNumber: ibanNumber || undefined,
      basicSalary,
      housingAllowance,
      otherAllowances,
      disabled
    };

    const errorList = Array.from(errorKeys);
    rows.push({
      rowNumber: r + 1,
      raw: displayRaw,
      userData,
      password,
      errorKeys: errorList,
      valid: errorList.length === 0
    });
  }

  const validCount = rows.filter((r) => r.valid).length;
  return {
    rows,
    totalRows: rows.length,
    validCount,
    invalidCount: rows.length - validCount
  };
};

export const buildEmployeeTemplateWorkbook = (): XLSX.WorkBook => {
  const wb = XLSX.utils.book_new();

  const headers = [...EMPLOYEE_IMPORT_HEADERS];
  const sampleRows = [
    [
      'Ahmed Al-Mansoor',
      'ahmed.mansoor@company.com',
      'Pass1234',
      'EMP-101',
      'Operations',
      'employee',
      'supervisor',
      8500,
      208,
      'false',
      'false',
      'false',
      '',
      '',
      '1023456789',
      'RJHI',
      'SA0380000000608010167519',
      6000,
      1500,
      1000,
      'false'
    ],
    [
      'Sara Al-Otaibi',
      'sara.otaibi@company.com',
      'Pass5678',
      'EMP-102',
      'Engineering',
      'admin',
      'project_manager,hr_manager',
      14000,
      0,
      'true',
      'false',
      'false',
      '',
      '',
      '1098765432',
      'SNB',
      'SA4420000001234567891234',
      10000,
      2500,
      1500,
      'false'
    ]
  ];

  const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
  ws['!cols'] = [
    { wch: 22 }, // name
    { wch: 28 }, // email
    { wch: 14 }, // password
    { wch: 13 }, // employeeId
    { wch: 15 }, // department
    { wch: 12 }, // role
    { wch: 26 }, // workflowRoles
    { wch: 13 }, // grossSalary
    { wch: 14 }, // standardHours
    { wch: 15 }, // disableOvertime
    { wch: 17 }, // disableDeductions
    { wch: 12 }, // isOnLeave
    { wch: 15 }, // leaveStartDate
    { wch: 15 }, // leaveEndDate
    { wch: 16 }, // iqamaNumber
    { wch: 11 }, // bankCode
    { wch: 28 }, // ibanNumber
    { wch: 13 }, // basicSalary
    { wch: 17 }, // housingAllowance
    { wch: 16 }, // otherAllowances
    { wch: 11 }  // disabled
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'Employees');

  const instructionsRows = [
    ['Field / الحقل', 'Required? / إلزامي؟', 'Accepted Values & Format / القيم والصيغة المقبولة'],
    ['name', 'Yes / نعم', 'Full legal name / الاسم القانوني الكامل'],
    ['email', 'Yes / نعم', 'Unique work email address / البريد الإلكتروني الفريد'],
    ['password', 'Yes / نعم', 'Minimum 6 characters / 6 أحرف على الأقل'],
    ['employeeId', 'Yes / نعم', 'Staff ID e.g. EMP-101 / الرقم الوظيفي'],
    ['department', 'No / لا', 'Operations, Engineering, Management, Security or custom (default: Operations)'],
    ['role', 'No / لا', 'employee (default) or admin'],
    ['workflowRoles', 'No / لا', 'Comma-separated: supervisor, project_manager, hr_manager, procurement_officer, purchase_representative, finance_manager, admin'],
    ['grossSalary', 'No / لا', 'Monthly gross salary in SAR (number) / إجمالي الراتب بالريال'],
    ['standardHours', 'No / لا', 'Monthly target hours, 0 = Global default / الساعات الشهرية القياسية'],
    ['disableOvertime', 'No / لا', 'true or false (default: true)'],
    ['disableDeductions', 'No / لا', 'true or false (default: false)'],
    ['isOnLeave', 'No / لا', 'true or false (default: false)'],
    ['leaveStartDate', 'No / لا', 'YYYY-MM-DD (optional)'],
    ['leaveEndDate', 'No / لا', 'YYYY-MM-DD (optional)'],
    ['iqamaNumber', 'No / لا', '10-digit National ID / Iqama (optional)'],
    ['bankCode', 'No / لا', 'Bank short code: RJHI, SNB, INMA, RIBL, ALBI, ANB, BSF, SAB'],
    ['ibanNumber', 'No / لا', '24 chars starting with SA (optional)'],
    ['basicSalary', 'No / لا', 'WPS Basic salary component (number)'],
    ['housingAllowance', 'No / لا', 'WPS Housing allowance component (number)'],
    ['otherAllowances', 'No / لا', 'WPS Other allowances component (number)'],
    ['disabled', 'No / لا', 'true or false — suspend account on creation (default: false)']
  ];
  const wsHelp = XLSX.utils.aoa_to_sheet(instructionsRows);
  wsHelp['!cols'] = [{ wch: 22 }, { wch: 18 }, { wch: 76 }];
  XLSX.utils.book_append_sheet(wb, wsHelp, 'Instructions');

  return wb;
};

export const downloadEmployeeImportTemplate = () => {
  const wb = buildEmployeeTemplateWorkbook();
  XLSX.writeFile(wb, 'employee-import-template.xlsx');
};
