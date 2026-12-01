import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  buildEmployeeTemplateWorkbook,
  buildErrorReportCsv,
  CLEAR_FIELD_TOKEN,
  EMPLOYEE_IMPORT_HEADERS,
  EMPLOYEE_IMPORT_HEADERS_AR,
  MAX_IMPORT_FILE_SIZE_BYTES,
  MAX_IMPORT_ROWS,
  normalizeSpreadsheetDate,
  parseEmployeeSpreadsheet,
  validateImportFile,
} from '../utils/employeeExcel.ts';
import { Project, ShiftSchedule, User } from '../types.ts';

const COMPANY_ID = 'ABSAR';

const sampleProjects: Project[] = [
  {
    id: 'proj-tower-a',
    companyId: COMPANY_ID,
    name: 'Tower A',
    geofence: { lat: 24.7, lng: 46.6, radius: 150, enabled: true },
    assignedUserIds: ['u-mgr'],
  },
  {
    id: 'proj-site-b',
    companyId: COMPANY_ID,
    name: 'Site B',
    geofence: { lat: 24.8, lng: 46.7, radius: 200, enabled: true },
    assignedUserIds: [],
  },
  {
    id: 'proj-dup-1',
    companyId: COMPANY_ID,
    name: 'Warehouse',
    geofence: { lat: 24.9, lng: 46.8, radius: 100, enabled: true },
    assignedUserIds: [],
  },
  {
    id: 'proj-dup-2',
    companyId: COMPANY_ID,
    name: 'Warehouse',
    geofence: { lat: 25.0, lng: 46.9, radius: 100, enabled: true },
    assignedUserIds: [],
  },
];

const sampleShifts: ShiftSchedule[] = [
  {
    id: 'shift-morning',
    name: 'Morning Shift',
    startTime: '08:00',
    endTime: '17:00',
    workingDays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu'],
    assignedUserIds: [],
  },
  {
    id: 'shift-night',
    name: 'Night Shift',
    startTime: '20:00',
    endTime: '05:00',
    workingDays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu'],
    assignedUserIds: [],
  },
];

const existingUsers: User[] = [
  {
    id: 'u-mgr',
    email: 'manager@company.com',
    name: 'Tariq Manager',
    employeeId: '00100',
    department: 'Operations',
    role: 'employee',
    workflowRoles: [],
    companyId: COMPANY_ID,
    mobileNumber: '+966500000100',
    jobTitle: 'Operations Lead',
    joiningDate: '2022-03-01',
    disabled: false,
    activationStatus: 'active',
  },
  {
    id: 'u-existing',
    email: 'existing@company.com',
    name: 'Nora Salem',
    employeeId: '00200',
    department: 'Engineering',
    role: 'employee',
    workflowRoles: ['project_manager'],
    companyId: COMPANY_ID,
    mobileNumber: '0501234567',
    jobTitle: 'Civil Engineer',
    joiningDate: '2023-06-15',
    managerId: 'u-mgr',
    managerName: 'Tariq Manager',
    disabled: false,
    activationStatus: 'active',
  },
];

test('validateImportFile enforces .xlsx extension, non-empty size, and 5 MB limit', () => {
  assert.equal(validateImportFile({ name: 'staff.xlsx', size: 1024 }).valid, true);
  assert.deepEqual(validateImportFile({ name: 'staff.csv', size: 1024 }), {
    valid: false,
    errorKey: 'invalidFileTypeError',
  });
  assert.deepEqual(validateImportFile({ name: 'staff.xls', size: 1024 }), {
    valid: false,
    errorKey: 'invalidFileTypeError',
  });
  assert.deepEqual(validateImportFile({ name: 'staff.xlsx', size: 0 }), {
    valid: false,
    errorKey: 'emptySpreadsheetError',
  });
  assert.deepEqual(
    validateImportFile({ name: 'staff.xlsx', size: MAX_IMPORT_FILE_SIZE_BYTES + 1 }),
    {
      valid: false,
      errorKey: 'fileTooLargeError',
    }
  );
});

test('template workbook includes Reference Data and Instructions sheets and never imports example rows', () => {
  for (const language of ['en', 'ar'] as const) {
    const wb = buildEmployeeTemplateWorkbook({
      projects: sampleProjects,
      shifts: sampleShifts,
      users: existingUsers,
      language,
    });
    assert.deepEqual(wb.SheetNames, ['Employees', 'Reference Data', 'Instructions']);
    assert.equal(wb.SheetNames.includes('Sample rows'), false);

    // Ensure sensitive columns (password, role, workflowRoles, salary, nationalId, iban) are absent
    const empSheet = wb.Sheets['Employees'];
    const headerRow = XLSX.utils.sheet_to_json<string[]>(empSheet, { header: 1 })[0] || [];
    assert.equal(headerRow.length, EMPLOYEE_IMPORT_HEADERS.length);
    for (const forbidden of ['password', 'role', 'workflowRoles', 'grossSalary', 'iqamaNumber', 'ibanNumber']) {
      assert.equal(headerRow.includes(forbidden), false);
    }

    // Untouched template must produce zero rows to import (Instructions examples are never parsed)
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const parsed = parseEmployeeSpreadsheet(new Uint8Array(buffer), {
      existingUsers,
      projects: sampleProjects,
      shifts: sampleShifts,
    });
    assert.equal(parsed.totalRows, 0);
    assert.equal(parsed.newCount, 0);
  }
});

test('preserves leading zeros in employeeId and country codes in mobileNumber, supports Arabic headers & multi-projects', () => {
  const wb = XLSX.utils.book_new();
  const arHeaders = EMPLOYEE_IMPORT_HEADERS.map((k) => EMPLOYEE_IMPORT_HEADERS_AR[k]);
  const ws = XLSX.utils.aoa_to_sheet([
    arHeaders,
    [
      '00421',
      'فهد العتيبي',
      'FAHAD@COMPANY.COM',
      '+966501234567',
      'الهندسة',
      'مهندس موقع',
      45658, // 2025-01-01
      'Tower A; proj-site-b',
      'Morning Shift',
      '00100',
      'نشط',
    ],
  ]);

  // Also test numeric cell with Excel custom zero-padded format z:'00000'
  ws['A3'] = { t: 'n', v: 89, z: '00000', w: '00089' };
  ws['B3'] = { t: 's', v: 'Sara Al-Harbi' };
  ws['C3'] = { t: 's', v: 'sara@company.com' };
  ws['D3'] = { t: 's', v: '0551112233' };
  ws['E3'] = { t: 's', v: 'HR' };
  ws['!ref'] = 'A1:K3';

  XLSX.utils.book_append_sheet(wb, ws, 'Employees');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const parsed = parseEmployeeSpreadsheet(new Uint8Array(buf), {
    mode: 'add_only',
    existingUsers,
    projects: sampleProjects,
    shifts: sampleShifts,
  });

  assert.equal(parsed.totalRows, 2);
  assert.equal(parsed.newCount, 2);
  assert.equal(parsed.invalidCount, 0);

  const row1 = parsed.rows[0];
  assert.equal(row1.userData.employeeId, '00421');
  assert.equal(row1.userData.name, 'فهد العتيبي');
  assert.equal(row1.userData.email, 'fahad@company.com');
  assert.equal(row1.userData.mobileNumber, '+966501234567');
  assert.equal(row1.userData.department, 'Engineering');
  assert.equal(row1.userData.jobTitle, 'مهندس موقع');
  assert.equal(row1.userData.joiningDate, '2025-01-01');
  assert.deepEqual(row1.assignedProjectIds, ['proj-tower-a', 'proj-site-b']);
  assert.equal(row1.assignedShiftId, 'shift-morning');
  assert.equal(row1.userData.managerId, 'u-mgr');
  assert.equal(row1.userData.managerName, 'Tariq Manager');
  assert.equal(row1.userData.role, 'employee');
  assert.deepEqual(row1.userData.workflowRoles, []);
  assert.equal(row1.userData.activationStatus, 'active');

  const row2 = parsed.rows[1];
  assert.equal(row2.userData.employeeId, '00089');
  assert.equal(row2.userData.mobileNumber, '0551112233');
  assert.equal(row2.userData.department, 'HR');
});

test('flags duplicate IDs/emails, bad dates, formulas, unknown/ambiguous refs, and self-manager', () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    [...EMPLOYEE_IMPORT_HEADERS],
    ['00301', 'First Valid', 'valid1@company.com', '+966501112222', 'Operations', 'Tech', '2025-01-10', 'Tower A', 'Morning Shift', '00100', 'active'],
    ['00301', 'Dup Sheet ID', 'dupemail@company.com', '0502223333', 'Operations', 'Tech', '2025-02-30', 'Unknown Site', 'Unknown Shift', 'NoSuchMgr', 'active'],
    ['00302', 'Existing Conflict', 'existing@company.com', 'abc-phone', 'FakeDept', 'Tech', '', 'Warehouse', '', '00302', 'unknown_status'],
  ]);

  // Inject an Excel formula cell in row 5
  ws['A5'] = { t: 's', v: '00303' };
  ws['B5'] = { t: 'n', v: 2, f: '1+1' };
  ws['C5'] = { t: 's', v: 'formula@company.com' };
  // Also text starting with '='
  ws['A6'] = { t: 's', v: '00304' };
  ws['B6'] = { t: 's', v: '=CMD|"/C calc"!A0' };
  ws['C6'] = { t: 's', v: 'bad-email' };
  ws['!ref'] = 'A1:K6';

  XLSX.utils.book_append_sheet(wb, ws, 'Employees');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const parsed = parseEmployeeSpreadsheet(new Uint8Array(buf), {
    mode: 'add_only',
    existingUsers,
    projects: sampleProjects,
    shifts: sampleShifts,
  });

  assert.equal(parsed.totalRows, 5);
  assert.equal(parsed.newCount, 1);
  assert.equal(parsed.invalidCount, 4);

  assert.equal(parsed.rows[0].valid, true);

  const rDup = parsed.rows[1];
  assert.ok(rDup.errorKeys.includes('duplicateEmployeeIdInSheet'));
  assert.ok(rDup.errorKeys.includes('invalidDateSheetError'));
  assert.ok(rDup.errorKeys.includes('unknownProjectError'));
  assert.ok(rDup.errorKeys.includes('unknownShiftError'));
  assert.ok(rDup.errorKeys.includes('unknownManagerError'));

  const rConflict = parsed.rows[2];
  assert.ok(rConflict.errorKeys.includes('emailAlreadyExistsError'));
  assert.ok(rConflict.errorKeys.includes('invalidMobileSheetError'));
  assert.ok(rConflict.errorKeys.includes('unknownDepartmentError'));
  assert.ok(rConflict.errorKeys.includes('ambiguousProjectError'));
  assert.ok(rConflict.errorKeys.includes('selfManagerError'));
  assert.ok(rConflict.errorKeys.includes('invalidEmploymentStatusError'));

  assert.ok(parsed.rows[3].errorKeys.includes('formulaNotAllowedError'));
  assert.ok(parsed.rows[4].errorKeys.includes('formulaNotAllowedError'));
  assert.ok(parsed.rows[4].errorKeys.includes('invalidEmailSheetError'));
});

test('update_existing mode preserves blank cells, detects unchanged rows, supports [CLEAR], and blocks identity overrides', () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    [...EMPLOYEE_IMPORT_HEADERS],
    // Row 1: blank optional cells & identical name -> unchanged
    ['00200', '', '', '', '', '', '', '', '', '', ''],
    // Row 2: update manager phone & jobTitle, clear nothing
    ['00100', 'Tariq Manager', 'manager@company.com', '+966509998888', '', 'Senior Operations Lead', '', 'Tower A; Site B', 'Night Shift', '', 'active'],
    // Row 3: brand new employee mixed in update_existing mode
    ['00500', 'Newcomer Ali', 'ali@company.com', '', 'Finance', 'Accountant', '', '', '', '00100', 'active'],
    // Row 4: identity mismatch (00200 belongs to existing@company.com, email belongs to nobody or wrong user)
    ['00200', 'Nora Salem', 'manager@company.com', '', '', '', '', '', '', '', ''],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Employees');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const parsed = parseEmployeeSpreadsheet(new Uint8Array(buf), {
    mode: 'update_existing',
    existingUsers,
    projects: sampleProjects,
    shifts: sampleShifts,
  });

  assert.equal(parsed.unchangedCount, 1);
  assert.equal(parsed.updateCount, 1);
  assert.equal(parsed.newCount, 1);
  assert.equal(parsed.invalidCount, 1);

  assert.equal(parsed.rows[0].action, 'unchanged');
  assert.equal(parsed.rows[0].proposedChanges.length, 0);

  const upd = parsed.rows[1];
  assert.equal(upd.action, 'update');
  assert.equal(upd.existingUserId, 'u-mgr');
  assert.equal(upd.updatePayload?.updates.mobileNumber, '+966509998888');
  assert.equal(upd.updatePayload?.updates.jobTitle, 'Senior Operations Lead');
  assert.deepEqual(upd.assignedProjectIds, ['proj-tower-a', 'proj-site-b']);
  assert.equal(upd.assignedShiftId, 'shift-night');
  assert.ok(upd.proposedChanges.some((c) => c.field === 'mobileNumber'));
  assert.ok(upd.proposedChanges.some((c) => c.field === 'jobTitle'));

  assert.equal(parsed.rows[2].action, 'create');
  assert.ok(parsed.rows[3].errorKeys.includes('identityConflictError'));

  // Test explicit [CLEAR] token on optional vs required fields
  const wbClear = XLSX.utils.book_new();
  const wsClear = XLSX.utils.aoa_to_sheet([
    [...EMPLOYEE_IMPORT_HEADERS],
    ['00200', '', '', CLEAR_FIELD_TOKEN, '', CLEAR_FIELD_TOKEN, CLEAR_FIELD_TOKEN, '', '', CLEAR_FIELD_TOKEN, ''],
    ['00100', CLEAR_FIELD_TOKEN, '', '', '', '', '', '', '', '', ''],
  ]);
  XLSX.utils.book_append_sheet(wbClear, wsClear, 'Employees');
  const clearBuf = XLSX.write(wbClear, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const clearParsed = parseEmployeeSpreadsheet(new Uint8Array(clearBuf), {
    mode: 'update_existing',
    existingUsers,
    projects: sampleProjects,
    shifts: sampleShifts,
  });

  const validClear = clearParsed.rows[0];
  assert.equal(validClear.action, 'update');
  assert.deepEqual(validClear.updatePayload?.clearFields, [
    'mobileNumber',
    'jobTitle',
    'joiningDate',
    'reportingManager',
  ]);
  assert.ok(validClear.proposedChanges.every((c) => c.isClear === true));

  const badClearRequired = clearParsed.rows[1];
  assert.equal(badClearRequired.valid, false);
  assert.ok(badClearRequired.errorKeys.includes('cannotClearRequiredFieldError'));
});

test('enforces MAX_IMPORT_ROWS limit and neutralizes formulas in CSV error reports', () => {
  const rows: any[][] = [[...EMPLOYEE_IMPORT_HEADERS]];
  for (let i = 1; i <= MAX_IMPORT_ROWS + 5; i++) {
    rows.push([String(i).padStart(4, '0'), `User ${i}`, `u${i}@company.com`]);
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Employees');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const parsed = parseEmployeeSpreadsheet(new Uint8Array(buf), { mode: 'add_only' });
  assert.equal(parsed.limitExceeded, true);
  assert.equal(parsed.rows.length, MAX_IMPORT_ROWS);

  const csv = buildErrorReportCsv([
    {
      rowNumber: 2,
      action: 'invalid',
      employeeId: '=SUM(1,1)',
      name: '+Alice',
      email: 'alice@company.com',
      errors: 'Formula blocked',
    },
  ]);
  assert.ok(csv.includes('"\'=SUM(1,1)"'));
  assert.ok(csv.includes('"\'+Alice"'));
  assert.equal(csv.toLowerCase().includes('password'), false);
});

test('normalizeSpreadsheetDate parses Excel serial numbers, slashes, and rejects invalid dates', () => {
  assert.deepEqual(normalizeSpreadsheetDate(45658), { value: '2025-01-01', valid: true });
  assert.deepEqual(normalizeSpreadsheetDate('2025/2/9'), { value: '2025-02-09', valid: true });
  assert.equal(normalizeSpreadsheetDate('2025-02-30').valid, false);
  assert.equal(normalizeSpreadsheetDate('not-a-date').valid, false);
});
