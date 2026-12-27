import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex, findHelp, type HelpFor } from '../utils/helpMatch.js';
import { FIRST_QUESTIONS, HELP, helpFor } from '../components/help/helpContent.js';

const index = { staff: buildIndex(helpFor('staff')), admin: buildIndex(helpFor('admin')), web: buildIndex(helpFor('web')) };
const asked: Record<HelpFor, [string, string][]> = {
  staff: [
    ['i forgot to clock out yesterday', 'forgot-out'], ['forgot checkout', 'forgot-out'], ['my hours are wrong', 'forgot-out'],
    ['how can i take a day off', 'leave'], ['i am sick tomorrow', 'leave'], ['request vacation', 'leave'], ['how to aply for leav', 'leave'],
    ['how many vacation days left', 'leave-balance'], ['where is my salary slip', 'payslip'], ['clock in button not working', 'cannot-clock-in'],
    ['gps says im outside the site', 'cannot-clock-in'], ['can someone cover my shift', 'swap'], ['when do i work next week', 'my-shift'],
    ['i lost my password', 'password'], ['forgot my pin', 'tablet-pin'], ['change my iban', 'profile'], ['no notifications on my iphone', 'notifications'],
    ['is the app tracking me', 'privacy'], ['has my request been approved', 'request-status'], ['order new tools', 'material'], ['log out', 'sign-out'],
    ['نسيت اسجل خروج', 'forgot-out'], ['كيف اقدم على اجازة', 'leave'], ['كم باقي من اجازاتي', 'leave-balance'], ['وين قسيمة الراتب', 'payslip'],
    ['ابغى ابدل ورديتي مع زميلي', 'swap'], ['نسيت الباسورد', 'password'], ['ما تشتغل البصمة', 'cannot-clock-in'], ['متى دوامي بكرة', 'my-shift'],
    ['it wont let me clock in', 'cannot-clock-in'], ['i didnt clock out last night', 'forgot-out'], ['i want tomorrow off', 'leave'], ['how do i punch in', 'clock-in'], ['did my manager accept my leave', 'request-status'],
    ['see my payslip', 'payslip'], ['pick up an extra shift', 'swap'], ['switch to arabic', 'language'], ['app says i am far from work', 'cannot-clock-in'], ['how do i give my shift to someone else', 'swap'], ['salary not received', 'payslip'], ['cant sign in', 'password'], ['salary advance', 'other-request'], ['ابي سلفة', 'other-request'], ['i will be late', 'late'], ['delete my account', 'delete-account'], ['i worked friday but it is not there', 'missing-day'], ['لا تصلني الاشعارات', 'notifications'], ['اريد اجازة مرضية', 'leave'], ['تغيير الصورة', 'profile'],
    ['i need a salary letter for the bank', 'letter-ask'], ['employment certificate', 'letter-ask'], ['احتاج تعريف بالراتب', 'letter-ask'], ['when does my iqama expire', 'my-documents'], ['متى تنتهي اقامتي', 'my-documents'],
  ],
  admin: [
    ['add new worker', 'add-staff'], ['upload staff list from excel', 'import'], ['employee resigned', 'remove-staff'], ['new employee is pending', 'activate'],
    ['make ahmad supervisor of his team', 'set-manager'], ['add a new branch', 'worksite'], ['send payslips', 'close-month'], ['change annual leave days', 'annual-leave-set'],
    ['night shift', 'fixed-shift'], ['what is rota', 'rota-vs'], ['difference between weekly shifts and fixed hours', 'rota-vs'], ['how do i make a rota', 'rota-make'], ['where did schedules go', 'fixed-shift'], ['scan qr to log in on my laptop', 'qr-sign-in'], ['الدخول على الكمبيوتر بالهاتف', 'qr-sign-in'], ['publish the rota', 'rota-make'], ['add eid holiday', 'holidays'], ['send message to all staff', 'notice'],
    ['who is late today', 'who-is-in'], ['i need more seats', 'upgrade'], ['set up ipad at reception', 'tablet-setup'], ['stop staff clocking in from home', 'require-place'],
    ['who approves requests', 'workflow'], ['overtime rules', 'overtime'], ['export attendance', 'export'], ['employee forgot to clock out', 'approve-fix'], ['cannot finalize payroll', 'payroll-blocked'],
    ['كيف اضيف موظف', 'add-staff'], ['اقفال الشهر', 'close-month'], ['اضافة فرع جديد', 'worksite'], ['موظف استقال', 'remove-staff'], ['تغيير الباقة', 'upgrade'], ['الفرق بين الورديات والجدولة', 'rota-vs'],
    ['how to delete a user', 'remove-staff'], ['set the leave balance for everyone', 'annual-leave-set'], ['accept a leave request', 'approve'], ['where is my company code', 'company-id'], ['make a cleaning checklist', 'checklist-make'], ['set salary rules', 'payroll-setup'], ['give someone admin rights', 'make-admin'], ['ارسال اعلان للموظفين', 'notice'], ['من متأخر اليوم', 'who-is-in'], ['change company name', 'company-name'], ['تعديل الراتب', 'edit-pay'], ['give ali a raise', 'edit-pay'], ['i have two companies', 'two-companies'],
    ['iqama is expiring', 'documents'], ['when does the contract expire', 'documents'], ['انتهاء الاقامة', 'documents'], ['make a salary letter for an employee', 'letter-make'], ['add our logo to the letter', 'letter-make'], ['خطاب تعريف بالراتب لموظف', 'letter-make'],
  ],
  web: [
    ['how much is it for 30 people', 'price'], ['is there a free trial', 'free-plan'], ['do you give refunds', 'refund'], ['can i pay by visa', 'payment-method'], ['talk to a human', 'contact'],
    ['create an account for my company', 'start'], ['my boss gave me a company code', 'employee-join'], ['download the app', 'install'], ['cancel subscription', 'cancel-plan'],
    ['بكم الاشتراك', 'price'], ['هل في تجربة مجانية', 'free-plan'], ['استرجاع المبلغ', 'refund'], ['ابي اكلم خدمة العملاء', 'contact'], ['can i use it for a restaurant', 'who-for'], ['هل يعمل في السعودية', 'who-for'], ['is there a discount', 'discount'], ['do you support odoo', 'integrations'], ['can i try it first', 'demo'], ['show me how it looks', 'demo'], ['ابي اجرب قبل الاشتراك', 'demo'],
  ],
};

for (const who of ['staff', 'admin', 'web'] as HelpFor[]) {
  test(`${who}: real-life wording finds the right answer`, () => {
    const wrong = asked[who].map(([q, id]) => [q, id, findHelp(index[who], q).best?.id ?? 'none']).filter(([, id, got]) => id !== got);
    assert.deepEqual(wrong, []);
  });
  test(`${who}: every title finds itself, in both languages`, () => {
    const wrong = helpFor(who).flatMap((x) => [x.en.q, x.ar.q].map((q) => [q, x.id, findHelp(index[who], q).best?.id ?? 'none'])).filter(([, id, got]) => id !== got);
    assert.deepEqual(wrong, []);
  });
}

test('it admits when it does not know', () => {
  for (const q of ['what is the weather in paris', 'who won the football match', 'write me a poem about cats', 'ما هو سعر الذهب في لندن', 'xyzzy', '???', '']) {
    assert.equal(findHelp(index.staff, q).best, null, q);
  }
});

test('people never see answers for someone else, and each answer exists in both languages', () => {
  assert.equal(helpFor('staff').some((x) => x.go?.startsWith('/admin')), false);
  assert.equal(new Set(HELP.map((x) => x.id)).size, HELP.length);
  for (const x of HELP) {
    assert.equal(x.en.a.length, x.ar.a.length, x.id);
    assert.match(x.ar.q, /[\u0600-\u06ff]/, x.id);
  }
  for (const who of ['staff', 'admin', 'web'] as HelpFor[]) for (const id of FIRST_QUESTIONS[who]) assert.ok(helpFor(who).some((x) => x.id === id), id);
});
