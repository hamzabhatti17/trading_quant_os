# Design Document: Frontend Auth System

## Overview

This feature adds a complete client-side authentication layer to the Quant OS web application. It encompasses a Zustand-based in-memory token store, automatic token refresh with 401 interception, a full-page login form, route protection via dashboard layout guards, and a user menu with logout functionality — all aligned with the existing dark-themed design system.

The backend auth API (`/api/auth/login`, `/api/auth/refresh`, `/api/auth/logout`, `/api/auth/me`) is already complete. This is purely frontend work: wiring state management, API middleware, UI components, and layout guards together into a cohesive, secure auth flow.

The access token is kept exclusively in Zustand memory (never `localStorage` or `sessionStorage`). The `HttpOnly` refresh-token cookie is managed entirely by the browser and the backend — the frontend never reads or writes it directly.

---

## Architecture

```mermaid
graph TD
    subgraph Browser Memory
        Z[Zustand AuthStore<br/>user · accessToken · isAuthenticated]
    end

    subgraph Next.js App
        MW[middleware.ts<br/>Ensures /login accessible]
        AL[Auth Layout<br/>/app/(auth)/layout.tsx]
        LP[Login Page<br/>/app/(auth)/login/page.tsx]
        DL[Dashboard Layout<br/>/app/(dashboard)/layout.tsx]
        UM[UserMenu Component<br/>/components/layout/user-menu.tsx]
        API[apiRequest()<br/>/lib/api.ts]
    end

    subgraph Backend API
        LOGIN[POST /api/auth/login]
        REFRESH[POST /api/auth/refresh]
        LOGOUT[POST /api/auth/logout]
        ME[GET /api/auth/me]
    end

    subgraph Browser Cookies
        RC[refresh_token cookie<br/>HttpOnly · SameSite=Strict]
    end

    LP -->|submit credentials| LOGIN
    LOGIN -->|access_token + user| Z
    LOGIN -->|set HttpOnly cookie| RC

    DL -->|on mount: GET /me| ME
    ME -->|401 → redirect /login| LP
    ME -->|200 → update store| Z

    API -->|reads token| Z
    API -->|401 → POST /refresh| REFRESH
    REFRESH -->|reads/rotates cookie| RC
    REFRESH -->|new access_token| Z
    REFRESH -->|fail → clearAuth + redirect| LP

    UM -->|POST /logout| LOGOUT
    LOGOUT -->|clearAuth + redirect /login| LP
    LOGOUT -->|clear cookie| RC

    MW -->|passes through| DL
    MW -->|passes through| AL
```

---

## Sequence Diagrams

### Login Flow

```mermaid
sequenceDiagram
    actor User
    participant LP as Login Page
    participant API as apiRequest()
    participant BE as POST /api/auth/login
    participant Store as AuthStore (Zustand)
    participant Router as Next.js Router

    User->>LP: Enter email + password, click Login
    LP->>LP: setLoading(true)
    LP->>API: POST /api/auth/login {email, password}
    API->>BE: fetch (no auth header)
    BE-->>API: 200 {access_token, expires_in, user}
    API-->>LP: {access_token, user}
    LP->>Store: setAuth(user, access_token)
    LP->>Router: push('/')
    BE-->>LP: (browser stores HttpOnly refresh_token cookie automatically)
```

### Silent Token Refresh Flow (401 Interception)

```mermaid
sequenceDiagram
    participant Caller as Any Component
    participant API as apiRequest()
    participant Store as AuthStore
    participant RefreshBE as POST /api/auth/refresh
    participant OrigBE as Original API Endpoint
    participant Router as Next.js Router

    Caller->>API: apiRequest(path, options)
    API->>OrigBE: fetch with Authorization: Bearer {token}
    OrigBE-->>API: 401 Unauthorized

    API->>RefreshBE: POST /api/auth/refresh (cookie sent automatically)
    alt Refresh succeeds
        RefreshBE-->>API: 200 {access_token}
        API->>Store: setAuth(existingUser, newToken)
        API->>OrigBE: retry original request with new token
        OrigBE-->>API: 200 {data}
        API-->>Caller: data
    else Refresh fails (expired/revoked)
        RefreshBE-->>API: 401
        API->>Store: clearAuth()
        API->>Router: redirect('/login')
    end
```

### Page Refresh / Auth Guard Flow

```mermaid
sequenceDiagram
    participant User
    participant DL as Dashboard Layout
    participant API as apiRequest()
    participant ME as GET /api/auth/me
    participant Store as AuthStore
    participant Router as Next.js Router

    User->>DL: Navigate to any /dashboard route
    DL->>DL: Show loading spinner (auth not yet confirmed)
    DL->>API: GET /api/auth/me (token may be null after page refresh)
    API->>ME: fetch — no Bearer token on first load (token was in memory)
    ME-->>API: 401 → apiRequest intercepts → POST /api/auth/refresh
    Note over ME: refresh_token cookie sent automatically
    ME-->>API: 200 {access_token}  (new token from refresh)
    API->>Store: setAuth(user, access_token)
    API->>ME: retry GET /api/auth/me with new token
    ME-->>API: 200 {user}
    DL->>Store: update store with fresh user
    DL->>DL: Hide spinner, show sidebar + content
```

### Logout Flow

```mermaid
sequenceDiagram
    actor User
    participant UM as UserMenu
    participant API as apiRequest()
    participant BE as POST /api/auth/logout
    participant Store as AuthStore
    participant Router as Next.js Router

    User->>UM: Click "Logout"
    UM->>API: POST /api/auth/logout
    API->>BE: fetch with Authorization: Bearer {token}
    BE-->>API: 200 (clears refresh_token cookie server-side)
    UM->>Store: clearAuth()
    UM->>Router: push('/login')
```

---

## Components and Interfaces

### Component 1: AuthStore (`stores/auth.store.ts`)

**Purpose**: Single source of truth for authentication state. Holds the access token in memory only — no persistence.

**Interface**:
```typescript
interface AuthState {
  user: {
    id: string
    name: string
    email: string
    role: UserRole
  } | null
  accessToken: string | null   // memory only — never localStorage
  isAuthenticated: boolean
  isLoading: boolean
  setAuth: (user: AuthState['user'], token: string) => void
  clearAuth: () => void
  setLoading: (v: boolean) => void
}
```

**Responsibilities**:
- Store authenticated user profile and access token in Zustand memory
- Expose `setAuth` to set both user and token atomically
- Expose `clearAuth` to reset all auth state to unauthenticated defaults
- Expose `setLoading` for login form loading state
- Derive `isAuthenticated` from presence of `user` + `accessToken`
- Never use `zustand/persist` — token must not survive page refresh

---

### Component 2: `apiRequest()` Enhancement (`lib/api.ts`)

**Purpose**: Transparently attach Authorization headers and silently refresh tokens on 401 responses before retrying.

**Interface**:
```typescript
// Extended apiRequest — same external signature, new internal behavior
async function apiRequest<T>(path: string, options?: RequestInit): Promise<T>

// Internal helpers (not exported)
async function attemptRefresh(): Promise<string>   // returns new access_token
function redirectToLogin(): void
```

**Responsibilities**:
- Read `accessToken` from `useAuthStore.getState()` on every call
- Attach `Authorization: Bearer {token}` header if token is present
- On 401 response:
  - Call `POST /api/auth/refresh` — browser sends `refresh_token` cookie automatically
  - On success: call `store.setAuth(existingUser, newToken)`, retry original request
  - On failure: call `store.clearAuth()`, redirect to `/login`
- Skip retry loop for the `/auth/refresh` endpoint itself to prevent infinite loops
- Skip Authorization header for login endpoint (`/auth/login`)

---

### Component 3: Login Page (`app/(auth)/login/page.tsx`)

**Purpose**: Full-page centered login form with dark theme. Entry point for unauthenticated users.

**Interface**:
```typescript
// Server Component page — no props
export default function LoginPage(): JSX.Element

// Internal form state
interface LoginFormState {
  email: string
  password: string
  error: string | null
  isSubmitting: boolean
}
```

**Responsibilities**:
- Redirect to `/` if user is already authenticated (check store on mount)
- Render centered form: QUANT OS logo (accent-blue, mono font), subtitle, email + password fields, submit button
- Show full-width loading state on button during submission
- Call `POST /api/auth/login` on form submit
- On success: `setAuth(user, access_token)` → `router.push('/')`
- On 401: display `"Invalid email or password"` in red below button
- On other errors: display error message

---

### Component 4: Auth Layout (`app/(auth)/layout.tsx`)

**Purpose**: Minimal wrapper for auth pages (login). No sidebar, no top bar — just centered dark bg.

**Interface**:
```typescript
export default function AuthLayout({
  children,
}: {
  children: React.ReactNode
}): JSX.Element
```

**Responsibilities**:
- Render a full-screen dark background (`bg-bg-base`)
- Center children vertically and horizontally
- No navigation chrome — completely clean slate

---

### Component 5: Dashboard Layout Auth Guard (`app/(dashboard)/layout.tsx`)

**Purpose**: Protect all dashboard routes by verifying auth on every mount (critical after page refresh when token is lost from memory).

**Interface**:
```typescript
// Addition to existing DashboardLayout — new auth guard hook
function useAuthGuard(): { authConfirmed: boolean }
```

**Responsibilities**:
- On mount: call `GET /api/auth/me` (triggers silent refresh via `apiRequest` if token is missing)
- If `GET /me` succeeds: update store with fresh user, set `authConfirmed = true`, render children
- If `GET /me` fails (both token and refresh cookie exhausted): redirect to `/login`
- Render full-screen loading spinner while auth check is in progress — do not flash sidebar

---

### Component 6: UserMenu (`components/layout/user-menu.tsx`)

**Purpose**: Top-bar right-side user widget showing avatar, name/role/email, and logout action.

**Interface**:
```typescript
// No props — reads from AuthStore directly
export function UserMenu(): JSX.Element

interface UserMenuState {
  isOpen: boolean
}
```

**Responsibilities**:
- Display avatar circle with user's first initial, colored by role:
  - `admin` → `bg-accent-blue`
  - `editor` → `bg-accent-green`
  - `viewer` → `bg-accent-orange`
- Toggle dropdown on avatar click
- Dropdown shows: full name + role badge, email (muted), divider, Logout button
- Logout: `POST /api/auth/logout` → `clearAuth()` → `router.push('/login')`
- Close dropdown on outside click (focus trap not required)

---

### Component 7: Next.js Middleware (`middleware.ts`)

**Purpose**: Minimal route-level config. Since access tokens live in memory (not cookies), the middleware cannot perform token validation — auth enforcement is handled by the dashboard layout guard.

**Interface**:
```typescript
export function middleware(request: NextRequest): NextResponse
export const config: { matcher: string[] }
```

**Responsibilities**:
- Match only `/(dashboard)/(.*)` routes
- Pass all requests through — actual auth check is in the layout
- Ensure `/login` is always accessible without any redirect logic here

---

## Data Models

### AuthStore State

```typescript
interface AuthUser {
  id: string       // UUID
  name: string     // display name
  email: string    // user's email
  role: UserRole   // 'admin' | 'editor' | 'viewer'
}

// UserRole from @quant-os/shared-types
enum UserRole {
  Admin  = 'admin',
  Editor = 'editor',
  Viewer = 'viewer',
}
```

### API Response: POST /api/auth/login

```typescript
// data field of ApiResponse<LoginResponse>
interface LoginResponse {
  access_token: string
  expires_in: number   // seconds
  user: {
    id: string
    name: string
    email: string
    role: UserRole
  }
}
```

### API Response: POST /api/auth/refresh

```typescript
// data field of ApiResponse<RefreshResponse>
interface RefreshResponse {
  access_token: string
  expires_in: number
}
```

### API Response: GET /api/auth/me

```typescript
// data field of ApiResponse<MeResponse>
interface MeResponse {
  id: string
  name: string
  email: string
  role: UserRole
  last_login_at: string | null
}
```

---

## Error Handling

### Error Scenario 1: Invalid Credentials

**Condition**: `POST /api/auth/login` returns 401  
**Response**: Display `"Invalid email or password"` message in red below the login button  
**Recovery**: User corrects credentials and resubmits; no redirect

### Error Scenario 2: Expired Refresh Token

**Condition**: `POST /api/auth/refresh` returns 401 during the 401 intercept in `apiRequest`  
**Response**: Call `clearAuth()`, redirect to `/login`  
**Recovery**: User logs in again; a fresh refresh token cookie is issued

### Error Scenario 3: Dashboard Load with Stale/No Token

**Condition**: User navigates to a dashboard route after page refresh (token lost from memory)  
**Response**: Dashboard layout shows loading spinner, calls `GET /me` → triggers silent refresh → if refresh cookie still valid, auth is restored transparently  
**Recovery**: No user action required; if refresh also fails, redirect to `/login`

### Error Scenario 4: Network Error During Login

**Condition**: `fetch` throws or returns a non-JSON response during login  
**Response**: Catch `ApiError` in login form, display the error message  
**Recovery**: User retries; loading state is cleared

### Error Scenario 5: Logout While Already Unauthenticated

**Condition**: `POST /api/auth/logout` returns 401 (access token already expired)  
**Response**: Still call `clearAuth()` and redirect to `/login` — a failed logout should still clear local state  
**Recovery**: User is on login page

---

## Testing Strategy

### Unit Testing Approach

- AuthStore: verify `setAuth` sets user + token + `isAuthenticated: true`; verify `clearAuth` resets all fields to null/false
- `apiRequest` token injection: mock `useAuthStore.getState()`, assert `Authorization` header is set
- Login page: render form, submit with valid/invalid data, assert store calls and redirect

### Property-Based Testing Approach

**Property Test Library**: `fast-check`

- **Token injection invariant**: For any non-empty token string in the store, `apiRequest` always includes `Authorization: Bearer {token}` in the headers
- **clearAuth idempotency**: Calling `clearAuth()` multiple times always results in the same unauthenticated state
- **Role color mapping**: For any valid `UserRole` value, `UserMenu` always renders a non-empty CSS class for the avatar

### Integration Testing Approach

- Login → dashboard flow: mock `/login` to return 200 with user+token, assert store is populated and router pushes to `/`
- Refresh intercept: mock primary request to return 401, mock `/refresh` to return 200, assert original request is retried with new token
- Auth guard redirect: mock `/me` to return 401 (refresh also fails), assert redirect to `/login`

---

## Security Considerations

- **No token in storage**: Access token stored exclusively in Zustand memory. Lost on page refresh by design — refresh cookie re-issues it transparently.
- **HttpOnly refresh cookie**: The `refresh_token` cookie is `HttpOnly`, `SameSite=Strict`, and `Secure` (production). The frontend cannot read or tamper with it.
- **No token leakage in URLs**: Tokens are only transmitted via `Authorization` header and `HttpOnly` cookie — never as query params.
- **Retry loop prevention**: `apiRequest` must not send the `Authorization` header to `/auth/refresh` and must not retry if the refresh request itself returns 401.
- **Already-authenticated redirect**: Login page checks store on mount and redirects to `/` if the user is already authenticated — prevents redundant re-login.
- **Logout invalidation**: `POST /api/auth/logout` revokes the refresh token server-side before clearing local state.

---

## Correctness Properties

These properties must hold at all times throughout the auth system:

### Property 1: Token memory exclusivity

`accessToken` is never written to `localStorage`, `sessionStorage`, or any cookie. It exists only in the Zustand store's in-memory state. After `setAuth(user, token)`, `localStorage.getItem` and `sessionStorage.getItem` for any auth-related key return `null`.

### Property 2: Authenticated state consistency

`isAuthenticated === true` if and only if both `user !== null` and `accessToken !== null`. These three fields are always set atomically via `setAuth` / `clearAuth`. There is no reachable state where `isAuthenticated` is `true` but `user` or `accessToken` is `null`.

### Property 3: clearAuth idempotency

Calling `clearAuth()` any number of times produces the same result: `{ user: null, accessToken: null, isAuthenticated: false, isLoading: false }`. The state after one call is identical to the state after N calls.

### Property 4: Authorization header presence

For every `apiRequest` call where `accessToken` is non-null, the outgoing `Authorization` header is `"Bearer {accessToken}"`. For calls where `accessToken` is null, no `Authorization` header is added.

### Property 5: Refresh loop safety

The 401 → refresh → retry path is triggered at most once per `apiRequest` call. If the retry also returns 401, the request fails immediately with no further refresh attempts.

### Property 6: Refresh endpoint exemption

`apiRequest` never appends an `Authorization` header when calling `/api/auth/refresh`, and never retries a 401 on that endpoint itself.

### Property 7: Login redirect on already-authenticated

If `isAuthenticated === true` when the login page mounts, the user is redirected to `/` before the form renders. The login form is never displayed to an already-authenticated user.

### Property 8: Dashboard guard completeness

No dashboard route renders its content (sidebar + children) until `GET /api/auth/me` returns 200. If the auth check fails and all refresh attempts are exhausted, the user is redirected to `/login`.

### Property 9: Role-color mapping totality

For every possible `UserRole` value (`admin`, `editor`, `viewer`), the `UserMenu` avatar renders a distinct, non-empty background color class. No `UserRole` value produces an unstyled or missing avatar.

### Property 10: Logout state clearance

After a logout action, `clearAuth()` is always called and the user is always redirected to `/login`, even if `POST /api/auth/logout` itself returns an error (e.g., 401 expired token).

---

## Dependencies

| Dependency | Purpose | Already in project |
|---|---|---|
| `zustand` | Auth state store | ✅ Yes (`system.store.ts`, etc.) |
| `@quant-os/shared-types` | `UserRole`, `User`, `AuthTokens` types | ✅ Yes |
| `next/navigation` (`useRouter`) | Programmatic redirects | ✅ Yes |
| `@tanstack/react-query` | Optional: wrap `GET /me` in `useQuery` in dashboard layout | ✅ Yes |
| `lucide-react` | Icons (e.g., spinner, user circle) | ✅ Yes |
| `fast-check` | Property-based testing | ⚠️ Check if installed |
