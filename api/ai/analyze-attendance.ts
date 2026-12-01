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
    const query = req.url?.split('?')[1];
    req.url = '/api/ai/analyze-attendance' + (query ? `?${query}` : '');
    await new Promise<void>((resolve) => {
      res.once('finish', resolve);
      res.once('close', resolve);
      app(req, res);
    });
  } catch (err: any) {
    console.error("[Vercel Handler Error] Failed inside analyze-attendance serverless wrapper:", err);
    if (!res.headersSent) {
      res.status(500).json({ error: "Internal Server Error", message: err.message || String(err) });
    }
  }
}
