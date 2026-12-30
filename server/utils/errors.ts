export interface FieldIssue {
  field: string;
  message: string;
}

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly field?: string;
  public readonly details?: FieldIssue[];

  constructor(
    statusCode: number,
    code: string,
    message: string,
    options?: { field?: string; details?: FieldIssue[]; cause?: unknown }
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.field = options?.field;
    this.details = options?.details;
  }
}

interface PgErrorLike {
  code?: string;
  message?: string;
  constraint?: string;
  detail?: string;
  table?: string;
}

const UNIQUE_CONSTRAINT_MESSAGES: Record<string, { field: string; message: string }> = {
  app_users_username_key: { field: 'username', message: 'This username is already taken.' },
  products_barcode_key: { field: 'barcode', message: 'A product with this barcode already exists.' },
  suppliers_phone_number_key: {
    field: 'phoneNumber',
    message: 'A supplier with this phone number already exists.',
  },
  customers_phone_number_key: {
    field: 'phoneNumber',
    message: 'A customer with this phone number already exists.',
  },
  sales_transactions_invoice_number_key: {
    field: 'invoiceNumber',
    message: 'This sales invoice number already exists.',
  },
  daily_cash_register_register_date_key: {
    field: 'registerDate',
    message: 'A cash register already exists for this date.',
  },
  uq_purchase_invoice_supplier_number: {
    field: 'invoiceNumber',
    message: 'This supplier already has a purchase invoice with that invoice number.',
  },
};

const SAFE_BUSINESS_MESSAGE_PATTERNS: RegExp[] = [
  /^Insufficient stock in batch \d+/i,
  /^Batch \d+ is inactive/i,
  /^Batch \d+ does not exist/i,
  /^Credit limit exceeded for customer \d+/i,
  /^Payment of .+ is more than the .+ currently owed to supplier \d+/i,
  /^Register for .+ is CLOSED/i,
  /^Register date and opening metadata cannot be altered/i,
  /^COUNT_INCREASE must have a positive quantity_change/i,
  /must have a negative quantity_change/i,
  /is append-only:/i,
];

function extractSafeBusinessMessage(raw?: string): string | null {
  if (!raw) return null;
  for (const pattern of SAFE_BUSINESS_MESSAGE_PATTERNS) {
    if (pattern.test(raw)) {
      return raw;
    }
  }
  return null;
}

export function mapDatabaseError(err: unknown): AppError {
  if (err instanceof AppError) {
    return err;
  }

  const pgErr = (err ?? {}) as PgErrorLike;
  const code = pgErr.code ?? '';

  if (code === '23505') {
    const mapped = pgErr.constraint ? UNIQUE_CONSTRAINT_MESSAGES[pgErr.constraint] : undefined;
    if (mapped) {
      return new AppError(409, 'DUPLICATE_ENTRY', mapped.message, {
        field: mapped.field,
        cause: err,
      });
    }
    return new AppError(409, 'DUPLICATE_ENTRY', 'A record with the same unique value already exists.', {
      cause: err,
    });
  }

  if (code === '23503') {
    const safeMsg = extractSafeBusinessMessage(pgErr.message);
    return new AppError(
      400,
      'INVALID_REFERENCE',
      safeMsg ?? 'The referenced record does not exist or cannot be removed while in use.',
      { cause: err }
    );
  }

  if (code === '23514') {
    const safeMsg = extractSafeBusinessMessage(pgErr.message);
    return new AppError(
      422,
      'BUSINESS_RULE_VIOLATION',
      safeMsg ?? 'The submitted values violate a database consistency rule.',
      { cause: err }
    );
  }

  if (code === '23001') {
    const safeMsg = extractSafeBusinessMessage(pgErr.message);
    return new AppError(
      409,
      'IMMUTABLE_RECORD',
      safeMsg ?? 'This record is protected or append-only and cannot be modified or deleted.',
      { cause: err }
    );
  }

  if (code === '42501') {
    return new AppError(
      403,
      'FORBIDDEN',
      'Your role does not have permission to perform this action.',
      { cause: err }
    );
  }

  if (code === '22P02' || code === '22003' || code === '22007') {
    return new AppError(400, 'INVALID_INPUT', 'One or more values have an invalid format or range.', {
      cause: err,
    });
  }

  if (
    code.startsWith('08') ||
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'ETIMEDOUT' ||
    code === '57P01' ||
    code === '57P03'
  ) {
    return new AppError(
      503,
      'DATABASE_UNAVAILABLE',
      'The database is currently unavailable. Please try again shortly.',
      { cause: err }
    );
  }

  if (code === '28P01' || code === '28000') {
    return new AppError(
      503,
      'DATABASE_AUTH_FAILED',
      'Database authentication failed. Check your PostgreSQL username and password settings.',
      { cause: err }
    );
  }

  if (code === '3D000') {
    return new AppError(
      503,
      'DATABASE_NOT_FOUND',
      'The configured PostgreSQL database name does not exist on the server.',
      { cause: err }
    );
  }

  if (code === 'XX000') {
    const rawMsg = pgErr.message ?? '';
    if (/ENOIDENTIFIER|no tenant identifier/i.test(rawMsg)) {
      return new AppError(
        503,
        'DATABASE_CONFIG_ERROR',
        'Pooler username is missing the project reference suffix. Set PG_OWNER_USER to owner_admin.<project-id> and PG_CASHIER_USER to cashier_counter1.<project-id>.',
        { cause: err }
      );
    }
    if (/EAUTHQUERY|user not found in the database/i.test(rawMsg)) {
      return new AppError(
        503,
        'DATABASE_AUTH_FAILED',
        'The configured database role was not found on the PostgreSQL server.',
        { cause: err }
      );
    }
    if (/tenant or user not found|circuit breaker|too many auth|password/i.test(rawMsg)) {
      return new AppError(
        503,
        'DATABASE_AUTH_FAILED',
        'Database pooler rejected the login. Verify your pooler host, role username, and password.',
        { cause: err }
      );
    }
    return new AppError(
      503,
      'DATABASE_UNAVAILABLE',
      'The database pooler reported a connection error. Please verify your database connection settings.',
      { cause: err }
    );
  }

  if (code === '42P01') {
    return new AppError(
      503,
      'DATABASE_SCHEMA_MISSING',
      'The database schema has not been initialized yet. Run the SQL scripts in database/ in order.',
      { cause: err }
    );
  }

  return new AppError(500, 'INTERNAL_ERROR', 'An unexpected server error occurred.', {
    cause: err,
  });
}
