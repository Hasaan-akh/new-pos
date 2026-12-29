import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envBoolean = z
  .string()
  .optional()
  .transform((val) => {
    if (!val) return false;
    return val.toLowerCase() === 'true' || val === '1';
  });

const envInt = (fallback: number, min: number, max: number) =>
  z
    .string()
    .optional()
    .transform((val) => {
      if (!val || val.trim() === '') return fallback;
      const parsed = Number.parseInt(val, 10);
      return Number.isFinite(parsed) ? parsed : fallback;
    })
    .pipe(z.number().int().min(min).max(max));

const envFloat = (fallback: number, min: number, max: number) =>
  z
    .string()
    .optional()
    .transform((val) => {
      if (!val || val.trim() === '') return fallback;
      const parsed = Number.parseFloat(val);
      return Number.isFinite(parsed) ? parsed : fallback;
    })
    .pipe(z.number().min(min).max(max));

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: envInt(3000, 1, 65535),
  STORE_NAME: z.string().trim().min(1).max(120).default('Kiryana General Store'),
  STORE_CURRENCY: z.string().trim().min(1).max(10).default('PKR'),

  PG_HOST: z.string().trim().optional().default(''),
  PG_PORT: envInt(5432, 1, 65535),
  PG_DATABASE: z.string().trim().optional().default(''),
  PG_SSL: envBoolean,
  PG_SSL_CA: z.string().optional().default(''),
  PG_SSL_REJECT_UNAUTHORIZED: z
    .string()
    .optional()
    .transform((val) => {
      if (!val || val.trim() === '') return undefined;
      return val.toLowerCase() !== 'false' && val !== '0';
    }),

  PG_ADMIN_USER: z.string().trim().optional().default(''),
  PG_OWNER_USER: z.string().trim().optional().default(''),
  PG_ADMIN_PASSWORD: z.string().optional().default(''),
  PG_CASHIER_USER: z.string().trim().optional().default(''),
  PG_CASHIER_PASSWORD: z.string().optional().default(''),

  JWT_SECRET: z.string().optional().default(''),
  JWT_TTL_SECONDS: envInt(28800, 300, 86400 * 7),
  ADMIN_BOOTSTRAP_PASSCODE: z.string().optional().default(''),
  CORS_ALLOWED_ORIGINS: z.string().optional().default(''),
  MAX_CASHIER_DISCOUNT_PERCENT: envFloat(10, 0, 100),
});

const parsed = rawEnvSchema.parse(process.env);

const ephemeralJwtSecret = crypto.randomBytes(32).toString('hex');

const corsOrigins = parsed.CORS_ALLOWED_ORIGINS.split(',')
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0 && origin !== '*');

export const env = {
  nodeEnv: parsed.NODE_ENV,
  isProd: parsed.NODE_ENV === 'production',
  port: parsed.PORT,
  storeName: parsed.STORE_NAME,
  storeCurrency: parsed.STORE_CURRENCY,

  pg: {
    host: parsed.PG_HOST,
    port: parsed.PG_PORT,
    database: parsed.PG_DATABASE,
    ssl: parsed.PG_SSL,
    sslCa: parsed.PG_SSL_CA.replaceAll('\\n', '\n').trim(),
    sslRejectUnauthorized: parsed.PG_SSL_REJECT_UNAUTHORIZED,
    adminUser: parsed.PG_OWNER_USER || parsed.PG_ADMIN_USER,
    adminPassword: parsed.PG_ADMIN_PASSWORD,
    cashierUser: parsed.PG_CASHIER_USER,
    cashierPassword: parsed.PG_CASHIER_PASSWORD,
  },

  jwtSecret: parsed.JWT_SECRET.trim().length >= 32 ? parsed.JWT_SECRET.trim() : ephemeralJwtSecret,
  jwtUsingEphemeralSecret: parsed.JWT_SECRET.trim().length < 32,
  jwtIssuer: 'kiryana-pos-api',
  jwtTtlSeconds: parsed.JWT_TTL_SECONDS,

  adminBootstrapPasscode: parsed.ADMIN_BOOTSTRAP_PASSCODE,
  corsAllowedOrigins: corsOrigins,
  maxCashierDiscountPercent: parsed.MAX_CASHIER_DISCOUNT_PERCENT,
} as const;

export function isAdminDbConfigured(): boolean {
  return Boolean(env.pg.host && env.pg.database && env.pg.adminUser && env.pg.adminPassword);
}

export function isCashierDbConfigured(): boolean {
  return Boolean(env.pg.host && env.pg.database && env.pg.cashierUser && env.pg.cashierPassword);
}
