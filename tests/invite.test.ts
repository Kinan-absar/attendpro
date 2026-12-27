import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inviteProblem, isInvited, joinLink, nextEmployeeId, planPlaces } from '../utils/invite.js';
import { qrMatrix } from '../utils/qr.js';

const u = (o: any = {}) => ({ id: 'x', email: '', name: '', employeeId: '', department: '', role: 'employee', activationStatus: 'active', disabled: false, ...o }) as any;
const sub = (max: number, o: any = {}) => ({ maxActiveUsers: max, status: 'active', isInternal: false, ...o }) as any;

test('places: people waiting or suspended do not use one, invited people do', () => {
  const staff = [u(), u({ invitedAt: 'now' }), u({ activationStatus: 'pending', disabled: true }), u({ disabled: true })];
  assert.deepEqual(planPlaces(staff, sub(5)), { used: 2, max: 5, left: 3 });
  assert.equal(planPlaces(staff, sub(2))!.left, 0);
  assert.equal(planPlaces(staff, sub(1))!.left, 0);
  assert.equal(planPlaces(staff, sub(3, { reservedSeats: 1 }))!.left, 0);
  assert.equal(planPlaces(staff, sub(5, { isInternal: true })), null);
  assert.equal(planPlaces(staff, null), null);
});

test('invited until the first sign-in', () => {
  assert.equal(isInvited(u({ invitedAt: 'a' })), true);
  assert.equal(isInvited(u({ invitedAt: 'a', joinedAt: 'b' })), false);
  assert.equal(isInvited(u()), false);
  assert.equal(isInvited(u({ invitedAt: 'a', disabled: true })), false);
});

test('next employee ID follows the company’s own style', () => {
  const ids = (...a: string[]) => a.map((employeeId) => u({ employeeId }));
  assert.equal(nextEmployeeId([]), 'EMP-001');
  assert.equal(nextEmployeeId(ids('OWN-001', 'Pending')), 'EMP-001');
  assert.equal(nextEmployeeId(ids('EMP-009', 'EMP-010', 'X7')), 'EMP-011');
  assert.equal(nextEmployeeId(ids('0099', '0100')), '0101');
});

test('plan-full messages, join link and QR size', () => {
  assert.match(inviteProblem({ code: 'SEAT_LIMIT_REACHED' })[0], /plan is full/);
  assert.match(inviteProblem({ message: 'You have reached the maximum number of active users' })[0], /plan is full/);
  assert.equal(joinLink('https://a.test', ' tfco-1 '), 'https://a.test/#/login?join=TFCO-1');
  assert.equal(qrMatrix(joinLink('https://teamflow-absar.vercel.app', 'TFCO-DH06UW')).length, 33);
  assert.throws(() => qrMatrix('x'.repeat(107)));
});
