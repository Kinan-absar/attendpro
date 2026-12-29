// Needs the Firestore emulator, like the rules tests.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteField, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { canUserHandlePurchasing, initializeRequestStepsFromWorkflow, purchasingHandlersOf } from '../utils/workflowEngine.js';
import type { ApprovalWorkflow, User } from '../types.js';

let env: RulesTestEnvironment;
const as = (uid: string) => env.authenticatedContext(uid, { email: `${uid}@x.test` }).firestore();
const step = (n: number, requiredRole: any, extra = {}) => ({ id: `s${n}`, stepOrder: n, title: `Step ${n}`, requiredRole, allowAdminOverride: false, ...extra });
const steps = [step(1, 'store_manager', { handlesPurchasing: true }), step(2, 'project_manager'), step(3, 'ceo', { specificUserId: 'named', handlesPurchasing: true })];
const purchasing = purchasingHandlersOf(steps)!;
const route = (extra = {}) => ({ companyId: 'SHOP', name: 'Materials', requestCategory: 'material', isDefault: true, active: true, steps, createdAt: new Date(0), updatedAt: new Date(0), ...extra });
const request = (extra = {}) => ({
  requestCode: 'MR-0001', companyId: 'SHOP', category: 'material', requestType: 'general', requesterId: 'asker', requesterName: 'Asker', requesterEmployeeId: '1', requesterDepartment: 'Site',
  workflowId: 'marked', workflowName: 'Materials', title: 'Steel', description: '', priority: 'normal', items: [{ id: 'i', name: 'Steel', quantity: 1, unit: 'ton' }], totalEstimatedCost: 0,
  ...initializeRequestStepsFromWorkflow({ steps } as ApprovalWorkflow), status: 'pending', viewerUids: ['asker', 'store', 'pm', 'named', 'boss'],
  createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
});
const quote = (uid: string, id = 'open') => updateDoc(doc(as(uid), 'material_requests', id), { quotations: [{ id: 'q' + uid }], updatedAt: serverTimestamp() });
const invoice = (uid: string, id: string) => updateDoc(doc(as(uid), 'material_requests', id), { invoice: { id: 'inv' + uid }, updatedAt: serverTimestamp() });

before(async () => { env = await initializeTestEnvironment({ projectId: 'teamflow-purchasing-test', firestore: { rules: fs.readFileSync('firestore.rules', 'utf8') } }); });
after(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const put = (path: string, data: object) => setDoc(doc(c.firestore(), path), data);
    const person = (id: string, roles: string[] = [], extra = {}) => put(`users/${id}`, { name: id, email: `${id}@x.test`, employeeId: id, role: 'employee', companyId: 'SHOP', activationStatus: 'active', disabled: false, workflowRoles: roles, ...extra });
    await Promise.all([
      put('companies/SHOP', { name: 'Shop', ownerId: 'boss' }),
      put('subscriptions/SHOP', { companyId: 'SHOP', planId: 'free', isFree: true, isInternal: false, status: 'active', maxActiveUsers: 5 }),
      person('boss', [], { role: 'admin' }), person('asker'), person('store', ['store_manager']), person('pm', ['project_manager']), person('named'),
      person('buyer', ['purchase_representative']), person('gone', ['store_manager'], { disabled: true }), person('stranger', ['store_manager'], { companyId: 'OTHER' }),
      put('approval_workflows/marked', { ...route(), purchasing }), put('approval_workflows/plain', route()),
      put('material_requests/open', request({ purchasing })), put('material_requests/done', request({ purchasing, status: 'approved', currentStepIndex: -1 })),
      put('material_requests/old', request()), put('material_requests/oldDone', request({ status: 'approved', currentStepIndex: -1 })),
    ]);
  });
});

test('the marked approvers upload quotations and the invoice, and nobody else gains anything', async () => {
  for (const uid of ['store', 'named', 'buyer']) { await assertSucceeds(quote(uid)); await assertSucceeds(quote(uid, 'done')); await assertSucceeds(invoice(uid, 'done')); await assertFails(invoice(uid, 'open')); }
  await assertSucceeds(invoice('boss', 'done'));
  for (const uid of ['asker', 'pm', 'gone', 'stranger', 'boss']) await assertFails(quote(uid));
  for (const uid of ['asker', 'pm', 'gone', 'stranger']) await assertFails(invoice(uid, 'done'));
});

test('requests made before the change keep working as they did', async () => {
  await assertFails(quote('store', 'old')); await assertFails(invoice('store', 'oldDone'));
  await assertSucceeds(quote('buyer', 'old')); await assertSucceeds(invoice('buyer', 'oldDone')); await assertSucceeds(invoice('boss', 'oldDone'));
});

test('a requester cannot name themselves, when sending or later', async () => {
  const send = (id: string, extra: object) => setDoc(doc(as('asker'), 'material_requests', id), request(extra));
  await assertSucceeds(send('a', { purchasing }));
  await assertSucceeds(send('b', { workflowId: 'plain' }));
  await assertFails(send('c', { purchasing: { roles: [], userIds: ['asker'] } }));
  await assertFails(send('d', { workflowId: 'plain', purchasing: { roles: [], userIds: ['asker'] } }));
  await assertFails(send('e', { workflowId: 'missing', purchasing }));
  for (const uid of ['asker', 'store', 'boss']) await assertFails(updateDoc(doc(as(uid), 'material_requests', 'open'), { purchasing: { roles: [], userIds: [uid] }, updatedAt: serverTimestamp() }));
});

test('only an admin marks an approver, and can remove the mark', async () => {
  const save = (uid: string, value: unknown) => updateDoc(doc(as(uid), 'approval_workflows', 'plain'), { purchasing: value, updatedAt: serverTimestamp() });
  await assertSucceeds(save('boss', purchasing));
  await assertSucceeds(save('boss', deleteField()));
  await assertSucceeds(save('boss', deleteField()));
  await assertFails(save('boss', { roles: [] }));
  await assertFails(save('store', purchasing));
  await assertSucceeds(setDoc(doc(as('boss'), 'approval_workflows', 'fresh'), { ...route(), purchasing, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
});

test('approving does not wait for quotations, and the screens agree with the rules', async () => {
  const now = (await getDoc(doc(as('store'), 'material_requests', 'open'))).data()!;
  await assertSucceeds(updateDoc(doc(as('store'), 'material_requests', 'open'), {
    status: 'pending', currentStepIndex: 1, currentStepTitle: 'Step 2', currentStepRole: 'project_manager', currentStepSpecificUserId: null, currentStepAllowAdminOverride: false,
    steps: now.steps.map((s: any, i: number) => ({ ...s, status: ['approved', 'pending', 'waiting'][i] })), updatedAt: serverTimestamp(),
  }));
  const may = (id: string, workflowRoles: any[] = [], role: User['role'] = 'employee') => canUserHandlePurchasing(now as any, { id, role, workflowRoles, companyId: 'SHOP' });
  assert.deepEqual([may('store', ['store_manager']), may('named'), may('buyer', ['purchase_representative']), may('asker'), may('pm', ['project_manager']), may('boss', [], 'admin')], [true, true, true, false, false, false]);
  assert.equal(purchasingHandlersOf([step(1, 'ceo')]), undefined);
});
