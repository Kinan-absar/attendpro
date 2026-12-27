import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownerStats, toDate } from '../utils/ownerStats.js';

const now = new Date('2026-12-27T12:00:00Z');
const ago = (d: number) => new Date(now.getTime() - d * 86400000).toISOString();
const co = (companyId: string, o: any = {}) => ({
  companyId, companyName: companyId, ownerId: '', ownerEmail: `${companyId}@x.test`, country: '', isInternal: false, isFree: true, status: 'active', planId: 'free',
  billingInterval: 'free', maxActiveUsers: 5, activeUserCount: 1, paypalSubscriptionId: null, paidThrough: null, nextBillingDate: null, lastPaymentAt: null, createdAt: ago(1), ...o,
});
const paid = { isFree: false, planId: 'starter', billingInterval: 'monthly', maxActiveUsers: 20 };
const pay = (id: string, o: any = {}) => ({ id, companyName: id, ownerEmail: `${id}@x.test`, planId: 'starter', billingInterval: 'monthly', status: 'awaiting_payment', provisioningStatus: 'not_started', createdAt: ago(2), updatedAt: ago(2), ...o });

test('counts leave out internal companies, and the newest company is first', () => {
  const s = ownerStats({
    metrics: { estimatedMrrUsd: 19 } as any, provisioningQueue: [],
    companies: [co('OLD', { createdAt: ago(200) }), co('ABSAR', { isInternal: true, isFree: false, status: 'internal', activeUserCount: 300 }), co('NEW'), co('PAY', { ...paid, createdAt: ago(20), activeUserCount: 9 })] as any,
  }, now);
  assert.deepEqual(s.newest.map((c) => c.companyId), ['NEW', 'PAY', 'OLD']);
  assert.deepEqual([s.week, s.month, s.free, s.paying, s.users, s.monthlyUsd], [1, 2, 2, 1, 11, 19]);
  assert.equal(s.skyline.length, 10);
  assert.deepEqual(s.skyline.map((w) => w.companies.length), [0, 0, 0, 0, 0, 0, 0, 1, 0, 1]);
});

test('attention: most urgent first, nobody listed for a checkout they later completed', () => {
  const s = ownerStats({
    metrics: { estimatedMrrUsd: 0 } as any,
    companies: [co('FULL', { activeUserCount: 5 }), co('LATE', { ...paid, status: 'past_due' }), co('END', { ...paid, status: 'cancelled', paidThrough: ago(-5) }), co('GONE', { ...paid, status: 'cancelled', paidThrough: ago(5) }), co('OKAY', paid)] as any,
    provisioningQueue: [pay('STUCK', { status: 'paid_verified', provisioningStatus: 'retry_pending' }), pay('HALF'), pay('HALF', { id: 'HALF2', updatedAt: ago(3) }), pay('OKAY'), pay('ANCIENT', { updatedAt: ago(60) })] as any,
  }, now);
  assert.deepEqual(s.attention.map((a) => [a.kind, a.id]), [['paid_not_ready', 'STUCK'], ['late', 'LATE'], ['ending', 'END'], ['full', 'FULL'], ['unfinished', 'HALF']]);
});

test('dates: text, raw database timestamps and empty values', () => {
  assert.equal(toDate({ _seconds: 1, _nanoseconds: 0 })?.getTime(), 1000);
  assert.equal(toDate(null), null);
  assert.equal(toDate('nonsense'), null);
});
