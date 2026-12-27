import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysUntil, inDays, paperDates, warningFor } from '../utils/staffPapers.js';
import { draftLetter, letterMissing, letterText } from '../utils/letters.js';

test('each warning is reached at 60, 30, 7 and 0 days, and old dates stay quiet', () => {
  assert.deepEqual([61, 60, 31, 30, 8, 7, 1, 0, -5, -31].map(warningFor), [null, 60, 60, 30, 30, 7, 7, 0, 0, null]);
  assert.equal(daysUntil('2027-03-01', '2027-02-28'), 1);
  assert.deepEqual(paperDates({ dates: { id: '2027-05-01', passport: 'soon', contract: '2027-01-02' } as any }, '2027-01-01').map((d) => d.kind), ['contract', 'id']);
  assert.equal(inDays(2, true), 'تنتهي خلال يومين');
  assert.equal(inDays(-1, false), 'expired 1 day ago');
});

const head = { nameEn: 'Palm', nameAr: 'النخيل', details: '', logo: '', signerName: '', signerTitle: '' };
const request = { id: 'r1', requestCode: 'REQ-1', requesterId: 'sam', requesterName: 'Sam' };
const person = { id: 'sam', name: 'Sam', jobTitle: 'Barista', joiningDate: '2024-02-01', grossSalary: 5000, basicSalary: 3500, housingAllowance: 1000, otherAllowances: 500 } as any;

test('a letter is filled from the staff record, and the salary split shows only when it adds up', () => {
  const d = draftLetter({ request, person, head, currency: 'SAR', today: '2027-01-01' });
  assert.equal(letterMissing(d), null);
  assert.deepEqual([d.grossSalary, d.basicSalary], [5000, 3500]);
  assert.match(letterText(d, '2027-01-01', false).body, /Palm confirms that Sam has worked here since 1 February 2024 as Barista/);
  assert.match(letterText(d, '2027-01-01', true).body, /النخيل/);
  const both = { ...d, nameOther: 'سام' };
  assert.match(letterText(both, '2027-01-01', true).body, /سام/);
  assert.match(letterText(both, '2027-01-01', false).body, /that Sam /);
  assert.equal(draftLetter({ request, person: { ...person, grossSalary: 6000 }, head, currency: 'SAR', today: '2027-01-01' }).basicSalary, 0);
});

test('a letter cannot go out half empty, and someone who left is not called employed', () => {
  const make = (p: any, h = head, leaveCategory = 'salary') => draftLetter({ request: { ...request, leaveCategory }, person: { ...person, ...p }, head: h, currency: 'SAR', today: '2027-01-01' });
  assert.equal(letterMissing(make({ joiningDate: '' })), 'date');
  assert.equal(letterMissing(make({}, { ...head, nameEn: '', nameAr: '' })), 'company');
  const noPay = { grossSalary: 0, basicSalary: 0, housingAllowance: 0, otherAllowances: 0 };
  assert.equal(letterMissing(make(noPay)), 'salary');
  assert.equal(letterMissing(make(noPay, head, 'employment')), null);
  assert.doesNotMatch(letterText(make({ leavingDate: '2026-06-01' }), '2027-01-01', false).body, /still employed/);
});
