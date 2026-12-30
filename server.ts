import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { env } from './server/config/env.ts';
import { closePools } from './server/db/pool.ts';
import { apiNotFoundHandler, errorHandler } from './server/middleware/errorHandler.ts';
import {
  apiRateLimiter,
  corsMiddleware,
  noStoreApiHeaders,
  requestIdMiddleware,
  securityHeaders,
  structuredLogger,
} from './server/middleware/security.ts';
import { authRouter } from './server/routes/auth.routes.ts';
import { customersRouter } from './server/routes/customers.routes.ts';
import { apiIndexHandler, docsRouter } from './server/routes/docs.routes.ts';
import { expensesRouter } from './server/routes/expenses.routes.ts';
import { healthRouter } from './server/routes/health.routes.ts';
import { inventoryRouter } from './server/routes/inventory.routes.ts';
import { productsRouter } from './server/routes/products.routes.ts';
import { purchasesRouter } from './server/routes/purchases.routes.ts';
import { registerRouter } from './server/routes/register.routes.ts';
import { reportsRouter } from './server/routes/reports.routes.ts';
import { salesRouter } from './server/routes/sales.routes.ts';
import { suppliersRouter } from './server/routes/suppliers.routes.ts';
import { usersRouter } from './server/routes/users.routes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();

  // Trust reverse proxy headers (Cloud Run / load balancers) for accurate client IP rate limiting.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(requestIdMiddleware);
  app.use(securityHeaders);
  app.use(corsMiddleware);
  app.use(structuredLogger);
  app.use(express.json({ limit: '100kb', strict: true }));

  // API middleware & routes
  const api = express.Router();
  api.use(noStoreApiHeaders);
  api.use(apiRateLimiter);

  api.get('/', apiIndexHandler);
  api.use('/health', healthRouter);
  api.use('/docs', docsRouter);
  api.use('/auth', authRouter);
  api.use('/users', usersRouter);
  api.use('/products', productsRouter);
  api.use('/suppliers', suppliersRouter);
  api.use('/purchases', purchasesRouter);
  api.use('/inventory', inventoryRouter);
  api.use('/customers', customersRouter);
  api.use('/sales', salesRouter);
  api.use('/expenses', expensesRouter);
  api.use('/register', registerRouter);
  api.use('/reports', reportsRouter);

  app.use('/api', api);
  app.use('/api/*', apiNotFoundHandler);

  // Mount Vite middleware in development or serve built frontend static assets in production.
  if (!env.isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexPath = path.resolve(distDir, 'index.html');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir, { index: false }));
      app.get('*', (_req, res) => {
        if (fs.existsSync(indexPath)) {
          res.sendFile(indexPath);
        } else {
          res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Frontend build not found.' } });
        }
      });
    }
  }

  // Centralized error handler must be registered after all routes and middlewares.
  app.use(errorHandler);

  const server = app.listen(env.port, '0.0.0.0', () => {
    console.log(
      JSON.stringify({
        level: 'info',
        message: 'Kiryana POS server listening',
        port: env.port,
        env: env.nodeEnv,
        ephemeralJwtSecret: env.jwtUsingEphemeralSecret,
        apiDocs: '/api/docs',
      })
    );
  });

  const shutdown = (signal: string) => {
    console.log(JSON.stringify({ level: 'info', message: `Received ${signal}, shutting down` }));
    server.close(async () => {
      await closePools();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error(
    JSON.stringify({
      level: 'fatal',
      message: 'Failed to start Kiryana POS server',
      error: err instanceof Error ? err.message : String(err),
    })
  );
  process.exit(1);
});
