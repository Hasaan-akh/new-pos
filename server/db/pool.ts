import pg from 'pg';
import { env, isAdminDbConfigured, isCashierDbConfigured } from '../config/env.ts';
import type { AppRole } from '../types.ts';
import { AppError, mapDatabaseError } from '../utils/errors.ts';

const { Pool } = pg;

let adminPool: pg.Pool | null = null;
let cashierPool: pg.Pool | null = null;

function buildSslConfig(): pg.PoolConfig['ssl'] {
  if (!env.pg.ssl) return false;

  if (env.pg.sslCa.length > 0) {
    return {
      ca: env.pg.sslCa,
      rejectUnauthorized: env.pg.sslRejectUnauthorized ?? true,
    };
  }

  // Supabase Session/Transaction poolers use Supabase's own root CA certificate,
  // which is not bundled in Node's default trust store.
  const isSupabaseManaged =
    env.pg.host.endsWith('.pooler.supabase.com') || env.pg.host.endsWith('.supabase.co');
  const rejectUnauthorized = env.pg.sslRejectUnauthorized ?? !isSupabaseManaged;

  return { rejectUnauthorized };
}

function createPool(user: string, password: string, label: string): pg.Pool {
  const pool = new Pool({
    host: env.pg.host,
    port: env.pg.port,
    database: env.pg.database,
    user,
    password,
    ssl: buildSslConfig(),
    max: label === 'admin' ? 10 : 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 15_000,
  });

  pool.on('error', (err) => {
    console.error(
      JSON.stringify({
        level: 'error',
        component: 'pg-pool',
        role: label,
        message: 'Unexpected idle PostgreSQL client error',
        code: (err as { code?: string }).code ?? 'UNKNOWN',
      })
    );
  });

  return pool;
}

export function getPool(role: AppRole): pg.Pool {
  if (role === 'ADMIN') {
    if (!isAdminDbConfigured()) {
      throw new AppError(
        503,
        'DATABASE_NOT_CONFIGURED',
        'Admin PostgreSQL connection settings (PG_HOST, PG_DATABASE, PG_ADMIN_USER, PG_ADMIN_PASSWORD) are not configured.'
      );
    }
    if (!adminPool) {
      adminPool = createPool(env.pg.adminUser, env.pg.adminPassword, 'admin');
    }
    return adminPool;
  }

  if (!isCashierDbConfigured()) {
    throw new AppError(
      503,
      'DATABASE_NOT_CONFIGURED',
      'Cashier PostgreSQL connection settings (PG_HOST, PG_DATABASE, PG_CASHIER_USER, PG_CASHIER_PASSWORD) are not configured.'
    );
  }
  if (!cashierPool) {
    cashierPool = createPool(env.pg.cashierUser, env.pg.cashierPassword, 'cashier');
  }
  return cashierPool;
}

/** Runs a callback with a lazily acquired PostgreSQL client for the specified role. */
export async function withClient<T>(
  role: AppRole,
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const pool = getPool(role);
  let client: pg.PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    throw mapDatabaseError(err);
  }

  try {
    return await fn(client);
  } catch (err) {
    throw mapDatabaseError(err);
  } finally {
    client.release();
  }
}

/** Executes a callback inside a PostgreSQL transaction (BEGIN / COMMIT / ROLLBACK). */
export async function withTransaction<T>(
  role: AppRole,
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  return withClient(role, async (client) => {
    await client.query('BEGIN');
    try {
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback failure so original error is preserved
      }
      throw err;
    }
  });
}

/** Lazily verifies connectivity only when explicitly invoked (e.g. /api/health/ready). */
export async function pingRolePool(role: AppRole): Promise<{
  configured: boolean;
  connected: boolean;
  missingVars?: string[];
  reason?: string;
  sqlState?: string;
  userFormat?: { hasDot: boolean; prefixMatches: boolean; suffixLength: number };
}> {
  const missingVars: string[] = [];
  if (!env.pg.host) missingVars.push('PG_HOST');
  if (!env.pg.database) missingVars.push('PG_DATABASE');
  if (role === 'ADMIN') {
    if (!env.pg.adminUser) missingVars.push('PG_ADMIN_USER');
    if (!env.pg.adminPassword) missingVars.push('PG_ADMIN_PASSWORD');
  } else {
    if (!env.pg.cashierUser) missingVars.push('PG_CASHIER_USER');
    if (!env.pg.cashierPassword) missingVars.push('PG_CASHIER_PASSWORD');
  }

  if (missingVars.length > 0) {
    return { configured: false, connected: false, missingVars };
  }
  try {
    await withClient(role, async (client) => {
      await client.query('SELECT 1');
    });
    return { configured: true, connected: true };
  } catch (err) {
    const raw = (err instanceof AppError ? err.cause : err) as { code?: string; message?: string } | undefined;
    const code = raw?.code ?? 'UNKNOWN';
    const msg = raw?.message ?? '';
    let reason = 'CONNECTION_FAILED';
    if (code === '28P01') reason = 'INVALID_PASSWORD';
    else if (code === '28000') reason = 'AUTH_REJECTED';
    else if (code === '3D000') reason = 'DATABASE_NOT_FOUND';
    else if (code === 'ECONNREFUSED') reason = 'CONNECTION_REFUSED';
    else if (code === 'ENOTFOUND') reason = 'HOST_NOT_FOUND';
    else if (code === 'ETIMEDOUT' || /timeout/i.test(msg)) reason = 'TIMEOUT';
    else if (/ssl|tls|certificate/i.test(msg) || code.startsWith('DEPTH_ZERO') || code.includes('CERT')) reason = 'SSL_ERROR';
    else if (code === '42501') reason = 'PERMISSION_DENIED';
    else if (/ENOIDENTIFIER|no tenant identifier/i.test(msg)) reason = 'MISSING_TENANT_ID';
    else if (/EAUTHQUERY|user not found in the database/i.test(msg)) reason = 'USER_NOT_FOUND_IN_DB';
    else if (/tenant or user not found/i.test(msg)) reason = 'TENANT_OR_USER_NOT_FOUND';
    else if (/circuit breaker/i.test(msg)) reason = 'POOLER_CIRCUIT_BREAKER';
    else if (/too many auth/i.test(msg)) reason = 'TOO_MANY_AUTH_FAILURES';
    else if (/password authentication failed/i.test(msg)) reason = 'INVALID_PASSWORD';
    else if (/max.*clients/i.test(msg)) reason = 'POOL_EXHAUSTED';
    else if (/pg_hba/i.test(msg)) reason = 'PG_HBA_REJECTED';
    else if (/does not exist/i.test(msg) && /role/i.test(msg)) reason = 'ROLE_NOT_FOUND';
    else if (/does not exist/i.test(msg) && /database/i.test(msg)) reason = 'DATABASE_NOT_FOUND';
    else if (/sasl|scram/i.test(msg)) reason = 'SCRAM_AUTH_ERROR';
    else if (/server closed|connection terminated|unexpectedly/i.test(msg)) reason = 'CONNECTION_CLOSED';
    else if (/permission|login/i.test(msg)) reason = 'LOGIN_DENIED';
    const safeCode = /^[A-Z0-9_]{2,32}$/.test(code) ? code : undefined;
    const rawUser = role === 'ADMIN' ? env.pg.adminUser : env.pg.cashierUser;
    const expectedPrefix = role === 'ADMIN' ? 'owner_admin' : 'cashier_counter1';
    const hasDot = rawUser.includes('.');
    const [uPrefix, uSuffix] = rawUser.split('.');
    return {
      configured: true,
      connected: false,
      reason,
      ...(safeCode ? { sqlState: safeCode } : {}),
      userFormat: {
        hasDot,
        prefixMatches: uPrefix === expectedPrefix,
        suffixLength: uSuffix ? uSuffix.length : 0,
      },
    };
  }
}

export async function closePools(): Promise<void> {
  const tasks: Promise<void>[] = [];
  if (adminPool) {
    tasks.push(adminPool.end());
    adminPool = null;
  }
  if (cashierPool) {
    tasks.push(cashierPool.end());
    cashierPool = null;
  }
  await Promise.allSettled(tasks);
}
