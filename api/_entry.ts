import type { Request, Response } from 'express';
import { createApiApp } from './_app.js';

let appInstance: ReturnType<typeof createApiApp> | null = null;
let initError: unknown = null;

try {
  appInstance = createApiApp();
} catch (err) {
  initError = err;
  console.error('[NEXORA API] Failed to initialize Express app:', err);
}

export default function handler(req: Request, res: Response) {
  if (!appInstance) {
    const message = initError instanceof Error ? initError.message : 'Server initialization failed.';
    console.error('[NEXORA API] Serving 500 due to init failure:', message);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.end(
      JSON.stringify({
        errorCode: 'VERCEL_SERVER_ERROR',
        error: 'NEXORA API failed to initialize on the server.',
      }),
    );
    return;
  }

  return appInstance(req, res);
}
