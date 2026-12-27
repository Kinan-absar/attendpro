/** The public Terms and Privacy pages. Both languages sit side by side; change them together. */
export const LEGAL_UPDATED = '2026-12-27';
export const LEGAL_EMAIL = 'teamflowapp.notify@gmail.com';

interface LegalSection { en: string; ar: string; bodyEn: string[]; bodyAr: string[] }
interface LegalPage { titleEn: string; titleAr: string; introEn: string; introAr: string; sections: LegalSection[] }

export const LEGAL: Record<'terms' | 'privacy', LegalPage> = {
  terms: {
    titleEn: 'Terms of Service',
    titleAr: 'شروط الاستخدام',
    introEn: 'These terms apply to every company and person that uses TeamFlow. By creating a company or signing in, you accept them.',
    introAr: 'تسري هذه الشروط على كل شركة وكل شخص يستخدم TeamFlow. بإنشاء شركة أو تسجيل الدخول فإنك توافق عليها.',
    sections: [
      {
        en: 'What TeamFlow does', ar: 'ما الذي يقدمه TeamFlow',
        bodyEn: ['TeamFlow is an online service for attendance, shifts, requests, approvals and payroll preparation. It works out figures from the information your company enters. It does not pay salaries and does not give legal, tax or accounting advice.'],
        bodyAr: ['TeamFlow خدمة إلكترونية للحضور والورديات والطلبات والاعتمادات وتجهيز الرواتب. تُحسب الأرقام من المعلومات التي تدخلها شركتك. لا يدفع TeamFlow الرواتب ولا يقدم استشارات قانونية أو ضريبية أو محاسبية.'],
      },
      {
        en: 'Your account', ar: 'حسابك',
        bodyEn: ['Give correct details when you register, and keep your password private. The person who creates a company must be allowed to act for it.', 'Company admins decide who can join, what each person can see and when access ends. The company is responsible for what its users do in TeamFlow.'],
        bodyAr: ['قدّم بيانات صحيحة عند التسجيل، وحافظ على سرية كلمة المرور. يجب أن يكون من ينشئ الشركة مخوّلاً بالتصرف نيابة عنها.', 'يحدد مديرو الشركة من ينضم إليها وما يراه كل شخص ومتى ينتهي وصوله. والشركة مسؤولة عن استخدام أفرادها لـ TeamFlow.'],
      },
      {
        en: 'Plans and users', ar: 'الباقات والمستخدمون',
        bodyEn: ['The Free plan costs nothing and covers up to 5 active users. Paid plans have higher limits, shown on the pricing page. Admins and employees both count. Disabled accounts do not.'],
        bodyAr: ['الباقة المجانية بلا تكلفة وتشمل حتى 5 مستخدمين نشطين. للباقات المدفوعة حدود أعلى موضحة في صفحة الأسعار. يُحتسب المديرون والموظفون معاً، ولا تُحتسب الحسابات المعطّلة.'],
      },
      {
        en: 'Payment and renewal', ar: 'الدفع والتجديد',
        bodyEn: ['Paid plans are charged in US dollars through PayPal, monthly or yearly, and renew automatically until you cancel.', 'If a renewal payment fails, your company normally keeps access for 7 days so you can fix it. After that, access may be suspended until payment is made.', 'If we change the price of your plan, we will email the company owner at least 30 days before the new price applies.'],
        bodyAr: ['تُدفع الباقات المدفوعة بالدولار الأمريكي عبر PayPal شهرياً أو سنوياً، وتتجدد تلقائياً حتى تلغيها.', 'إذا فشلت دفعة التجديد، تحتفظ شركتك عادةً بالوصول لمدة 7 أيام لمعالجة الأمر. بعد ذلك قد يُوقف الوصول حتى يتم الدفع.', 'إذا غيّرنا سعر باقتك، فسنرسل بريداً إلى مالك الشركة قبل 30 يوماً على الأقل من تطبيق السعر الجديد.'],
      },
      {
        en: 'Cancelling and refunds', ar: 'الإلغاء واسترداد المبالغ',
        bodyEn: ['The company owner can cancel at any time from the Billing page. Renewal stops, and access continues until the end of the period already paid for.', 'Yearly plans: if you change your mind, email us within 14 days of your first yearly payment and we will refund it in full and end the paid plan. Later yearly payments and part-used years are not refunded.', 'Monthly plans: payments are not refunded, but you can cancel before the next one.', 'On any plan, we refund a charge made by mistake and any refund the law requires. If you think a charge is wrong, email us.'],
        bodyAr: ['يمكن لمالك الشركة الإلغاء في أي وقت من صفحة الفوترة. يتوقف التجديد ويستمر الوصول حتى نهاية الفترة المدفوعة.', 'الباقات السنوية: إذا غيّرت رأيك فراسلنا خلال 14 يوماً من أول دفعة سنوية، وسنرد المبلغ كاملاً وننهي الباقة المدفوعة. لا تُرد الدفعات السنوية اللاحقة ولا السنوات المستخدمة جزئياً.', 'الباقات الشهرية: لا تُرد الدفعات، ويمكنك الإلغاء قبل الدفعة التالية.', 'في جميع الباقات، نرد أي مبلغ خُصم بالخطأ وأي مبلغ يوجب القانون رده. إذا رأيت أن خصماً غير صحيح فراسلنا.'],
      },
      {
        en: 'Your company’s data', ar: 'بيانات شركتك',
        bodyEn: ['Your company’s data belongs to your company. We use it only to run, protect and support the service.', 'Your company must have the right to enter its employees’ details, and must tell employees how their attendance and location are recorded.', 'Cancelling does not delete your records. The company owner can ask us by email to delete them.'],
        bodyAr: ['بيانات شركتك ملك لشركتك. لا نستخدمها إلا لتشغيل الخدمة وحمايتها ودعمها.', 'يجب أن يكون لشركتك الحق في إدخال بيانات موظفيها، وأن تخبرهم بكيفية تسجيل حضورهم ومواقعهم.', 'الإلغاء لا يحذف سجلاتك. يمكن لمالك الشركة أن يطلب منا حذفها عبر البريد الإلكتروني.'],
      },
      {
        en: 'Check before you pay salaries', ar: 'راجع قبل صرف الرواتب',
        bodyEn: ['Phone location and entered times can be wrong. Your company must review hours, deductions and payroll figures before using them, and must follow the labour law that applies to it.'],
        bodyAr: ['قد يخطئ موقع الهاتف أو الأوقات المدخلة. على شركتك مراجعة الساعات والخصومات وأرقام الرواتب قبل استخدامها، والالتزام بنظام العمل الساري عليها.'],
      },
      {
        en: 'What is not allowed', ar: 'ما لا يُسمح به',
        bodyEn: ['Do not break the law with TeamFlow, try to see another company’s data, record false attendance, upload harmful files, or disrupt the service. We may suspend an account that does this.'],
        bodyAr: ['لا تستخدم TeamFlow لمخالفة القانون، ولا تحاول الاطلاع على بيانات شركة أخرى، ولا تسجل حضوراً غير صحيح، ولا ترفع ملفات ضارة، ولا تعطل الخدمة. يحق لنا إيقاف أي حساب يفعل ذلك.'],
      },
      {
        en: 'Availability and responsibility', ar: 'توفر الخدمة والمسؤولية',
        bodyEn: ['We work to keep TeamFlow running, but we cannot promise that it will never stop or contain an error. Keep your own copies of important reports.', 'As far as the law allows, we are not responsible for indirect losses such as lost profit, and our total responsibility is limited to what your company paid for TeamFlow in the 12 months before the problem. Nothing here removes rights that the law does not allow to be removed.'],
        bodyAr: ['نعمل على إبقاء TeamFlow متاحاً، لكن لا يمكننا أن نعد بأنه لن يتوقف أو لن يحتوي على خطأ. احتفظ بنسخك الخاصة من التقارير المهمة.', 'في حدود ما يسمح به القانون، لا نتحمل الخسائر غير المباشرة مثل فوات الربح، ويقتصر إجمالي مسؤوليتنا على ما دفعته شركتك مقابل TeamFlow خلال 12 شهراً قبل المشكلة. لا يلغي هذا أي حق لا يسمح القانون بإلغائه.'],
      },
      {
        en: 'Changes to these terms', ar: 'تغيير هذه الشروط',
        bodyEn: ['We may update these terms. The date at the top shows the latest version. We will email company owners before an important change applies.'],
        bodyAr: ['قد نحدّث هذه الشروط، ويوضح التاريخ في الأعلى آخر نسخة. سنرسل بريداً إلى مالكي الشركات قبل تطبيق أي تغيير مهم.'],
      },
    ],
  },
  privacy: {
    titleEn: 'Privacy Policy',
    titleAr: 'سياسة الخصوصية',
    introEn: 'This page explains what TeamFlow records, why, and who can see it.',
    introAr: 'توضح هذه الصفحة ما يسجله TeamFlow ولماذا ومن يمكنه الاطلاع عليه.',
    sections: [
      {
        en: 'Who is responsible', ar: 'من المسؤول',
        bodyEn: ['Your employer decides which employee details go into TeamFlow and how they are used. We keep and process them on the employer’s behalf. For the company owner’s own account and billing details, TeamFlow is responsible.'],
        bodyAr: ['صاحب العمل هو من يقرر بيانات الموظفين التي تدخل إلى TeamFlow وكيف تُستخدم، ونحن نحفظها ونعالجها نيابة عنه. أما بيانات حساب مالك الشركة وفوترته فالمسؤول عنها TeamFlow.'],
      },
      {
        en: 'What we record', ar: 'ما الذي نسجله',
        bodyEn: ['Account: name, email, company, job details and phone number if entered. Passwords are handled by Google Firebase, and we cannot read them.', 'Work: clock-in and clock-out times, shifts, leave, requests, attached files, approvals and checklists.', 'Pay, if the company enters it: salary, allowances, deductions, ID or Iqama number and bank details.', 'Documents, if the company uses these tools: the expiry dates of IDs, contracts and licences, and the letters it issues.', 'Billing: plan, payment dates, amounts and PayPal reference. We never receive your card number or PayPal password.'],
        bodyAr: ['الحساب: الاسم والبريد الإلكتروني والشركة وبيانات الوظيفة ورقم الهاتف إن أُدخل. تتولى خدمة Google Firebase كلمات المرور ولا يمكننا قراءتها.', 'العمل: أوقات الحضور والانصراف والورديات والإجازات والطلبات والملفات المرفقة والاعتمادات وقوائم المهام.', 'الراتب، إن أدخلته الشركة: الراتب والبدلات والخصومات ورقم الهوية أو الإقامة وبيانات البنك.', 'الوثائق، إن استخدمت الشركة هذه الأدوات: تواريخ انتهاء الهويات والعقود والرخص، والخطابات التي تصدرها.', 'الفوترة: الباقة وتواريخ الدفع والمبالغ ومرجع PayPal. لا يصلنا رقم بطاقتك ولا كلمة مرور PayPal.'],
      },
      {
        en: 'Location', ar: 'الموقع',
        bodyEn: ['TeamFlow asks for your phone’s location to check whether you are at your work site. Your position can be saved when you clock in and out.', 'While you are on shift and the app is open, it can also record whether you are inside or outside the work area. TeamFlow does not follow your location when the app is closed. You can turn location off in your phone, but your company may need it for clocking in.'],
        bodyAr: ['يطلب TeamFlow موقع هاتفك للتحقق من وجودك في موقع العمل. وقد يُحفظ موقعك عند تسجيل الحضور والانصراف.', 'أثناء ورديتك والتطبيق مفتوح، قد يسجل أيضاً ما إذا كنت داخل نطاق العمل أو خارجه. لا يتابع TeamFlow موقعك عندما يكون التطبيق مغلقاً. يمكنك إيقاف الموقع من هاتفك، لكن شركتك قد تشترطه لتسجيل الحضور.'],
      },
      {
        en: 'Why we use it', ar: 'لماذا نستخدمها',
        bodyEn: ['To run the service, prepare reports and pay figures, send the notifications and emails it needs, take payment, give support and prevent misuse. We do not sell personal data or use it for advertising.'],
        bodyAr: ['لتشغيل الخدمة، وتجهيز التقارير وأرقام الرواتب، وإرسال الإشعارات والرسائل اللازمة، وتحصيل المدفوعات، وتقديم الدعم، ومنع إساءة الاستخدام. لا نبيع البيانات الشخصية ولا نستخدمها للإعلانات.'],
      },
      {
        en: 'Who can see it', ar: 'من يمكنه الاطلاع عليها',
        bodyEn: ['Each company’s data is kept separate from other companies. Inside a company, employees see their own records, and managers and admins see what their role allows. Pay and bank details have stricter access.', 'The operator of TeamFlow can see company names, owner emails, plans and user numbers, and may open other data only to give support, fix a problem or meet a legal duty.'],
        bodyAr: ['تُفصل بيانات كل شركة عن الشركات الأخرى. وداخل الشركة يرى الموظف سجلاته، ويرى المديرون ما تسمح به أدوارهم. أما بيانات الراتب والبنك فالوصول إليها أكثر تقييداً.', 'يمكن لمشغّل TeamFlow رؤية أسماء الشركات وبريد المالكين والباقات وأعداد المستخدمين، ولا يفتح بيانات أخرى إلا لتقديم الدعم أو إصلاح مشكلة أو الوفاء بواجب قانوني.'],
      },
      {
        en: 'Services that help us', ar: 'الخدمات التي تساعدنا',
        bodyEn: ['Google Firebase stores accounts and data. Vercel runs the website. PayPal takes payments. Email and phone notification providers deliver messages. An avatar service may receive a name to draw a profile picture with initials.', 'These services may process data in other countries.'],
        bodyAr: ['تحفظ Google Firebase الحسابات والبيانات، وتشغّل Vercel الموقع، ويحصّل PayPal المدفوعات، ويوصل مزودو البريد وإشعارات الهاتف الرسائل. وقد يصل الاسم إلى خدمة صور رمزية لرسم صورة بالأحرف الأولى.', 'قد تعالج هذه الخدمات البيانات في دول أخرى.'],
      },
      {
        en: 'On your device', ar: 'على جهازك',
        bodyEn: ['TeamFlow keeps small items on your device to keep you signed in, remember your language and open faster. We do not use advertising cookies.'],
        bodyAr: ['يحفظ TeamFlow عناصر صغيرة على جهازك لإبقائك مسجلاً وتذكر لغتك وفتح التطبيق أسرع. لا نستخدم ملفات تعريف ارتباط إعلانية.'],
      },
      {
        en: 'How long we keep it', ar: 'مدة الاحتفاظ',
        bodyEn: ['We keep a company’s records while it uses TeamFlow, and after it cancels, so it can return. When the company owner asks us by email to delete them, we will do so within 30 days, except for payment records or anything else the law requires us to keep.'],
        bodyAr: ['نحتفظ بسجلات الشركة ما دامت تستخدم TeamFlow، وبعد الإلغاء كي تتمكن من العودة. عندما يطلب مالك الشركة حذفها عبر البريد الإلكتروني، ننفذ ذلك خلال 30 يوماً، باستثناء سجلات الدفع أو ما يلزمنا القانون بالاحتفاظ به.'],
      },
      {
        en: 'Your choices', ar: 'خياراتك',
        bodyEn: ['Employees should ask their company admin first to see, correct or delete their details. Company owners can email us. We may need to confirm who you are. Your local law may give you more rights, and this page does not limit them.'],
        bodyAr: ['على الموظف أن يطلب من مدير شركته أولاً الاطلاع على بياناته أو تصحيحها أو حذفها، ويمكن لمالك الشركة مراسلتنا. قد نحتاج إلى التحقق من هويتك. وقد يمنحك قانون بلدك حقوقاً أكثر، ولا تحد هذه الصفحة منها.'],
      },
      {
        en: 'Keeping it safe', ar: 'حماية البيانات',
        bodyEn: ['Connections are encrypted, and access rules separate each company and role. No online service is completely secure. If a breach affects your company’s data, we will tell the company owner without undue delay.'],
        bodyAr: ['الاتصالات مشفّرة، وتفصل قواعد الوصول بين كل شركة ودور. لا توجد خدمة إلكترونية آمنة تماماً. إذا أثّر اختراق على بيانات شركتك، فسنبلغ مالك الشركة دون تأخير غير مبرر.'],
      },
      {
        en: 'Changes to this policy', ar: 'تغيير هذه السياسة',
        bodyEn: ['The date at the top shows the latest version. We will email company owners before an important change applies.'],
        bodyAr: ['يوضح التاريخ في الأعلى آخر نسخة. سنرسل بريداً إلى مالكي الشركات قبل تطبيق أي تغيير مهم.'],
      },
    ],
  },
};
