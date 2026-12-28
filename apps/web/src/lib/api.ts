import { ApiResponse, UserRole } from '@quant-os/shared-types';
import { config } from './config';
import { useAuthStore } from '../stores/auth.store';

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

type ErrorResponse = Partial<ApiResponse<unknown>> & {
  fields?: unknown;
  context?: unknown;
  statusCode?: number;
};

// Requests that fail together share one refresh.
let refreshing: Promise<boolean> | null = null;

function navigateToLogin() {
  if (typeof window !== 'undefined') {
    const path = window.location.pathname;
    if (path !== '/login' && path !== '/signup') {
      window.location.href = '/login';
    }
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  skipRefresh = false
): Promise<T> {
  const url = `${config.API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  // Inject Authorization header from the store
  const accessToken = useAuthStore.getState().accessToken;
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      headers,
      credentials: 'include',
    });
  } catch {
    throw new ApiError('NETWORK_ERROR', 0, 'Network request failed — check your connection');
  }

  // Handle 401 Unauthorized: try to refresh the token via HTTP-only cookie
  if (
    response.status === 401 &&
    !skipRefresh &&
    path !== '/auth/login' &&
    path !== '/auth/register' &&
    path !== '/auth/refresh'
  ) {
    // Throws when the server could not be asked; the session may still be good then.
    if (await refreshSession()) return apiRequest<T>(path, options, true);

    // Refresh refused - clear authentication and redirect to login
    useAuthStore.getState().clearAuth();
    navigateToLogin();
    throw new ApiError('UNAUTHORIZED', 401, 'Session expired. Please log in again.');
  }

  let json: ApiResponse<T> | ErrorResponse;
  try {
    json = await response.json();
  } catch {
    const code = response.ok ? 'INVALID_RESPONSE' : 'HTTP_ERROR';
    const message = response.ok
      ? 'Invalid JSON response'
      : response.statusText || 'API request failed';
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

interface RefreshResponse {
  access_token: string;
}

export interface AccountResponse {
  id: string;
  name: string;
  email: string;
  role: string;
}

/**
 * Get a new access token from the login cookie. False only when the server
 * refused the session; throws when it could not be reached.
 */
export function refreshSession(): Promise<boolean> {
  refreshing ??= tryRefresh().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function tryRefresh(): Promise<boolean> {
  const url = `${config.API_BASE_URL}/auth/refresh`;
  const headers = new Headers({ 'Content-Type': 'application/json' });

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      credentials: 'include',
    });
  } catch {
    throw new ApiError('NETWORK_ERROR', 0, 'Network request failed — check your connection');
  }

  if (response.status === 429 || response.status >= 500) {
    throw new ApiError('SERVER_UNAVAILABLE', response.status, 'The server is not available right now');
  }
  if (!response.ok) return false;

  const json = (await response.json()) as ApiResponse<RefreshResponse>;
  const token = json.data?.access_token;
  if (!json.success || !token) return false;

  const meResponse = await fetch(`${config.API_BASE_URL}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
    credentials: 'include',
  });
  if (!meResponse.ok) {
    throw new ApiError('SERVER_UNAVAILABLE', meResponse.status, 'Could not load your account');
  }
  const me = ((await meResponse.json()) as ApiResponse<AccountResponse>).data;
  useAuthStore
    .getState()
    .setAuth({ id: me.id, name: me.name, email: me.email, role: me.role as UserRole }, token);
  return true;
}

export async function get<T>(path: string, params?: Record<string, string>): Promise<T> {
  let urlPath = path;
  if (params) {
    const searchParams = new URLSearchParams(params);
    urlPath += `?${searchParams.toString()}`;
  }
  return apiRequest<T>(urlPath, { method: 'GET' });
}

export async function post<T>(path: string, body?: unknown): Promise<T> {
  return apiRequest<T>(path, {
    method: 'POST',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

export async function patch<T>(path: string, body?: unknown): Promise<T> {
  return apiRequest<T>(path, {
    method: 'PATCH',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

export async function del<T>(path: string): Promise<T> {
  return apiRequest<T>(path, {
    method: 'DELETE',
  });
}

