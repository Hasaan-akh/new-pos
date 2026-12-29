import type { NextFunction, Request, Response } from 'express';
import { ZodError, type ZodType } from 'zod';
import { env } from '../config/env.ts';
import type { ApiErrorBody } from '../types.ts';
import { AppError, mapDatabaseError } from '../utils/errors.ts';

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

export function asyncHandler(fn: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

interface ValidationSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

function formatZodIssues(err: ZodError): Array<{ field: string; message: string }> {
  return err.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join('.') : 'request',
    message: issue.message,
  }));
}

export function validate(schemas: ValidationSchemas) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      if (schemas.params) {
        req.params = schemas.params.parse(req.params) as typeof req.params;
      }
      if (schemas.query) {
        const parsedQuery = schemas.query.parse(req.query);
        Object.defineProperty(req, 'query', {
          value: parsedQuery,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
      if (schemas.body) {
        req.body = schemas.body.parse(req.body);
      }
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        const details = formatZodIssues(err);
        next(
          new AppError(400, 'VALIDATION_ERROR', details[0]?.message ?? 'Invalid request data.', {
            field: details[0]?.field,
            details,
          })
        );
        return;
      }
      next(err);
    }
  };
}

export function apiNotFoundHandler(req: Request, res: Response): void {
  const body: ApiErrorBody = {
    error: {
      code: 'NOT_FOUND',
      message: `API endpoint ${req.method} ${req.path} was not found.`,
      requestId: req.requestId,
    },
  };
  res.status(404).json(body);
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  // Handle malformed JSON bodies from express.json()
  if (
    err instanceof SyntaxError &&
    typeof (err as { status?: number }).status === 'number' &&
    (err as { status?: number }).status === 400
  ) {
    res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Request body must be valid JSON.',
        requestId: req.requestId,
      },
    } satisfies ApiErrorBody);
    return;
  }

  const appError =
    err instanceof AppError
      ? err
      : err instanceof ZodError
        ? new AppError(400, 'VALIDATION_ERROR', formatZodIssues(err)[0]?.message ?? 'Invalid input.', {
            details: formatZodIssues(err),
            cause: err,
          })
        : mapDatabaseError(err);

  if (appError.statusCode >= 500) {
    const rawCause = appError.cause instanceof Error ? appError.cause.message : undefined;
    console.error(
      JSON.stringify({
        level: 'error',
        requestId: req.requestId,
        code: appError.code,
        status: appError.statusCode,
        path: req.path,
        message: appError.message,
        cause: env.isProd ? undefined : rawCause,
      })
    );
  }

  const body: ApiErrorBody = {
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.field ? { field: appError.field } : {}),
      ...(appError.details ? { details: appError.details } : {}),
      requestId: req.requestId,
    },
  };

  res.status(appError.statusCode).json(body);
}
