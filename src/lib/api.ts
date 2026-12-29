export interface ApiFieldError {
  field: string;
  message: string;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly field?: string;
  public readonly details?: ApiFieldError[];
  public readonly requestId?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    options?: { field?: string; details?: ApiFieldError[]; requestId?: string }
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.field = options?.field;
    this.details = options?.details;
    this.requestId = options?.requestId;
  }
}

// Keep the Bearer access token strictly in JavaScript memory (never localStorage/sessionStorage).
let inMemoryToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export type QueryValue = string | number | boolean | null | undefined;

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const base = path.startsWith('/api') ? path : `/api${path.startsWith('/') ? '' : '/'}${path}`;
  if (!query) return base;
  const params = new URLSearchParams();
  for (const [key, val] of Object.entries(query)) {
    if (val === undefined || val === null || val === '') continue;
    params.set(key, String(val));
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export async function apiRequest<T>(
  path: string,
  options?: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    query?: Record<string, QueryValue>;
    skipAuthRedirect?: boolean;
  }
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }

  let res: Response;
  try {
    res = await fetch(buildUrl(path, options?.query), {
      method: options?.method ?? 'GET',
      headers,
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Unable to reach the server. Check your connection and try again.');
  }

  const contentType = res.headers.get('content-type') ?? '';
  const payload = contentType.includes('application/json') ? await res.json().catch(() => null) : null;

  if (!res.ok) {
    const errObj = (payload as { error?: { code?: string; message?: string; field?: string; details?: ApiFieldError[]; requestId?: string } } | null)?.error;
    const apiErr = new ApiError(
      res.status,
      errObj?.code ?? 'REQUEST_FAILED',
      errObj?.message ?? `Request failed with status ${res.status}.`,
      {
        field: errObj?.field,
        details: errObj?.details,
        requestId: errObj?.requestId,
      }
    );

    if (
      res.status === 401 &&
      !options?.skipAuthRedirect &&
      unauthorizedHandler &&
      (apiErr.code === 'TOKEN_EXPIRED' || apiErr.code === 'TOKEN_REVOKED' || apiErr.code === 'ACCOUNT_INACTIVE' || apiErr.code === 'INVALID_TOKEN')
    ) {
      unauthorizedHandler();
    }
    throw apiErr;
  }

  return payload as T;
}

export async function apiDownloadCsv(
  path: string,
  filenameFallback: string,
  query?: Record<string, QueryValue>
): Promise<void> {
  const headers: Record<string, string> = {};
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  const res = await fetch(buildUrl(path, query), { headers });
  if (!res.ok) {
    const errBody = await res.json().catch(() => null);
    const message =
      (errBody as { error?: { message?: string } } | null)?.error?.message ??
      `Export failed with status ${res.status}.`;
    throw new ApiError(res.status, 'EXPORT_FAILED', message);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') ?? '';
  const match = disposition.match(/filename="([^"]+)"/i);
  const filename = match?.[1] ?? filenameFallback;

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
