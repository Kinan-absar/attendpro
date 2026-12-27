import { runTick, serverDeps } from '../../jobs/tick.js';

/**
 * Morning summaries and shift reminders. Vercel calls this on the schedule in vercel.json and
 * sends CRON_SECRET. Without that secret set, nothing runs.
 */
export default async function handler(req: any, res: any) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return res.status(503).json({ error: 'CRON_SECRET is not set.' });
  if (req.headers?.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized' });
  try {
    return res.status(200).json(await runTick(serverDeps()));
  } catch (err: any) {
    console.error('[Tick]', err?.message || err);
    return res.status(500).json({ error: 'The scheduled job failed.' });
  }
}
