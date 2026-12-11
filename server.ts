import express from 'express';
import path from 'path';
import dotenv from 'dotenv';
import {
  DatabaseNotConfiguredError,
  ensureDatabaseInitialized,
  isDatabaseConfigured,
} from './server/db.ts';
import { registerRoutes } from './server/routes.ts';

dotenv.config();

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  // Origin & custom-header CSRF guard for cookie-authenticated state-changing API calls
  app.use('/api', (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.path.startsWith('/payments/webhooks/')) {
      next();
      return;
    }
    const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
    if (isMutating && req.headers.cookie?.includes('cp_session=') && !req.headers.authorization) {
      const requestedWith = String(req.headers['x-requested-with'] || '');
      const origin = String(req.headers.origin || '');
      const host = String(req.headers['x-forwarded-host'] || req.get('host') || '');
      let originAllowed = !origin;
      if (origin && host) {
        try {
          originAllowed = new URL(origin).host === host;
        } catch {
          originAllowed = false;
        }
      }
      if (requestedWith !== 'CampusPulse' || !originAllowed) {
        res.status(403).json({ error: 'Cross-site state-changing request rejected.' });
        return;
      }
    }
    next();
  });

  // Ensure PostgreSQL schema/seed initialization completes before handling DB-backed requests
  app.use('/api', (req, _res, next) => {
    if (req.path === '/health' || req.path === '/auth/google/status') {
      next();
      return;
    }
    if (!isDatabaseConfigured()) {
      next(new DatabaseNotConfiguredError());
      return;
    }
    ensureDatabaseInitialized()
      .then(() => next())
      .catch(next);
  });

  app.use('/auth/google', (_req, _res, next) => {
    if (!isDatabaseConfigured()) {
      next(new DatabaseNotConfiguredError());
      return;
    }
    ensureDatabaseInitialized()
      .then(() => next())
      .catch(next);
  });

  registerRoutes(app);

  // Return JSON 404 for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Centralized error handler for async routes
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      if (err instanceof DatabaseNotConfiguredError) {
        res.status(503).json({ error: err.message });
        return;
      }
      console.error(`[API Error] ${req.method} ${req.path}:`, err);
      res.status(500).json({ error: 'Internal server error.' });
    }
  );

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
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

  const requestedPort =
    process.env.NODE_ENV === 'production' ? Number(process.env.PORT || 3000) : 3000;

  await new Promise<void>((resolve, reject) => {
    const server = app.listen(requestedPort, '0.0.0.0', () => {
      console.log(`CampusPulse server running on http://0.0.0.0:${requestedPort}`);
      resolve();
    });

    server.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' && requestedPort !== 3000) {
        const fallbackServer = app.listen(3000, '0.0.0.0', () => {
          console.log('CampusPulse server running on http://0.0.0.0:3000');
          resolve();
        });
        fallbackServer.once('error', reject);
        return;
      }
      reject(err);
    });
  });

  // Start PostgreSQL connection & schema initialization immediately after binding port
  if (!isDatabaseConfigured()) {
    if (process.env.NODE_ENV === 'production') {
      console.error(
        '[CampusPulse FATAL] Missing required server-side environment variable DATABASE_URL in production. Database routes will return HTTP 503 until DATABASE_URL is set.'
      );
    } else {
      console.warn(
        '[CampusPulse] DATABASE_URL is not set. PostgreSQL initialization skipped in development until DATABASE_URL is configured.'
      );
    }
  } else {
    void ensureDatabaseInitialized().catch((err) => {
      console.error(
        '[CampusPulse] PostgreSQL initialization failed:',
        err instanceof Error ? err.message : err
      );
    });
  }
}

startServer().catch((err) => {
  console.error('Failed to start CampusPulse server:', err instanceof Error ? err.message : err);
  process.exit(1);
});
