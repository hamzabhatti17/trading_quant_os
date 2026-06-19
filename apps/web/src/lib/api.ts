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

let isRefreshing = false;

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
    !isRefreshing &&
    path !== '/auth/login' &&
    path !== '/auth/register' &&
    path !== '/auth/refresh'
  ) {
    isRefreshing = true;
    try {
      const refreshed = await tryRefresh();
      if (refreshed) {
        isRefreshing = false;
        // Retry the original request
        return apiRequest<T>(path, options, true);
      }
    } catch {
      // Ignore and let it fall through
    } finally {
      isRefreshing = false;
    }

    // Refresh failed - clear authentication and redirect to login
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
  user: { id: string; name: string; email: string; role: string };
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
    return false;
  }

  if (!response.ok) return false;

  try {
    const json = (await response.json()) as ApiResponse<RefreshResponse>;
    if (!json.success || !json.data?.access_token) return false;

    // Fetch full user details to populate store (e.g. by decoding jwt or using custom details)
    // Here we can decode the token or do a GET /auth/me or just set auth.
    // Let's call /auth/me directly to get full details, or we can just fetch /me.
    // Let's query /auth/me.
    const meUrl = `${config.API_BASE_URL}/auth/me`;
    const meResponse = await fetch(meUrl, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${json.data.access_token}`
      },
      credentials: 'include'
    });

    if (meResponse.ok) {
      const meJson = await meResponse.json();
      if (meJson.success && meJson.data) {
        useAuthStore.getState().setAuth(
          {
            id: meJson.data.id,
            name: meJson.data.name,
            email: meJson.data.email,
            role: meJson.data.role as UserRole,
          },
          json.data.access_token
        );
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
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

