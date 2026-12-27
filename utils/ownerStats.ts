import type { PlatformOverviewResponse } from '../services/saasApi';

export type OwnerCompany = PlatformOverviewResponse['companies'][number];
type Checkout = PlatformOverviewResponse['provisioningQueue'][number];

const DAY = 86_400_000;

/** Dates arrive as text, or as a raw database timestamp on older records. */
export function toDate(v: unknown): Date | null {
  const raw: any = v;
  const d = raw?._seconds ? new Date(raw._seconds * 1000) : raw ? new Date(raw) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

export type Attention =
  | { kind: 'paid_not_ready' | 'unfinished'; id: string; name: string; email: string; at: Date | null }
  | { kind: 'late' | 'ending' | 'full'; id: string; name: string; email: string; at: Date | null; company: OwnerCompany };

const LATE = ['past_due', 'grace_period', 'suspended'];
const isPaying = (c: OwnerCompany) => !c.isInternal && !c.isFree && c.status === 'active';

export function ownerStats(data: Pick<PlatformOverviewResponse, 'companies' | 'provisioningQueue' | 'metrics'>, now: Date, weeks = 10) {
  const customers = data.companies.filter((c) => !c.isInternal);
  const joined = (c: OwnerCompany) => toDate(c.createdAt)?.getTime() ?? 0;
  const newest = [...customers].sort((a, b) => joined(b) - joined(a));
  const since = (days: number) => customers.filter((c) => joined(c) > now.getTime() - days * DAY).length;

  // Oldest week first. Each entry holds the companies that joined in those seven days.
  const skyline = Array.from({ length: weeks }, (_, i) => {
    const end = now.getTime() - (weeks - 1 - i) * 7 * DAY;
    return { end: new Date(end), companies: customers.filter((c) => joined(c) > end - 7 * DAY && joined(c) <= end) };
  });

  const attention: Attention[] = [];
  const about = (c: OwnerCompany, at: unknown) => ({ id: c.companyId, name: c.companyName, email: c.ownerEmail, at: toDate(at), company: c });
  const payingEmails = new Set(customers.filter((c) => !c.isFree).map((c) => c.ownerEmail.toLowerCase()));
  const seen = new Set<string>();
  const checkouts = [...data.provisioningQueue].sort((a, b) => (toDate(b.updatedAt)?.getTime() ?? 0) - (toDate(a.updatedAt)?.getTime() ?? 0));
  const add = (x: Checkout, kind: 'paid_not_ready' | 'unfinished') =>
    attention.push({ kind, id: x.id, name: x.companyName, email: x.ownerEmail, at: toDate(x.updatedAt) });

  for (const x of checkouts) if (x.status === 'paid_verified' || ['failed', 'retry_pending'].includes(x.provisioningStatus)) { add(x, 'paid_not_ready'); seen.add(x.ownerEmail.toLowerCase()); }
  for (const c of newest) if (LATE.includes(c.status)) attention.push({ kind: 'late', ...about(c, c.paidThrough || c.nextBillingDate) });
  for (const c of newest) {
    const until = toDate(c.paidThrough);
    if (c.status === 'cancelled' && until && until > now) attention.push({ kind: 'ending', ...about(c, c.paidThrough) });
  }
  for (const c of newest) if (c.isFree && c.maxActiveUsers > 0 && c.activeUserCount >= c.maxActiveUsers) attention.push({ kind: 'full', ...about(c, c.createdAt) });
  for (const x of checkouts) {
    const email = x.ownerEmail.toLowerCase();
    const at = toDate(x.updatedAt);
    if (seen.has(email) || payingEmails.has(email) || !at || now.getTime() - at.getTime() > 30 * DAY) continue;
    seen.add(email);
    add(x, 'unfinished');
  }

  return {
    newest, skyline, attention,
    week: since(7),
    month: since(30),
    free: customers.filter((c) => c.isFree).length,
    paying: customers.filter(isPaying).length,
    users: customers.reduce((n, c) => n + c.activeUserCount, 0),
    monthlyUsd: data.metrics.estimatedMrrUsd,
  };
}
