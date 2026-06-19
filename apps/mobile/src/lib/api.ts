import { ApiResponse } from '@quant-os/shared-types';

import { config } from '../config';

// ─── Error class ────────────────────────────────────────────────────────────

export class ApiError extends Error {
  constructor(
    public code: string,
    public statusCode: number,
    message: string,
    public context?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

// ─── Auth store accessor (lazy import to avoid circular deps) ────────────────
// We resolve the store at call-time, not at module load time.
function getAuthStore() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../stores/auth.store') as {
    useAuthStore: {
      getState: () => {
        accessToken: string | null;
        clearAuth: () => void;
        setAuth: (user: { id: string; name: string; email: string; role: import('@quant-os/shared-types').UserRole }, token: string) => void;
      };
    };
  };
}

// ─── Navigation helper (lazy) ────────────────────────────────────────────────
function navigateToLogin() {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { router } = require('expo-router') as { router: { replace: (path: string) => void } };
    router.replace('/(auth)/login' as any);
  } catch {
    // Navigation may not be ready — clearAuth is sufficient; the layout will redirect
  }
}

// ─── Core request ───────────────────────────────────────────────────────────

type ErrorResponse = Partial<ApiResponse<unknown>> & {
  fields?: unknown;
  context?: unknown;
};

let isRefreshing = false;

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  skipRefresh = false
): Promise<T> {
  const url = `${config.API_URL}${path.startsWith('/') ? path : `/${path}`}`;

  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  // Inject Authorization header from in-memory store
  const { useAuthStore } = getAuthStore();
  const accessToken = useAuthStore.getState().accessToken;
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  let response: Response;
  try {
    response = await fetch(url, { ...options, headers, credentials: 'include' });
  } catch {
    throw new ApiError('NETWORK_ERROR', 0, 'Network request failed — check your connection');
  }

  // ── 401 handling: attempt cookie-based token refresh ──────────────────────
  if (response.status === 401 && !skipRefresh && !isRefreshing) {
    isRefreshing = true;
    try {
      const refreshed = await tryRefresh();
      if (refreshed) {
        isRefreshing = false;
        // Retry the original request with new token
        return apiRequest<T>(path, options, true);
      }
    } catch {
      // Refresh failed — fall through to clearAuth
    } finally {
      isRefreshing = false;
    }

    // Refresh failed — clear session and redirect to login
    useAuthStore.getState().clearAuth();
    navigateToLogin();
    throw new ApiError('UNAUTHORIZED', 401, 'Session expired. Please log in again.');
  }

  let json: ApiResponse<T> | ErrorResponse;
  try {
    json = await response.json();
  } catch {
    const code = response.ok ? 'INVALID_RESPONSE' : 'HTTP_ERROR';
    const message = response.ok ? 'Invalid JSON response' : response.statusText || 'API request failed';
    throw new ApiError(code, response.status, message);
  }

  if (!response.ok || json.success === false) {
    const errorMsg = json.message || 'API request failed';
    const errorCode = json.error || 'API_ERROR';
    const errorJson = json as ErrorResponse;
    const context = errorJson.fields ?? errorJson.context;
    throw new ApiError(errorCode, response.status, errorMsg, context);
  }

  return (json as ApiResponse<T>).data;
}

// ─── Token refresh via cookie ────────────────────────────────────────────────

interface RefreshResponse {
  access_token: string;
  user: { id: string; name: string; email: string; role: string };
}

async function tryRefresh(): Promise<boolean> {
  const url = `${config.API_URL}/auth/refresh`;
  const headers = new Headers({ 'Content-Type': 'application/json' });

  let response: Response;
  try {
    response = await fetch(url, { method: 'POST', headers, credentials: 'include' });
  } catch {
    return false;
  }

  if (!response.ok) return false;

  try {
    const json = (await response.json()) as ApiResponse<RefreshResponse>;
    if (!json.success || !json.data?.access_token) return false;

    const { useAuthStore } = getAuthStore();
    const { UserRole } = require('@quant-os/shared-types') as { UserRole: Record<string, string> };
    useAuthStore.getState().setAuth(
      {
        id: json.data.user.id,
        name: json.data.user.name,
        email: json.data.user.email,
        role: json.data.user.role as import('@quant-os/shared-types').UserRole,
      },
      json.data.access_token
    );
    return true;
  } catch {
    return false;
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

export async function get<T>(path: string, params?: Record<string, string>): Promise<T> {
  let urlPath = path;
  if (params && Object.keys(params).length > 0) {
    const searchParams = new URLSearchParams(params);
    urlPath += `?${searchParams.toString()}`;
  }
  return apiRequest<T>(urlPath, { method: 'GET' });
}

export async function post<T>(path: string, body: unknown): Promise<T> {
  return apiRequest<T>(path, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function patch<T>(path: string, body: unknown): Promise<T> {
  return apiRequest<T>(path, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}
