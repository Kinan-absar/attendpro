import type { BillingInterval, PlanId } from '../types.js';
import { getPlan } from './saasPlans.js';

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPlanName(planId: PlanId | 'internal', lang: 'en' | 'ar'): string {
  if (planId === 'internal') return lang === 'ar' ? 'خطة داخلية' : 'Internal Plan';
  const plan = getPlan(planId);
  return lang === 'ar' ? plan.nameAr : plan.nameEn;
}

function wrapEmailLayout(params: {
  lang: 'en' | 'ar';
  badge: string;
  title: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
}): string {
  const dir = params.lang === 'ar' ? 'rtl' : 'ltr';
  const align = params.lang === 'ar' ? 'right' : 'left';
  const safeCtaUrl = params.ctaUrl && /^https?:\/\//i.test(params.ctaUrl) ? escapeHtml(params.ctaUrl) : '';
  const ctaBlock =
    params.ctaLabel && safeCtaUrl
      ? `<p style="margin:24px 0 8px 0;">
           <a href="${safeCtaUrl}" style="display:inline-block;background:#142D4E;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:12px;">
             ${escapeHtml(params.ctaLabel)}
           </a>
         </p>`
      : '';

  return `<!DOCTYPE html>
<html lang="${params.lang}" dir="${dir}">
<body style="margin:0;padding:0;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background:#ffffff;border:1px solid #e2e8f0;border-radius:20px;overflow:hidden;">
          <tr>
            <td style="background:#142D4E;padding:22px 28px;text-align:${align};">
              <div style="color:#14B8A6;font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;">${escapeHtml(params.badge)}</div>
              <div style="color:#ffffff;font-size:20px;font-weight:800;margin-top:6px;">${params.lang === 'ar' ? 'تيم فلو | TeamFlow' : 'TeamFlow'}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;text-align:${align};font-size:14px;line-height:1.7;color:#334155;">
              <h1 style="margin:0 0 14px 0;font-size:20px;color:#0f172a;">${escapeHtml(params.title)}</h1>
              ${params.bodyHtml}
              ${ctaBlock}
              <p style="margin:24px 0 0 0;padding-top:16px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
                ${escapeHtml(params.footerNote || (params.lang === 'ar' ? 'هذه رسالة تلقائية من منصة تيم فلو.' : 'This is an automated message from TeamFlow.'))}
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export function renderWelcomeActivationEmail(params: {
  lang: 'en' | 'ar';
  ownerName: string;
  companyName: string;
  companyId: string;
  planId: PlanId;
  billingInterval: BillingInterval | 'free';
  maxActiveUsers: number;
  loginUrl: string;
  passwordSetupLink?: string | null;
}): RenderedEmail {
  const isAr = params.lang === 'ar';
  const isFree = params.planId === 'free' || params.billingInterval === 'free';
  const planName = formatPlanName(params.planId, params.lang);
  const intervalLabel = isFree
    ? isAr ? 'مجانية دائمة' : 'Free Forever'
    : params.billingInterval === 'yearly'
      ? isAr ? 'سنوي' : 'Yearly'
      : isAr ? 'شهري' : 'Monthly';

  const setupLineHtml = params.passwordSetupLink
    ? isAr
      ? `<p>لإنشاء كلمة المرور الآمنة لحسابك، استخدم رابط الإعداد الآمن التالي (لن نرسل كلمات مرور نصية عبر البريد أبداً):</p>
         <p><a href="${escapeHtml(params.passwordSetupLink)}" style="color:#0f766e;font-weight:700;">تعيين كلمة المرور وتفعيل الحساب</a></p>`
      : `<p>To set your secure password, use the link below (we never send plaintext passwords by email):</p>
         <p><a href="${escapeHtml(params.passwordSetupLink)}" style="color:#0f766e;font-weight:700;">Set Your Password &amp; Activate Account</a></p>`
    : isAr
      ? `<p>يمكنك تسجيل الدخول مباشرة باستخدام حسابك الحالي ورمز الشركة أدناه.</p>`
      : `<p>You can sign in directly using your existing account credentials and the Company ID below.</p>`;

  const bodyHtml = isAr
    ? `<p>مرحباً ${escapeHtml(params.ownerName)}،</p>
       <p>تم تفعيل مساحة عمل شركتك <strong>${escapeHtml(params.companyName)}</strong> بنجاح على منصة تيم فلو.</p>
       <table role="presentation" width="100%" cellspacing="0" cellpadding="8" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;margin:16px 0;font-size:13px;">
         <tr><td><strong>رمز الشركة (Company ID):</strong></td><td style="font-family:monospace;font-weight:700;color:#142D4E;">${escapeHtml(params.companyId)}</td></tr>
         <tr><td><strong>الباقة:</strong></td><td>${escapeHtml(planName)} (${escapeHtml(intervalLabel)})</td></tr>
         <tr><td><strong>الحد الأقصى للمستخدمين النشطين:</strong></td><td>${params.maxActiveUsers}</td></tr>
       </table>
       ${setupLineHtml}`
    : `<p>Hello ${escapeHtml(params.ownerName)},</p>
       <p>Your company workspace <strong>${escapeHtml(params.companyName)}</strong> is now active on TeamFlow.</p>
       <table role="presentation" width="100%" cellspacing="0" cellpadding="8" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;margin:16px 0;font-size:13px;">
         <tr><td><strong>Company ID:</strong></td><td style="font-family:monospace;font-weight:700;color:#142D4E;">${escapeHtml(params.companyId)}</td></tr>
         <tr><td><strong>Plan:</strong></td><td>${escapeHtml(planName)} (${escapeHtml(intervalLabel)})</td></tr>
         <tr><td><strong>Active User Limit:</strong></td><td>${params.maxActiveUsers} users</td></tr>
       </table>
       ${setupLineHtml}`;

  const subject = isAr
    ? `مرحباً بك في تيم فلو — تم تفعيل ${params.companyName}`
    : `Welcome to TeamFlow — ${params.companyName} is ready`;

  const text = isAr
    ? `مرحباً ${params.ownerName}، تم تفعيل مساحة عمل ${params.companyName}. رمز الشركة: ${params.companyId}. الباقة: ${planName} (${intervalLabel}) حتى ${params.maxActiveUsers} مستخدم. ${params.passwordSetupLink ? `تعيين كلمة المرور: ${params.passwordSetupLink}` : ''} تسجيل الدخول: ${params.loginUrl}`
    : `Hello ${params.ownerName}, your workspace ${params.companyName} is active. Company ID: ${params.companyId}. Plan: ${planName} (${intervalLabel}), up to ${params.maxActiveUsers} active users. ${params.passwordSetupLink ? `Set your password: ${params.passwordSetupLink}` : ''} Login: ${params.loginUrl}`;

  return {
    subject,
    html: wrapEmailLayout({
      lang: params.lang,
      badge: isAr ? 'تفعيل الحساب' : 'Workspace Activated',
      title: isAr ? 'مساحة عمل شركتك جاهزة' : 'Your workspace is ready',
      bodyHtml,
      ctaLabel: isAr ? 'تسجيل الدخول إلى تيم فلو' : 'Sign In to TeamFlow',
      ctaUrl: params.loginUrl,
    }),
    text,
  };
}

export function renderBillingLifecycleEmail(params: {
  lang: 'en' | 'ar';
  event:
    | 'subscription_confirmed'
    | 'renewal_upcoming'
    | 'payment_failed'
    | 'subscription_cancelled'
    | 'plan_changed'
    | 'subscription_expired';
  companyName: string;
  planId: PlanId | 'internal';
  billingInterval: BillingInterval | 'free' | 'internal';
  amountUsd?: number;
  paidThrough?: string | null;
  gracePeriodEnd?: string | null;
  billingUrl: string;
}): RenderedEmail {
  const isAr = params.lang === 'ar';
  const planName = formatPlanName(params.planId, params.lang);
  const formattedDate = params.paidThrough ? params.paidThrough.slice(0, 10) : '';
  const formattedGrace = params.gracePeriodEnd ? params.gracePeriodEnd.slice(0, 10) : '';

  let badge = isAr ? 'إشعار الفوترة' : 'Billing Update';
  let title = '';
  let body = '';
  let subject = '';

  switch (params.event) {
    case 'subscription_confirmed':
      subject = isAr ? `تم تأكيد اشتراك ${params.companyName}` : `Subscription confirmed for ${params.companyName}`;
      title = isAr ? 'تم تأكيد الدفع بنجاح' : 'Payment & subscription confirmed';
      body = isAr
        ? `<p>شكراً لاشتراككم في باقة <strong>${escapeHtml(planName)}</strong> لشركة <strong>${escapeHtml(params.companyName)}</strong>.</p>${params.amountUsd ? `<p>المبلغ المدفوع: <strong>$${params.amountUsd.toFixed(2)} USD</strong></p>` : ''}${formattedDate ? `<p>تاريخ التجديد القادم: <strong>${escapeHtml(formattedDate)}</strong></p>` : ''}`
        : `<p>Your <strong>${escapeHtml(planName)}</strong> subscription for <strong>${escapeHtml(params.companyName)}</strong> is active.</p>${params.amountUsd ? `<p>Amount paid: <strong>$${params.amountUsd.toFixed(2)} USD</strong></p>` : ''}${formattedDate ? `<p>Next billing date: <strong>${escapeHtml(formattedDate)}</strong></p>` : ''}`;
      break;
    case 'renewal_upcoming':
      subject = isAr ? `تذكير بتجديد اشتراك ${params.companyName}` : `Upcoming renewal for ${params.companyName}`;
      title = isAr ? 'موعد التجديد يقترب' : 'Your subscription renews soon';
      body = isAr
        ? `<p>سيتم تجديد باقة <strong>${escapeHtml(planName)}</strong> لشركة <strong>${escapeHtml(params.companyName)}</strong>${formattedDate ? ` بتاريخ <strong>${escapeHtml(formattedDate)}</strong>` : ''}.</p>`
        : `<p>Your <strong>${escapeHtml(planName)}</strong> plan for <strong>${escapeHtml(params.companyName)}</strong> is scheduled to renew${formattedDate ? ` on <strong>${escapeHtml(formattedDate)}</strong>` : ''}.</p>`;
      break;
    case 'payment_failed':
      badge = isAr ? 'تنبيه دفع' : 'Payment Attention';
      subject = isAr ? `فشل دفعة اشتراك ${params.companyName}` : `Action required: Payment failed for ${params.companyName}`;
      title = isAr ? 'لم نتمكن من إتمام الدفع' : 'We could not process your payment';
      body = isAr
        ? `<p>فشلت عملية الدفع المتكرر لاشتراك شركة <strong>${escapeHtml(params.companyName)}</strong>.</p>${formattedGrace ? `<p>تم تفعيل فترة سماح حتى <strong>${escapeHtml(formattedGrace)}</strong> لتجنب توقف الخدمة.</p>` : ''}<p>يرجى تحديث وسيلة الدفع في PayPal.</p>`
        : `<p>A recurring payment failed for <strong>${escapeHtml(params.companyName)}</strong>.</p>${formattedGrace ? `<p>A grace period is active until <strong>${escapeHtml(formattedGrace)}</strong> so your team is not disrupted.</p>` : ''}<p>Please review your PayPal billing method to keep your workspace active.</p>`;
      break;
    case 'subscription_cancelled':
      subject = isAr ? `تم إلغاء تجديد اشتراك ${params.companyName}` : `Subscription cancelled for ${params.companyName}`;
      title = isAr ? 'تم إلغاء التجديد التلقائي' : 'Auto-renewal has been cancelled';
      body = isAr
        ? `<p>تم إلغاء اشتراك شركة <strong>${escapeHtml(params.companyName)}</strong>.</p>${formattedDate ? `<p>سيظل الوصول المدفوع متاحاً حتى <strong>${escapeHtml(formattedDate)}</strong>. بياناتكم محفوظة ولن يتم حذفها.</p>` : ''}`
        : `<p>Your subscription for <strong>${escapeHtml(params.companyName)}</strong> has been cancelled.</p>${formattedDate ? `<p>Paid access remains active through <strong>${escapeHtml(formattedDate)}</strong>. Your company data stays safely preserved.</p>` : ''}`;
      break;
    case 'plan_changed':
      subject = isAr ? `تم تحديث باقة ${params.companyName}` : `Plan updated for ${params.companyName}`;
      title = isAr ? 'تم تحديث باقتك' : 'Your plan has been updated';
      body = isAr
        ? `<p>تم تحديث اشتراك شركة <strong>${escapeHtml(params.companyName)}</strong> إلى باقة <strong>${escapeHtml(planName)}</strong>.</p>`
        : `<p>Your workspace <strong>${escapeHtml(params.companyName)}</strong> is now on the <strong>${escapeHtml(planName)}</strong> plan.</p>`;
      break;
    case 'subscription_expired':
      badge = isAr ? 'انتهاء الاشتراك' : 'Subscription Expired';
      subject = isAr ? `انتهى اشتراك ${params.companyName}` : `Subscription expired for ${params.companyName}`;
      title = isAr ? 'انتهت صلاحية الاشتراك' : 'Your subscription has expired';
      body = isAr
        ? `<p>انتهى اشتراك شركة <strong>${escapeHtml(params.companyName)}</strong>. بياناتكم محفوظة للقراءة فقط ويمكنكم إعادة التفعيل في أي وقت من لوحة الفوترة.</p>`
        : `<p>The subscription for <strong>${escapeHtml(params.companyName)}</strong> has expired. Your records remain safely readable, and you can reactivate anytime from your billing dashboard.</p>`;
      break;
  }

  return {
    subject,
    html: wrapEmailLayout({
      lang: params.lang,
      badge,
      title,
      bodyHtml: body,
      ctaLabel: isAr ? 'إدارة الفوترة والاشتراك' : 'Manage Billing',
      ctaUrl: params.billingUrl,
    }),
    text: `${title} - ${params.companyName} (${planName}). ${params.billingUrl}`,
  };
}
