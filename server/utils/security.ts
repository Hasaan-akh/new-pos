import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.ts';
import type { AppRole, AuthUser } from '../types.ts';
import { AppError } from './errors.ts';

const BCRYPT_ROUNDS = 12;
// Pre-computed dummy bcrypt hash (for "dummy-password-never-matches") used to keep
// login latency consistent when a username is not found.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), BCRYPT_ROUNDS);

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export async function verifyPassword(plain: string, storedHash: string | null | undefined): Promise<boolean> {
  if (!storedHash || storedHash.trim().length === 0) {
    await bcrypt.compare(plain, DUMMY_PASSWORD_HASH);
    return false;
  }
  return bcrypt.compare(plain, storedHash);
}

export function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

interface JwtPayload {
  iss: string;
  sub: string;
  username: string;
  fullName: string;
  role: AppRole;
  jti: string;
  iat: number;
  exp: number;
}

const revokedTokens = new Map<string, number>();

function pruneRevokedTokens(nowSec: number): void {
  for (const [jti, exp] of revokedTokens.entries()) {
    if (exp <= nowSec) {
      revokedTokens.delete(jti);
    }
  }
}

export function revokeToken(jti: string, expSec: number): void {
  const nowSec = Math.floor(Date.now() / 1000);
  if (revokedTokens.size > 1000) {
    pruneRevokedTokens(nowSec);
  }
  if (expSec > nowSec) {
    revokedTokens.set(jti, expSec);
  }
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replaceAll('-', '+').replaceAll('_', '/');
  const pad = normalized.length % 4;
  const padded = pad === 0 ? normalized : normalized + '='.repeat(4 - pad);
  return Buffer.from(padded, 'base64');
}

function signHmac(data: string): string {
  return base64UrlEncode(crypto.createHmac('sha256', env.jwtSecret).update(data).digest());
}

export function signAccessToken(user: {
  userId: number;
  username: string;
  fullName: string;
  role: AppRole;
}): { token: string; expiresIn: number; expiresAt: string } {
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + env.jwtTtlSeconds;

  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadObj: JwtPayload = {
    iss: env.jwtIssuer,
    sub: String(user.userId),
    username: user.username,
    fullName: user.fullName,
    role: user.role,
    jti: crypto.randomUUID(),
    iat: nowSec,
    exp: expSec,
  };
  const payload = base64UrlEncode(JSON.stringify(payloadObj));
  const signature = signHmac(`${header}.${payload}`);

  return {
    token: `${header}.${payload}.${signature}`,
    expiresIn: env.jwtTtlSeconds,
    expiresAt: new Date(expSec * 1000).toISOString(),
  };
}

export function verifyAccessToken(token: string): AuthUser {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new AppError(401, 'INVALID_TOKEN', 'Authentication token is malformed.');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  if (!headerB64 || !payloadB64 || !signatureB64) {
    throw new AppError(401, 'INVALID_TOKEN', 'Authentication token is malformed.');
  }

  const expectedSig = signHmac(`${headerB64}.${payloadB64}`);
  if (!safeEqualString(signatureB64, expectedSig)) {
    throw new AppError(401, 'INVALID_TOKEN', 'Authentication token signature is invalid.');
  }

  let header: { alg?: string; typ?: string };
  let payload: Partial<JwtPayload>;
  try {
    header = JSON.parse(base64UrlDecode(headerB64).toString('utf8'));
    payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));
  } catch {
    throw new AppError(401, 'INVALID_TOKEN', 'Authentication token payload could not be parsed.');
  }

  if (header.alg !== 'HS256' || header.typ !== 'JWT') {
    throw new AppError(401, 'INVALID_TOKEN', 'Unsupported authentication token algorithm.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.iss !== env.jwtIssuer) {
    throw new AppError(401, 'INVALID_TOKEN', 'Authentication token issuer mismatch.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new AppError(401, 'TOKEN_EXPIRED', 'Your session has expired. Please sign in again.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) {
    throw new AppError(401, 'INVALID_TOKEN', 'Authentication token issued-at time is invalid.');
  }
  if (!payload.jti || revokedTokens.has(payload.jti)) {
    throw new AppError(401, 'TOKEN_REVOKED', 'Your session has been signed out. Please sign in again.');
  }

  const userId = Number.parseInt(String(payload.sub ?? ''), 10);
  if (
    !Number.isInteger(userId) ||
    userId <= 0 ||
    typeof payload.username !== 'string' ||
    typeof payload.fullName !== 'string' ||
    (payload.role !== 'ADMIN' && payload.role !== 'CASHIER')
  ) {
    throw new AppError(401, 'INVALID_TOKEN', 'Authentication token claims are invalid.');
  }

  return {
    userId,
    username: payload.username,
    fullName: payload.fullName,
    role: payload.role,
    tokenId: payload.jti,
    tokenExp: payload.exp,
  };
}

/** Exact integer-scaled rounding for money (2 decimal places). */
export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Exact integer-scaled rounding for quantities (3 decimal places). */
export function roundQty(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

/** Converts PostgreSQL NUMERIC/DECIMAL string output safely into a JS number. */
export function toNum(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

/** Generates a unique sales invoice number like INV-20261223-A4F9C2. */
export function generateInvoiceNumber(prefix = 'INV'): string {
  const now = new Date();
  const y = String(now.getUTCFullYear());
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${y}${m}${d}-${rand}`;
}

/** Escapes CSV values and neutralizes spreadsheet formula injection (=, +, -, @, tab, CR). */
export function csvCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

/** Returns today's date in YYYY-MM-DD (UTC) for default date filters. */
export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}
