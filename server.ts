import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { WebSocketServer } from 'ws';
import {
  ensureDesktopExeBuilt,
  getDesktopPackageManifest,
  isDesktopExeReady,
  readDesktopPackageChunk,
  resolveSafeAppOrigin,
  streamDesktopExeZip,
} from './src/server/desktopZip.ts';
import { RoomManager } from './src/server/roomManager.ts';
import { getLeaderboard, getPlayerStats } from './src/server/statsStore.ts';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = express();
  app.use(express.json());

  const roomManager = new RoomManager();
  roomManager.start();

  // REST API routes
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: Date.now() });
  });

  app.get('/api/rooms', (_req, res) => {
    res.json({
      rooms: roomManager.listPublicRooms(),
      onlineCount: roomManager.getOnlineCount(),
    });
  });

  app.get('/api/stats/:name', (req, res) => {
    const stats = getPlayerStats(req.params.name || 'Driver');
    res.json({ stats });
  });

  app.get('/api/leaderboard', (_req, res) => {
    res.json({ leaderboard: getLeaderboard(8) });
  });

  const distDir = path.resolve(process.cwd(), 'dist');
  if (!isDesktopExeReady(distDir)) {
    void ensureDesktopExeBuilt(distDir).catch(() => {});
  }

  app.get('/api/desktop-package/manifest', (req, res) => {
    const appOrigin = resolveSafeAppOrigin(
      req.get('x-forwarded-host'),
      req.get('host'),
      req.get('x-forwarded-proto'),
      req.secure,
      process.env.APP_URL,
      PORT
    );
    res.setHeader('Cache-Control', 'no-store');
    if (!isDesktopExeReady(distDir)) {
      void ensureDesktopExeBuilt(distDir).catch(() => {});
      res.status(202).json({
        building: true,
        filename: 'NitroDuel-1v1-Windows.zip',
      });
      return;
    }
    try {
      const manifest = getDesktopPackageManifest(appOrigin, distDir);
      res.json(manifest);
    } catch {
      res.status(500).json({
        error: 'Failed to prepare Windows executable bundle.',
      });
    }
  });

  app.get('/api/desktop-package/chunk/:index', async (req, res) => {
    const rawIndex = req.params.index;
    if (!/^\d+$/.test(rawIndex)) {
      res.status(400).json({ error: 'Invalid chunk index' });
      return;
    }
    const chunkIndex = Number(rawIndex);
    const appOrigin = resolveSafeAppOrigin(
      req.get('x-forwarded-host'),
      req.get('host'),
      req.get('x-forwarded-proto'),
      req.secure,
      process.env.APP_URL,
      PORT
    );
    try {
      const chunk = await readDesktopPackageChunk(appOrigin, distDir, chunkIndex);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(chunk.length));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.send(chunk);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Chunk unavailable';
      const status = message.includes('range') ? 404 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/download-desktop-zip', async (req, res) => {
    const appOrigin = resolveSafeAppOrigin(
      req.get('x-forwarded-host'),
      req.get('host'),
      req.get('x-forwarded-proto'),
      req.secure,
      process.env.APP_URL,
      PORT
    );
    try {
      if (!isDesktopExeReady(distDir)) {
        await ensureDesktopExeBuilt(distDir);
      }
      await streamDesktopExeZip(appOrigin, distDir, res);
    } catch {
      if (!res.headersSent) {
        res.status(500).json({
          error: 'Windows executable bundle could not be prepared.',
        });
      } else {
        res.destroy();
      }
    }
  });

  const server = http.createServer(app);

  // Attach WebSocket server to the HTTP server on port 3000
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    }
  });

  wss.on('connection', (ws) => {
    roomManager.registerSocket(ws);

    ws.on('message', (data) => {
      roomManager.handleMessage(ws, data.toString());
    });

    ws.on('close', () => {
      roomManager.removeSocket(ws);
    });

    ws.on('error', () => {
      roomManager.removeSocket(ws);
    });
  });

  // Keep WebSockets alive through Cloud Run / load balancer idle timeouts
  setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.readyState === 1) {
        ws.ping();
      }
    }
  }, 15000);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: {
          server,
          path: '/__vite_hmr',
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`NitroDuel 1v1 server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
