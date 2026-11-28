import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkProviderHealth,
  routeChatRequest,
  transcribeAudioBase64,
  type RouterChatRequest,
} from './src/server/routerEngine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.disable('x-powered-by');
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      builtInGeminiReady: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.post('/api/router/chat', async (req, res) => {
    try {
      const payload = req.body as RouterChatRequest;
      if (!payload || !Array.isArray(payload.targets) || payload.targets.length === 0) {
        res.status(400).json({ error: 'At least one routing target is required.' });
        return;
      }
      if (!Array.isArray(payload.messages) || payload.messages.length === 0) {
        res.status(400).json({ error: 'Messages array is required.' });
        return;
      }

      const result = await routeChatRequest({
        targets: payload.targets.slice(0, 10),
        messages: payload.messages,
        systemInstruction:
          typeof payload.systemInstruction === 'string'
            ? payload.systemInstruction
            : 'You are 9Router Android Agent.',
        agentMode:
          payload.agentMode === 'plan' || payload.agentMode === 'build'
            ? payload.agentMode
            : 'off',
      });

      res.json(result);
    } catch (err) {
      const errorObj = err as Error & { attempts?: unknown[] };
      res.status(502).json({
        error: errorObj.message || 'All routing targets failed.',
        attempts: errorObj.attempts ?? [],
      });
    }
  });

  app.post('/api/router/health', async (req, res) => {
    try {
      const { kind, baseUrl, apiKey, customHeaders, model } = req.body ?? {};
      const report = await checkProviderHealth({
        kind: kind || 'custom',
        baseUrl,
        apiKey,
        customHeaders,
        model,
      });
      res.json(report);
    } catch (err) {
      res.status(400).json({
        ok: false,
        latencyMs: 0,
        status: 400,
        message: err instanceof Error ? err.message : 'Health check failed',
      });
    }
  });

  app.post('/api/router/models', async (req, res) => {
    try {
      const { kind, baseUrl, apiKey, customHeaders } = req.body ?? {};
      const report = await checkProviderHealth({
        kind: kind || 'custom',
        baseUrl,
        apiKey,
        customHeaders,
      });
      if (!report.ok) {
        res.status(400).json({ error: report.message, models: [] });
        return;
      }
      res.json({ models: report.models ?? [], latencyMs: report.latencyMs });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not fetch models',
        models: [],
      });
    }
  });

  app.post('/api/audio/transcribe', async (req, res) => {
    try {
      const { audioBase64, mimeType, languageHint } = req.body ?? {};
      if (typeof audioBase64 !== 'string' || audioBase64.length < 16) {
        res.status(400).json({ error: 'Audio payload is required.' });
        return;
      }
      const text = await transcribeAudioBase64({
        audioBase64,
        mimeType: typeof mimeType === 'string' ? mimeType : 'audio/webm',
        languageHint: languageHint === 'en' ? 'en' : 'fa',
      });
      res.json({ text });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Transcription failed.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });

    // Vite 8 injects /@vite/client even when hmr: false and attempts to open
    // a WebSocket via transport.connect(). Strip that connect call and make
    // disconnected send() a no-op so CSS helpers remain intact without
    // triggering WebSocket or SendBeforeConnectError errors.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const transformed = await vite.transformRequest('/@vite/client');
        if (!transformed?.code) {
          next();
          return;
        }
        const safeCode = transformed.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled */'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          );
        res.type('application/javascript').send(safeCode);
      } catch (err) {
        next(err);
      }
    });

    // If a cached dev HTML page still references the dev PWA entry point,
    // serve a harmless no-op module instead of calling import.meta.hot.send().
    app.get('/@vite-plugin-pwa/pwa-entry-point-loaded', (_req, res) => {
      res
        .setHeader('Cache-Control', 'no-store')
        .type('application/javascript')
        .send('export function registerDevSW() {}\n');
    });

    // Self-unregister any previously installed dev/preview service worker and clear stale caches.
    const cleanupSwScript = [
      "self.addEventListener('install', () => self.skipWaiting());",
      "self.addEventListener('activate', (event) => {",
      '  event.waitUntil(',
      '    caches.keys()',
      '      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))',
      '      .then(() => self.registration.unregister())',
      '      .then(() => self.clients.claim())',
      '  );',
      '});',
    ].join('\n');

    app.get(['/dev-sw.js', '/sw.js'], (_req, res) => {
      res
        .setHeader('Cache-Control', 'no-store')
        .type('application/javascript')
        .send(cleanupSwScript);
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`9Router Android server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
