import { Router } from 'express';
import { env } from '../config/env.ts';
import { pingRolePool } from '../db/pool.ts';
import { asyncHandler } from '../middleware/errorHandler.ts';

export const healthRouter = Router();

/** Liveness probe: never opens a database connection. */
healthRouter.get('/', (_req, res) => {
  res.json({
    data: {
      status: 'ok',
      service: 'kiryana-pos-api',
      storeName: env.storeName,
      currency: env.storeCurrency,
      timestamp: new Date().toISOString(),
    },
  });
});

/** Readiness probe: lazily verifies dual-role PostgreSQL pools on demand. */
healthRouter.get(
  '/ready',
  asyncHandler(async (_req, res) => {
    const [adminDb, cashierDb] = await Promise.all([
      pingRolePool('ADMIN'),
      pingRolePool('CASHIER'),
    ]);

    const ready = adminDb.connected && cashierDb.connected;
    res.status(ready ? 200 : 503).json({
      data: {
        status: ready ? 'ready' : 'degraded',
        database: {
          adminRole: adminDb,
          cashierRole: cashierDb,
        },
        sslEnabled: env.pg.ssl,
        portConfigured: env.pg.port,
        timestamp: new Date().toISOString(),
      },
    });
  })
);
