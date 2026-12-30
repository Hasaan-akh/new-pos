import crypto from 'node:crypto';
import cors from 'cors';
import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { env } from '../config/env.ts';
import type { ApiErrorBody } from '../types.ts';

/** Attaches a unique X-Request-Id header for correlation and accessibility debugging. */
export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.headers['x-request-id'];
  const requestId =
    typeof incoming === 'string' && /^[a-zA-Z0-9._-]{8,64}$/.test(incoming)
      ? incoming
      : crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}

/** Minimal structured access logger that never logs passwords, tokens, or request bodies. */
export function structuredLogger(req: Request, res: Response, next: NextFunction): void {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    if (!req.path.startsWith('/api')) return;
    const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000;
    console.log(
      JSON.stringify({
        level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
        role: req.user?.role ?? null,
        userId: req.user?.userId ?? null,
      })
    );
  });
  next();
}

/** Helmet security headers configured cleanly for embedded preview iframes. */
export const securityHeaders = helmet({
  contentSecurityPolicy: env.isProd
    ? {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      }
    : false,
  frameguard: false,
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'same-site' },
});

/** Strict CORS: same-origin by default; allowlist only via CORS_ALLOWED_ORIGINS (never '*'). */
export const corsMiddleware = cors({
  origin(origin, callback) {
    if (!origin) {
      callback(null, true);
      return;
    }
    if (env.corsAllowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'X-Requested-With'],
  exposedHeaders: ['X-Request-Id', 'Retry-After', 'Content-Disposition'],
  maxAge: 600,
});

/** Prevents browsers from caching sensitive authenticated API responses. */
export function noStoreApiHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
}

function buildRateLimitBody(req: Request, message: string): ApiErrorBody {
  return {
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      message,
      requestId: req.requestId,
    },
  };
}

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler(req, res) {
    res.status(429).json(
      buildRateLimitBody(
        req,
        'Too many authentication attempts. Please wait before trying again.'
      )
    );
  },
});

export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 240,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler(req, res) {
    res.status(429).json(
      buildRateLimitBody(req, 'Too many requests. Please slow down and try again shortly.')
    );
  },
});

export const writeRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 90,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler(req, res) {
    res.status(429).json(
      buildRateLimitBody(req, 'Too many write requests. Please wait a moment and try again.')
    );
  },
});
