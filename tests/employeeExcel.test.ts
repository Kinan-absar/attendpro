import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  buildEmployeeTemplateWorkbook,
  EMPLOYEE_IMPORT_HEADERS,
  normalizeSpreadsheetDate,
  parseEmployeeSpreadsheet,
  parseWorkflowRolesCell
} from '../utils/employeeExcel.ts';

test('template workbook round-trips cleanly with all 21 employee fields', () => {
  const wb = buildEmployeeTemplateWorkbook();
  assert.deepEqual(wb.SheetNames, ['Employees', 'Instructions']);

  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const parsed = parseEmployeeSpreadsheet(new Uint8Array(buffer));

  assert.equal(parsed.totalRows, 2);
  assert.equal(parsed.validCount, 2);
  assert.equal(parsed.invalidCount, 0);

  const first = parsed.rows[0];
  assert.equal(first.userData.name, 'Ahmed Al-Mansoor');
  assert.equal(first.userData.email, 'ahmed.mansoor@company.com');
  assert.equal(first.password, 'Pass1234');
  assert.equal(first.userData.employeeId, 'EMP-101');
  assert.equal(first.userData.department, 'Operations');
  assert.equal(first.userData.role, 'employee');
  assert.deepEqual(first.userData.workflowRoles, ['supervisor']);
  assert.equal(first.userData.grossSalary, 8500);
  assert.equal(first.userData.standardHours, 208);
  assert.equal(first.userData.disableOvertime, false);
  assert.equal(first.userData.disableDeductions, false);
  assert.equal(first.userData.isOnLeave, false);
  assert.equal(first.userData.iqamaNumber, '1023456789');
  assert.equal(first.userData.bankCode, 'RJHI');
  assert.equal(first.userData.ibanNumber, 'SA0380000000608010167519');
  assert.equal(first.userData.basicSalary, 6000);
  assert.equal(first.userData.housingAllowance, 1500);
  assert.equal(first.userData.otherAllowances, 1000);
  assert.equal(first.userData.disabled, false);

  const second = parsed.rows[1];
  assert.equal(second.userData.role, 'admin');
  assert.deepEqual(second.userData.workflowRoles, ['project_manager', 'hr_manager']);
});

test('supports Arabic column aliases, boolean strings, and Excel serial dates', () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    [
      'الاسم',
      'البريد الإلكتروني',
      'كلمة المرور',
      'الرقمالوظيفي',
      'القسم',
      'الصلاحية',
      'أدوار الاعتماد',
      'إجمالي الراتب',
      'في إجازة',
      'تاريخ بدء الإجازة',
      'تاريخ انتهاء الإجازة',
      'رقم الإقامة',
      'رمز البنك',
      'رقم الآيبان'
    ],
    [
      'خالد العتيبي',
      'KHALED@COMPANY.COM',
      'Secret99',
      'EMP-205',
      'الهندسة',
      'موظف',
      'مشرف, المدير المالي',
      '9200',
      'نعم',
      45658, // 2025-01-01
      '2025-01-15',
      '1055566677',
      'inma',
      'sa12 3456 7890 1234 5678 9012'
    ]
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const parsed = parseEmployeeSpreadsheet(new Uint8Array(buf));
  assert.equal(parsed.totalRows, 1);
  assert.equal(parsed.validCount, 1);
  const row = parsed.rows[0];
  assert.equal(row.userData.email, 'khaled@company.com');
  assert.equal(row.userData.department, 'Engineering');
  assert.equal(row.userData.role, 'employee');
  assert.deepEqual(row.userData.workflowRoles, ['supervisor', 'finance_manager']);
  assert.equal(row.userData.isOnLeave, true);
  assert.equal(row.userData.leaveStartDate, '2025-01-01');
  assert.equal(row.userData.leaveEndDate, '2025-01-15');
  assert.equal(row.userData.bankCode, 'INMA');
  assert.equal(row.userData.ibanNumber, 'SA1234567890123456789012');
});

test('flags missing fields, short passwords, bad Iqama/IBAN/date, and duplicate or existing emails', () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    [...EMPLOYEE_IMPORT_HEADERS],
    ['Valid Duplicate 1', 'dup@company.com', 'Pass1234', 'EMP-1', 'Operations', 'employee'],
    ['Valid Duplicate 2', 'dup@company.com', 'Pass1234', 'EMP-2', 'Operations', 'employee'],
    ['Existing User', 'existing@company.com', 'Pass1234', 'EMP-3', 'Operations', 'employee'],
    [
      'Bad Fields',
      'not-an-email',
      '123',
      '',
      'Operations',
      'superhero',
      '',
      0,
      0,
      false,
      false,
      true,
      '2025-13-45',
      '',
      '12345',
      'TOO_LONG',
      'XX123',
      0,
      0,
      0,
      false
    ]
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Employees');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const parsed = parseEmployeeSpreadsheet(
    new Uint8Array(buf),
    new Set(['existing@company.com'])
  );

  assert.equal(parsed.totalRows, 4);
  assert.equal(parsed.validCount, 1); // first duplicate row is valid, second is flagged
  assert.equal(parsed.invalidCount, 3);

  assert.equal(parsed.rows[0].valid, true);
  assert.ok(parsed.rows[1].errorKeys.includes('duplicateEmailInSheet'));
  assert.ok(parsed.rows[2].errorKeys.includes('emailAlreadyExistsError'));

  const bad = parsed.rows[3];
  assert.equal(bad.valid, false);
  assert.ok(bad.errorKeys.includes('missingRequiredFieldError'));
  assert.ok(bad.errorKeys.includes('invalidEmailSheetError'));
  assert.ok(bad.errorKeys.includes('invalidPasswordSheetError'));
  assert.ok(bad.errorKeys.includes('invalidRoleSheetError'));
  assert.ok(bad.errorKeys.includes('invalidDateSheetError'));
  assert.ok(bad.errorKeys.includes('invalidIqamaSheetError'));
  assert.ok(bad.errorKeys.includes('invalidBankCodeSheetError'));
  assert.ok(bad.errorKeys.includes('invalidIbanSheetError'));
});

test('helper utilities normalize dates and approval roles reliably', () => {
  assert.deepEqual(normalizeSpreadsheetDate(45658), { value: '2025-01-01', valid: true });
  assert.deepEqual(normalizeSpreadsheetDate('2025/2/9'), { value: '2025-02-09', valid: true });
  assert.equal(normalizeSpreadsheetDate('bad-date').valid, false);
  assert.deepEqual(
    parseWorkflowRolesCell('Project Manager; procurement_officer، مدير الموارد البشرية, purchase_representative, مندوب المشتريات'),
    ['project_manager', 'procurement_officer', 'hr_manager', 'purchase_representative']
  );
});
