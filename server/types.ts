export type AppRole = 'ADMIN' | 'CASHIER';

export interface AuthUser {
  userId: number;
  username: string;
  fullName: string;
  role: AppRole;
  tokenId: string;
  tokenExp: number;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    field?: string;
    details?: Array<{ field: string; message: string }>;
    requestId?: string;
  };
}

export interface PaginationMeta {
  limit: number;
  offset: number;
  total: number;
  hasMore: boolean;
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      user?: AuthUser;
    }
  }
}
