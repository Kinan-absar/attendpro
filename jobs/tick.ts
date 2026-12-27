import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import nodemailer from 'nodemailer';
import { sendNotification, setVapidDetails } from 'web-push';
import type { AttendanceRecord, Holiday, RotaShift, ShiftSchedule, User, WorkplaceSettings } from '../types.js';
import { hasWorkplaceFeatures } from '../utils/companyAccess.js';
import { getPlan } from '../utils/saasPlans.js';
import { escapeHtml } from '../utils/notificationEngine.js';
import { addDays, dayPresence, plannedShifts, shiftForCheckIn, summariseDay, toYmd, type DaySummary } from '../utils/workday.js';

type Lang = 'en' | 'ar';
export interface TickDeps {
  db: Firestore;
  now: Date;
  appUrl: string;
  /** Who runs TeamFlow itself. They hear about new companies. */
  owner?: { email?: string; uids?: string[] };
  sendEmail: (to: string, mail: { subject: string; html: string; text: string }) => Promise<void>;
  sendPush: (sub: { endpoint: string; p256dh: string; auth: string }, payload: string) => Promise<void>;
}

const MINUTE = 60_000;

/** The clock on the wall in that time zone, as a plain Date. Compare it only with other wall times. */
export function toWall(date: Date, timeZone: string): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    }).formatToParts(date).map((p) => [p.type, Number(p.value)])
  );
  return new Date(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

export function summaryText(s: DaySummary, lang: Lang): string {
  const parts =
    lang === 'ar'
      ? [`حضر ${s.arrived} من ${s.expected}`, `متأخرون: ${s.late.length}`, `لم يحضروا: ${s.notIn.length}`, `في إجازة: ${s.onLeave.length}`, `بانتظار الاعتماد: ${s.approvalsWaiting}`]
      : [`${s.arrived} of ${s.expected} in`, `${s.late.length} late`, `${s.notIn.length} not in`, `${s.onLeave.length} on leave`, `${s.approvalsWaiting} approvals waiting`];
  return parts.join(lang === 'ar' ? '، ' : ', ');
}

export function summaryEmail(s: DaySummary, company: string, day: string, lang: Lang, appUrl: string) {
  const ar = lang === 'ar';
  const date = new Date(`${day}T12:00:00Z`).toLocaleDateString(ar ? 'ar-u-ca-gregory-nu-latn' : 'en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC',
  });
  const groups: [string, string[]][] = [
    [ar ? 'متأخرون' : 'Late', s.late.map((l) => (ar ? `${l.name}، ${l.minutes} دقيقة` : `${l.name}, ${l.minutes} min`))],
    [ar ? 'لم يحضروا بعد' : 'Not in yet', s.notIn],
    [ar ? 'في إجازة' : 'On leave', s.onLeave],
  ];
  const waiting: [string, number, string][] = [
    [ar ? 'طلبات بانتظار الاعتماد' : 'Approvals waiting', s.approvalsWaiting, '/#/requests'],
    [ar ? 'أوقات تحتاج مراجعة' : 'Shift times to check', s.shiftsToReview, '/#/admin/fixes'],
  ];
  const headline = ar ? `حضر ${s.arrived} من ${s.expected}` : `${s.arrived} of ${s.expected} are in`;
  const list = (names: string[]) =>
    names.slice(0, 25).map((n) => `<div style="padding:7px 0;border-top:1px solid #e8e0d7">${escapeHtml(n)}</div>`).join('') +
    (names.length > 25 ? `<div style="padding:7px 0;color:#415166">+${names.length - 25}</div>` : '');
  const html = `<!doctype html><html lang="${lang}" dir="${ar ? 'rtl' : 'ltr'}"><body style="margin:0;background:#ffe9d6;font-family:'IBM Plex Sans Arabic',Tahoma,Arial,sans-serif;color:#0d213b">
<div style="max-width:560px;margin:0 auto;padding:28px 16px">
<div style="background:#0d213b;color:#fff;border-radius:24px;padding:28px">
<div style="color:#ffd0a6;font-size:15px">${escapeHtml(company)} · ${escapeHtml(date)}</div>
<div style="font-size:32px;font-weight:700;line-height:1.25;margin-top:8px">${headline}</div></div>
<div style="background:#fff;border-radius:24px;padding:20px 28px 28px;margin-top:12px;font-size:16px">
${groups.filter(([, n]) => n.length).map(([title, n]) => `<div style="margin-top:16px"><strong>${title} (${n.length})</strong><div style="margin-top:6px">${list(n)}</div></div>`).join('') || `<div style="margin-top:16px">${ar ? 'لا يوجد متأخرون ولا غائبون.' : 'Nobody is late or missing.'}</div>`}
${waiting.filter(([, n]) => n > 0).map(([title, n, link]) => `<div style="margin-top:18px"><a href="${appUrl}${link}" style="color:#0f766e;font-weight:700">${title}: ${n}</a></div>`).join('')}
<a href="${appUrl}/" style="display:inline-block;margin-top:24px;background:#ff6b4a;color:#0d213b;text-decoration:none;font-weight:700;padding:14px 26px;border-radius:99px">${ar ? 'فتح TeamFlow' : 'Open TeamFlow'}</a>
</div></div></body></html>`;
  const text = [headline, ...groups.filter(([, n]) => n.length).map(([t, n]) => `${t}: ${n.join(ar ? '، ' : ', ')}`), ...waiting.map(([t, n]) => `${t}: ${n}`), appUrl].join('\n');
  return { subject: `${company}: ${summaryText(s, lang)}`, html, text };
}

async function claim(db: Firestore, id: string, now: Date): Promise<boolean> {
  try {
    await db.collection('job_log').doc(id).create({ at: now });
    return true;
  } catch (err: any) {
    if (err?.code === 6) return false; // already sent
    throw err;
  }
}

async function runCompany(settings: WorkplaceSettings, leadMinutes: number, deps: TickDeps) {
  const { db, now, appUrl } = deps;
  const cid = settings.companyId;
  const result = { summaries: 0, reminders: 0 };
  if (!hasWorkplaceFeatures(cid)) return result;
  const wall = toWall(now, settings.timezone || 'Asia/Riyadh');
  const day = toYmd(wall);
  const yesterday = addDays(day, -1);
  const of = (name: string) => db.collection(name).where('companyId', '==', cid);

  const wants = Object.entries(settings.summaryTo || {}).filter(([, w]) => w.email || w.push);
  const hour = wall.getHours();
  // Up to two hours late is still useful; later than that, wait for tomorrow
  const summaryDue = wants.length > 0 && hour >= settings.summaryHour && hour <= settings.summaryHour + 2;
  const reminding = (await of('users').where('remindersOn', '==', true).get()).docs;
  if (!summaryDue && reminding.length === 0) return result;

  const sub = (await db.collection('subscriptions').doc(cid).get()).data();
  if (sub && ['suspended', 'expired'].includes(sub.status)) return result;

  const [usersSnap, shiftsSnap, holidaySnap, todaySnap, openSnap, ...rotaSnaps] = await Promise.all([
    of('users').get(), of('shifts').get(), of('holidays').get(),
    of('attendance').where('day', '==', day).get(),
    of('attendance').where('checkOut', '==', null).get(),
    ...[yesterday, day].map((d) => of('rota_shifts').where('status', '==', 'published').where('day', '==', d).get()),
  ]);
  const docs = <T>(snap: { docs: any[] }) => snap.docs.map((d) => ({ ...d.data(), id: d.id }) as T);
  const users = docs<User>(usersSnap);
  const schedules = docs<ShiftSchedule>(shiftsSnap);
  const holidays = docs<Holiday>(holidaySnap);
  const rota = rotaSnaps.flatMap((s) => docs<RotaShift>(s));
  const wallDate = (v: any) => (v?.toDate ? toWall(v.toDate(), settings.timezone) : undefined);
  const attendance = Array.from(
    new Map([...docs<any>(todaySnap), ...docs<any>(openSnap)].map((r) => [r.id, { ...r, checkIn: wallDate(r.checkIn), checkOut: wallDate(r.checkOut) } as AttendanceRecord])).values()
  ).filter((r) => r.checkIn);

  const push = async (uid: string, title: string, body: string, tag: string, link: string) => {
    const subs = await db.collection('push_subscriptions').where('userId', '==', uid).get();
    const payload = JSON.stringify({ title, body, tag, url: `/#${link}` });
    let sent = 0;
    for (const d of subs.docs) {
      const s = d.data() as any;
      if (s.companyId !== cid || s.enabled === false) continue;
      try {
        await deps.sendPush({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, payload);
        sent++;
      } catch (err: any) {
        if ([404, 410].includes(Number(err?.statusCode))) await d.ref.delete().catch(() => {});
        else console.warn('[Tick] Phone alert failed:', err?.statusCode || err?.message);
      }
    }
    return sent;
  };

  if (summaryDue && (await claim(db, `${cid}_summary_${day}`, now))) {
    const [privateSnap, leaveSnap, reviewCount, empCount, matCount, company] = await Promise.all([
      of('employee_private').where('isOnLeave', '==', true).get(),
      of('employee_requests').where('requestType', '==', 'leave').where('status', '==', 'approved').get(),
      of('attendance').where('needsReview', '==', true).count().get(),
      of('employee_requests').where('status', '==', 'pending').count().get(),
      of('material_requests').where('status', '==', 'pending').count().get(),
      db.collection('companies').doc(cid).get(),
    ]);
    const onLeave = new Map(privateSnap.docs.map((d) => [d.id, d.data()]));
    const summary = summariseDay(
      dayPresence({
        day, now: wall, attendance, schedules, rota, holidays,
        users: users.map((u) => ({ ...u, ...(onLeave.get(u.id) || {}), id: u.id })),
        leaves: leaveSnap.docs.map((d) => d.data()).map((r) => ({ userId: r.requesterId, startDate: r.startDate || '', endDate: r.endDate || '' })),
      }),
      empCount.data().count + matCount.data().count,
      reviewCount.data().count
    );
    const companyName = company.data()?.name || cid;
    for (const [uid, want] of wants) {
      const person = users.find((u) => u.id === uid);
      // Only people who still run this company get its numbers
      if (!person || person.disabled || person.role !== 'admin') continue;
      try {
        if (want.email && person.email) await deps.sendEmail(person.email, summaryEmail(summary, companyName, day, want.lang, appUrl));
        if (want.push) await push(uid, want.lang === 'ar' ? 'ملخص الصباح' : 'Morning summary', summaryText(summary, want.lang), `summary-${day}`, '/');
        result.summaries++;
      } catch (err: any) {
        console.warn('[Tick] Summary failed:', err?.message || err);
      }
    }
  }

  const closed = holidays.some((h) => h.date === day);
  for (const d of reminding) {
    const u = users.find((x) => x.id === d.id);
    if (!u || u.disabled || u.activationStatus === 'pending' || u.isKiosk) continue;
    const ar = u.language === 'ar';
    const open = attendance.find((r) => r.userId === u.id && !r.checkOut);
    if (open) {
      const shift = shiftForCheckIn(u.id, open.checkIn, schedules, rota);
      const over = shift ? (wall.getTime() - shift.end.getTime()) / MINUTE : -1;
      if (shift && over >= 10 && over < 12 * 60 && (await claim(db, `${cid}_out_${open.id}`, now))) {
        result.reminders += await push(
          u.id, ar ? 'هل انتهى دوامك؟' : 'Finished for the day?',
          ar ? `انتهى دوامك عند ${shift.endTime} وما زال حضورك مفتوحاً. سجّل انصرافك.` : `Your shift ended at ${shift.endTime} and you are still clocked in. Clock out now.`,
          `shift-out-${shift.day}`, '/'
        );
      }
      continue;
    }
    if (attendance.some((r) => r.userId === u.id && toYmd(r.checkIn) === day)) continue;
    const shift = plannedShifts(u.id, day, schedules, rota).find((s) => {
      const until = (s.start.getTime() - wall.getTime()) / MINUTE;
      return until <= leadMinutes && until > -30 && (s.source === 'rota' || !closed);
    });
    if (!shift) continue;
    const away = await of('employee_requests').where('requesterId', '==', u.id).where('requestType', '==', 'leave').where('status', '==', 'approved').get();
    if (away.docs.some((l) => l.data().startDate <= day && l.data().endDate >= day)) continue;
    if (await claim(db, `${cid}_in_${u.id}_${day}_${shift.startTime.replace(':', '')}`, now)) {
      const place = shift.projectName ? (ar ? ` في ${shift.projectName}` : ` at ${shift.projectName}`) : '';
      result.reminders += await push(
        u.id, ar ? `دوامك الساعة ${shift.startTime}` : `Your shift is at ${shift.startTime}`,
        ar ? `لا تنسَ تسجيل حضورك${place}.` : `Remember to clock in${place}.`, `shift-in-${day}`, '/'
      );
    }
  }
  return result;
}

export function newCompanyEmail(c: any, cid: string, lang: Lang, appUrl: string) {
  const ar = lang === 'ar';
  const name = String(c.name || c.companyName || cid);
  let plan = String(c.planId || 'free');
  try { const p = getPlan(plan as any); if (p) plan = ar ? p.nameAr : p.nameEn; } catch { /* unknown plan: show its code */ }
  const seats = Number(c.maxActiveUsers) || 0;
  const rows: [string, string][] = [
    [ar ? 'الباقة' : 'Plan', seats ? (ar ? `${plan}، حتى ${seats} مستخدمين` : `${plan}, up to ${seats} users`) : plan],
    [ar ? 'المالك' : 'Owner', [c.ownerName, c.ownerEmail].filter(Boolean).join(ar ? '، ' : ', ')],
    [ar ? 'الدولة' : 'Country', String(c.country || '')],
    [ar ? 'رمز الشركة' : 'Company ID', cid],
  ];
  const shown = rows.filter(([, v]) => v);
  const heading = ar ? 'شركة جديدة على TeamFlow' : 'New company on TeamFlow';
  const html = `<!doctype html><html lang="${lang}" dir="${ar ? 'rtl' : 'ltr'}"><body style="margin:0;background:#ffe9d6;font-family:'IBM Plex Sans Arabic',Tahoma,Arial,sans-serif;color:#0d213b">
<div style="max-width:560px;margin:0 auto;padding:28px 16px">
<div style="background:#0d213b;color:#fff;border-radius:24px;padding:28px"><div style="color:#ffd0a6;font-size:15px">${heading}</div>
<div style="font-size:32px;font-weight:700;line-height:1.25;margin-top:8px">${escapeHtml(name)}</div></div>
<div style="background:#fff;border-radius:24px;padding:16px 28px 28px;margin-top:12px;font-size:16px">
${shown.map(([k, v]) => `<div style="padding:10px 0;border-bottom:1px solid #e8e0d7"><span style="color:#415166">${k}</span><br><strong>${escapeHtml(v)}</strong></div>`).join('')}
<a href="${appUrl}/#/control" style="display:inline-block;margin-top:24px;background:#ff6b4a;color:#0d213b;text-decoration:none;font-weight:700;padding:14px 26px;border-radius:99px">${ar ? 'فتح لوحة التحكم' : 'Open control panel'}</a>
</div></div></body></html>`;
  // A name typed by a stranger must not be able to break the subject line
  return { subject: `${heading}: ${name.replace(/[\r\n]+/g, ' ').slice(0, 120)}`, html, text: [heading, name, ...shown.map(([k, v]) => `${k}: ${v}`), `${appUrl}/#/control`].join('\n') };
}

/** Tells the owner of TeamFlow about companies that joined, once each. */
async function announceNewCompanies({ db, now, appUrl, owner, sendEmail }: TickDeps): Promise<number> {
  const users = db.collection('users');
  const people = (await Promise.all((owner?.uids || []).map((uid) => users.doc(uid).get()))).filter((d) => d.exists).map((d) => d.data()!);
  if (owner?.email) people.push((await users.where('email', '==', owner.email).limit(1).get()).docs[0]?.data() || { email: owner.email });
  const readers = new Map(people.filter((p) => p.email).map((p) => [String(p.email).toLowerCase(), (p.language === 'ar' ? 'ar' : 'en') as Lang]));
  if (readers.size === 0) return 0;
  // Two days back, so a failed email is tried again on the next runs
  const recent = await db.collection('companies').where('createdAt', '>', new Date(now.getTime() - 48 * 60 * MINUTE).toISOString()).get();
  let sent = 0;
  for (const d of recent.docs) {
    if (d.data().isInternal === true) continue;
    for (const [email, lang] of readers) {
      const id = `new_company_${d.id}_${email.replace(/[^a-z0-9]+/g, '_')}`;
      if (!(await claim(db, id, now))) continue;
      try {
        await sendEmail(email, newCompanyEmail(d.data(), d.id, lang, appUrl));
        sent++;
      } catch (err: any) {
        await db.collection('job_log').doc(id).delete().catch(() => {});
        console.warn('[Tick] New company email failed:', err?.message || err);
      }
    }
  }
  return sent;
}

export async function runTick(deps: TickDeps) {
  const { db, now } = deps;
  // Reminders reach as far ahead as the job runs apart, so an hourly schedule misses nobody
  const last = db.collection('job_log').doc('last_run');
  const lastAt = (await last.get()).data()?.at?.toDate?.() as Date | undefined;
  const gap = lastAt ? (now.getTime() - lastAt.getTime()) / MINUTE : 75;
  const leadMinutes = Math.min(75, Math.max(10, gap + 5));
  await last.set({ at: now });

  const total = { companies: 0, summaries: 0, reminders: 0, failed: 0, newCompanies: 0 };
  try {
    total.newCompanies = await announceNewCompanies(deps);
  } catch (err: any) {
    console.error('[Tick] New companies:', err?.message || err);
  }
  for (const d of (await db.collection('workplace_settings').get()).docs) {
    try {
      const r = await runCompany({ ...(d.data() as WorkplaceSettings), companyId: d.id }, leadMinutes, deps);
      total.companies++;
      total.summaries += r.summaries;
      total.reminders += r.reminders;
    } catch (err: any) {
      total.failed++; // one company's problem never stops the others
      console.error(`[Tick] ${d.id}:`, err?.message || err);
    }
  }
  return total;
}

/** Real email and phone alerts, using the same settings as the rest of the server. */
export function serverDeps(): TickDeps {
  if (!getApps().length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
    if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY is not set.');
    const key = JSON.parse(raw);
    initializeApp({ credential: cert({ ...key, private_key: String(key.private_key).replace(/\\n/g, '\n') }), projectId: key.project_id });
  }
  const env = (name: string) => process.env[name]?.trim() || '';
  const from = env('SMTP_FROM') || env('SMTP_USER') || 'TeamFlow <notifications@teamflow.app>';
  const canPush = Boolean(env('VAPID_PUBLIC_KEY') && env('VAPID_PRIVATE_KEY'));
  if (canPush) setVapidDetails(env('VAPID_SUBJECT') || 'mailto:notifications@teamflow.app', env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY'));
  return {
    db: getFirestore(),
    now: new Date(),
    owner: { email: env('PLATFORM_OWNER_EMAIL').toLowerCase(), uids: env('PLATFORM_OWNER_UIDS').split(',').map((s) => s.trim()).filter(Boolean) },
    appUrl: (env('APP_URL') || 'https://teamflow-absar.vercel.app').replace(/\/+$/, ''),
    async sendEmail(to, mail) {
      if (env('SMTP_HOST') && env('SMTP_USER') && env('SMTP_PASS')) {
        const port = Number(env('SMTP_PORT')) || 587;
        const transport = nodemailer.createTransport({
          host: env('SMTP_HOST'), port, secure: env('SMTP_SECURE') === 'true' || port === 465,
          auth: { user: env('SMTP_USER'), pass: env('SMTP_PASS') },
        });
        await transport.sendMail({ from, to, ...mail });
        return;
      }
      if (!env('RESEND_API_KEY')) throw new Error('Email is not set up on the server.');
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [to], ...mail }),
      });
      if (!resp.ok) throw new Error(`Resend HTTP ${resp.status}`);
    },
    async sendPush(sub, payload) {
      if (!canPush) throw new Error('Phone alerts are not set up on the server.');
      await sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, { TTL: 3600, urgency: 'high' });
    },
  };
}
