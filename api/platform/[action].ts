import { createApp } from '../../server.js';

let cachedApp: any = null;

async function getApp() {
  if (!cachedApp) {
    cachedApp = await createApp({ includeFrontend: false });
  }
  return cachedApp;
}

export default async function handler(req: any, res: any) {
  try {
    const app = await getApp();
    const rawAction = req.query?.action;
    const action = Array.isArray(rawAction) ? rawAction[0] : String(rawAction || '').trim();
    const queryIndex = typeof req.url === 'string' ? req.url.indexOf('?') : -1;
    const rawQuery = queryIndex >= 0 ? req.url.slice(queryIndex + 1) : '';
    const params = new URLSearchParams(rawQuery);
    params.delete('action');
    const qs = params.toString();
    req.url = `/api/platform/${encodeURIComponent(action)}` + (qs ? `?${qs}` : '');
    await new Promise<void>((resolve) => {
      res.once('finish', resolve);
      res.once('close', resolve);
      app(req, res);
    });
  } catch (err: any) {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal Server Error', message: err?.message || String(err) });
    }
  }
}
