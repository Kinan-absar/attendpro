import type { SubscriptionRecord, User } from '../types';

const isActive = (u: User) => !u.disabled && u.activationStatus !== 'pending' && u.activationStatus !== 'suspended';

/** A shared clock-in tablet: a device, so it never uses a place in the plan. */
export const isTablet = (u: Partial<User>) => u.isKiosk === true && u.role !== 'admin';

/** Places in the company's plan. Null when there is no limit to show. The server always checks again. */
export function planPlaces(users: User[], sub: SubscriptionRecord | null): { used: number; max: number; left: number } | null {
  if (!sub || sub.isInternal || sub.status === 'internal') return null;
  const max = Math.floor(Number(sub.maxActiveUsers || 0));
  const used = users.filter((u) => isActive(u) && !isTablet(u)).length;
  return { used, max, left: Math.max(0, max - used - Math.max(0, Math.floor(Number(sub.reservedSeats || 0)))) };
}

/** Added by email but has never signed in. */
export const isInvited = (u: User) => isActive(u) && Boolean(u.invitedAt) && !u.joinedAt;

/** The next free staff number in the company's own style: EMP-104 follows EMP-103. */
export function nextEmployeeId(users: User[]): string {
  const taken = users.filter((u) => !isTablet(u)).map((u) => (u.employeeId || '').trim()).filter((id) => !/^OWN/i.test(id)).flatMap((id) => {
    const m = id.match(/^(.*?)(\d{1,9})$/);
    return m ? [{ prefix: m[1], n: Number(m[2]), width: m[2].length }] : [];
  });
  if (!taken.length) return 'EMP-001';
  const uses = new Map<string, number>();
  for (const t of taken) uses.set(t.prefix, (uses.get(t.prefix) || 0) + 1);
  const prefix = Array.from(uses).sort((a, b) => b[1] - a[1])[0][0];
  const top = taken.filter((t) => t.prefix === prefix).sort((a, b) => b.n - a.n)[0];
  return `${prefix}${String(top.n + 1).padStart(top.width, '0')}`;
}

export const joinLink = (origin: string, companyId: string) => `${origin}/#/login?join=${encodeURIComponent(companyId.trim().toUpperCase())}`;

/** Plain words for what can go wrong, in both languages. */
export function inviteProblem(err: any): [string, string] {
  const code = String(err?.code || '');
  const text = String(err?.message || '');
  if (code === 'SEAT_LIMIT_REACHED' || /maximum number of active users/i.test(text)) return ['Your plan is full, so nobody was added. Choose a bigger plan, or suspend someone who has left.', 'اكتملت مقاعد باقتك، لذلك لم تتم الإضافة. اختر باقة أكبر أو علّق حساب من غادر.'];
  if (code === 'SUBSCRIPTION_INACTIVE' || code === 'SUBSCRIPTION_REQUIRED') return ['Your subscription is not active. Open Company, then the billing page, to fix it.', 'اشتراكك غير نشط. افتح "الشركة" ثم صفحة الفوترة لإصلاحه.'];
  if (code === 'EMAIL_EXISTS' || code === 'EMAIL_IN_USE' || /already registered/i.test(text)) return ['This email already has a TeamFlow account.', 'هذا البريد لديه حساب في TeamFlow بالفعل.'];
  if (code === 'INVALID_EMAIL') return ['Check the email address.', 'تحقق من البريد الإلكتروني.'];
  if (code === 'TOO_SOON') return ['An invite was just sent. Wait a minute before sending again.', 'أُرسلت الدعوة للتو. انتظر دقيقة قبل إعادة الإرسال.'];
  if (code === 'TOO_MANY') return ['This invite was sent 10 times. Check the email address with the person.', 'أُرسلت هذه الدعوة 10 مرات. تأكد من البريد مع الموظف.'];
  if (code === 'ALREADY_JOINED') return ['This person has already signed in, so no invite is needed.', 'سبق لهذا الموظف تسجيل الدخول، فلا حاجة إلى دعوة.'];
  return ['This did not work. Check your connection and try again.', 'لم ينجح ذلك. تحقق من الاتصال وحاول مرة أخرى.'];
}
