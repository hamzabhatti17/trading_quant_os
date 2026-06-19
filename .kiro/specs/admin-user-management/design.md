# Design Document: Admin User Management

## Overview

A full-stack admin-only feature that lets users with the `admin` role view, create, and manage all users in quant-os. The feature adds a dedicated `/admin/users` page to the Next.js dashboard and a new `/api/users` route group to the Fastify API, wired up with role-gated actions: create user, change role, toggle active status, and reset password.

All mutations require admin authentication. Self-targeting guard rails prevent an admin from deactivating or changing the role of their own account. Session invalidation is used to force immediate logout on deactivation or password reset.

---

## Architecture

```mermaid
graph TD
    A[Browser: /admin/users page] -->|Bearer token| B[Fastify API: /api/users]
    B --> C[requireRole admin preHandler]
    C --> D[UsersService]
    D --> E[Drizzle ORM / PostgreSQL users table]
    D --> F[Drizzle ORM / PostgreSQL user_sessions table]
    B -->|self-guard check| G[request.user.id vs params.id]
    A -->|React Query mutations| H[useUsers hook]
    H -->|invalidateQueries users| A
```

The web side uses React Query for data fetching and mutation, following the exact same pattern as `use-strategies.ts`. The API side follows the same route/service split seen in `strategies.routes.ts` + `StrategiesService`.

---

## Sequence Diagrams

### List Users

```mermaid
sequenceDiagram
    participant P as Page (Admin)
    participant H as useUsers hook
    participant A as GET /api/users
    participant DB as PostgreSQL

    P->>H: mount, queryKey ['users']
    H->>A: GET /api/users (Bearer token)
    A->>A: authenticate + requireRole('admin')
    A->>DB: SELECT id, name, email, role, is_active, last_login_at, created_at FROM users
    DB-->>A: rows (no password_hash)
    A-->>H: { success: true, data: User[] }
    H-->>P: renders table
```

### Create User

```mermaid
sequenceDiagram
    participant P as AddUserSheet
    participant H as useCreateUser mutation
    participant A as POST /api/users
    participant DB as PostgreSQL

    P->>H: submit { name, email, password, role }
    H->>A: POST /api/users
    A->>A: validate role enum
    A->>DB: bcrypt.hash(password, 10)
    A->>DB: INSERT INTO users
    DB-->>A: created row
    A-->>H: { success: true, data: User }
    H->>H: invalidateQueries(['users'])
    H-->>P: close sheet, show toast "User created"
```

### Change Role

```mermaid
sequenceDiagram
    participant P as ChangeRoleDropdown
    participant H as useChangeRole mutation
    participant A as PATCH /api/users/:id/role
    participant DB as PostgreSQL

    P->>H: { role: newRole } after confirmation dialog
    H->>A: PATCH /api/users/:id/role
    A->>A: self-guard: throw 400 if request.user.id === params.id
    A->>DB: UPDATE users SET role = newRole WHERE id = :id
    DB-->>A: updated row
    A-->>H: { success: true, data: User }
    H->>H: invalidateQueries(['users'])
    H-->>P: toast "Role updated"
```

### Deactivate / Activate User

```mermaid
sequenceDiagram
    participant P as DeactivateButton
    participant H as useToggleActive mutation
    participant A as PATCH /api/users/:id/active
    participant DB as PostgreSQL

    P->>H: { is_active: false } after confirmation dialog
    H->>A: PATCH /api/users/:id/active
    A->>A: self-guard: throw 400 if request.user.id === params.id
    A->>DB: UPDATE users SET is_active = false WHERE id = :id
    A->>DB: DELETE FROM user_sessions WHERE user_id = :id
    DB-->>A: rows deleted (force logout)
    A-->>H: { success: true, data: User }
    H->>H: invalidateQueries(['users'])
    H-->>P: toast "User deactivated — they have been logged out"
```

### Reset Password

```mermaid
sequenceDiagram
    participant P as ResetPasswordModal
    participant H as useResetPassword mutation
    participant A as POST /api/users/:id/reset-password
    participant DB as PostgreSQL

    P->>H: { new_password: "..." } (min 8 chars)
    H->>A: POST /api/users/:id/reset-password
    A->>DB: bcrypt.hash(new_password, 10)
    A->>DB: UPDATE users SET password_hash = hash WHERE id = :id
    A->>DB: DELETE FROM user_sessions WHERE user_id = :id
    DB-->>A: done (force re-login)
    A-->>H: { success: true }
    H->>H: invalidateQueries(['users'])
    H-->>P: toast "Password reset — user will need to re-login"
```

---

## Components and Interfaces

### API Layer

#### `UsersService`

**File**: `apps/api/src/routes/users/users.service.ts`

**Purpose**: Encapsulates all database operations for user management. Instantiated per-request with `request.server.db`, matching the `StrategiesService` pattern.

```typescript
interface UsersService {
  listAll(): Promise<UserRow[]>
  create(body: CreateUserBody): Promise<UserRow>
  changeRole(id: string, role: UserRole): Promise<UserRow>
  toggleActive(id: string, isActive: boolean): Promise<UserRow>
  resetPassword(id: string, newPassword: string): Promise<void>
}

// UserRow — shape returned by all endpoints (no password_hash)
interface UserRow {
  id: string
  name: string
  email: string
  role: 'admin' | 'editor' | 'viewer'
  is_active: boolean
  last_login_at: Date | null
  created_at: Date
}
```

#### `users.routes.ts`

**File**: `apps/api/src/routes/users/users.routes.ts`

**Purpose**: Fastify plugin registering all `/users` endpoints, all protected by `requireRole('admin')` at the route group level.

```typescript
interface UsersRoutesPlugin extends FastifyPluginAsync {
  // GET /        → listAll
  // POST /       → create
  // PATCH /:id/role    → changeRole
  // PATCH /:id/active  → toggleActive
  // POST  /:id/reset-password → resetPassword
}
```

#### Zod Validation Schemas

**File**: `apps/api/src/routes/users/users.schema.ts`

```typescript
const CreateUserBody = z.object({
  name: z.string().min(1).max(100),
  email: z.string().email(),
  password: z.string().min(8),
  role: z.enum(['admin', 'editor', 'viewer']),
})

const ChangeRoleBody = z.object({
  role: z.enum(['admin', 'editor', 'viewer']),
})

const ToggleActiveBody = z.object({
  is_active: z.boolean(),
})

const ResetPasswordBody = z.object({
  new_password: z.string().min(8),
})
```

---

### Web Layer

#### `useUsers` hook

**File**: `apps/web/src/hooks/use-users.ts`

**Purpose**: All React Query queries and mutations for user management, following the `use-strategies.ts` pattern.

```typescript
// Query
function useUsers(): UseQueryResult<User[], ApiError>

// Mutations
function useCreateUser(): UseMutationResult<User, ApiError, CreateUserInput>
function useChangeRole(id: string): UseMutationResult<User, ApiError, { role: UserRole }>
function useToggleActive(id: string): UseMutationResult<User, ApiError, { is_active: boolean }>
function useResetPassword(id: string): UseMutationResult<{ success: true }, ApiError, { new_password: string }>
```

All mutations call `queryClient.invalidateQueries({ queryKey: ['users'] })` on success.

#### `UsersPage`

**File**: `apps/web/src/app/(dashboard)/admin/users/page.tsx`

**Purpose**: The admin-only page component. Reads the current user from the `/api/auth/me` query (already available via React Query cache). Redirects non-admins to `/` via `useRouter`.

```typescript
// Component structure
export default function UsersPage(): JSX.Element
  // State: addUserSheetOpen, confirmDialog, resetPasswordModal
  // Data: useUsers(), useQuery(['me']) for currentUser
  // Renders: PageHeader + AddUserButton | UsersTable
```

#### `AddUserSheet`

A slide-in `Sheet` (right side) with a form for creating a new user.

```typescript
interface AddUserSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
}
// Form fields: name (text), email (email), password (password, min 8), role (Select)
// Submit: calls useCreateUser mutation
```

#### `UsersTable`

The main table rendering all users.

```typescript
interface UsersTableProps {
  users: User[]
  currentUserId: string
  isLoading: boolean
  onChangeRole: (user: User, newRole: UserRole) => void
  onToggleActive: (user: User) => void
  onResetPassword: (user: User) => void
}
```

#### `ConfirmDialog`

Reusable confirmation modal (wraps the existing `Dialog` component).

```typescript
interface ConfirmDialogProps {
  open: boolean
  title: string
  description: string
  confirmLabel?: string
  variant?: 'default' | 'destructive'
  onConfirm: () => void
  onCancel: () => void
  isLoading?: boolean
}
```

#### `ResetPasswordModal`

Small dialog with a controlled `new_password` input.

```typescript
interface ResetPasswordModalProps {
  open: boolean
  user: User | null
  onConfirm: (newPassword: string) => void
  onCancel: () => void
  isLoading?: boolean
}
```

---

## Data Models

### `User` (existing in `@quant-os/shared-types`)

The `User` interface already exists in `packages/shared-types/src/auth.types.ts` with all the fields needed by this feature: `id`, `name`, `email`, `role`, `is_active`, `last_login_at`, `created_at`. No changes to shared types are required.

### `CreateUserInput` (new addition to shared types)

```typescript
// packages/shared-types/src/auth.types.ts (append)
export interface CreateUserInput {
  name: string      // 1–100 chars
  email: string     // valid email, must be unique
  password: string  // min 8 chars, hashed server-side
  role: UserRole
}
```

**Validation Rules**:
- `name`: non-empty, max 100 characters
- `email`: valid email format; must be unique in `users` table (DB unique constraint already exists)
- `password`: minimum 8 characters; hashed with bcrypt cost 10 before storage
- `role`: must be one of `admin | editor | viewer`

---

## Key Functions with Formal Specifications

### `UsersService.listAll()`

```typescript
async listAll(): Promise<UserRow[]>
```

**Preconditions:**
- DB connection is available via `this.db`

**Postconditions:**
- Returns all rows from `users` table
- `password_hash` is never included in any returned row
- Result may be empty array (no users)
- Rows ordered by `created_at DESC` (most recent first)

### `UsersService.create(body)`

```typescript
async create(body: CreateUserBody): Promise<UserRow>
```

**Preconditions:**
- `body` passes Zod schema validation
- `body.role` is a valid `UserRole` enum value

**Postconditions:**
- If `body.email` already exists in DB → throws `AppError(EMAIL_CONFLICT, 409)`
- Password is bcrypt-hashed at cost 10 before insert
- Returns inserted row without `password_hash`
- Newly created user is inactive-capable but defaults to `is_active = true`

**Error path:**
- Catches `DatabaseError` with code `'23505'` (PostgreSQL unique violation on `email`) and re-throws as a `409 EMAIL_CONFLICT` `AppError`

### `UsersService.changeRole(id, role)`

```typescript
async changeRole(id: string, role: UserRole): Promise<UserRow>
```

**Preconditions:**
- `id` is a valid UUID of an existing user (route validates; throws 404 if not found)
- Self-guard enforced at route layer: caller's `request.user.id !== id`

**Postconditions:**
- `users.role` updated to `role` for the given `id`
- Returns updated row without `password_hash`
- Existing sessions are NOT deleted (role change takes effect on next token refresh — acceptable per spec, max 15 min lag)

### `UsersService.toggleActive(id, isActive)`

```typescript
async toggleActive(id: string, isActive: boolean): Promise<UserRow>
```

**Preconditions:**
- `id` is a valid UUID of an existing user
- Self-guard enforced at route layer

**Postconditions:**
- `users.is_active` updated to `isActive`
- If `isActive === false`: all rows in `user_sessions` where `user_id = id` are deleted (forces immediate logout)
- If `isActive === true`: no session changes (re-activation, user logs in fresh)
- Returns updated row without `password_hash`

### `UsersService.resetPassword(id, newPassword)`

```typescript
async resetPassword(id: string, newPassword: string): Promise<void>
```

**Preconditions:**
- `id` is a valid UUID of an existing user
- `newPassword.length >= 8` (validated by Zod schema before reaching service)

**Postconditions:**
- `password_hash` updated with bcrypt hash of `newPassword` (cost 10)
- All rows in `user_sessions` where `user_id = id` are deleted (forces re-login)
- Returns nothing; route returns `{ success: true }`

---

## Algorithmic Pseudocode

### Main Route Handler Pattern

```pascal
PROCEDURE handleAdminRoute(request, reply)
  // Pre-handler chain (applied at route group level)
  SEQUENCE
    authenticate(request)            // validates Bearer token → sets request.user
    requireRole('admin')(request)    // throws 403 if role ≠ admin
  END SEQUENCE
  
  service ← new UsersService(request.server.db)
  
  result ← service.executeOperation(request.params, request.body)
  
  RETURN { success: true, data: result, requestId: request.id }
END PROCEDURE
```

### Create User Algorithm

```pascal
ALGORITHM createUser(body)
INPUT: body = { name, email, password, role }
OUTPUT: UserRow (without password_hash)

BEGIN
  ASSERT body passes CreateUserBody Zod schema
  
  hash ← await bcrypt.hash(body.password, 10)
  
  TRY
    row ← await db.insert(users).values({
      name: body.name,
      email: body.email,
      password_hash: hash,
      role: body.role,
      is_active: true
    }).returning(USER_SAFE_COLUMNS)
    
    RETURN row[0]
  CATCH DatabaseError WHERE code = '23505'
    THROW AppError(EMAIL_CONFLICT, 'Email already in use', 409)
  END TRY
END
```

**Preconditions:**
- `body` validated before calling (Zod schema on route layer)
- `bcrypt` available and configured

**Postconditions:**
- Row inserted and returned without `password_hash`
- Unique email violation converted to user-facing 409

**Loop Invariants:** N/A (no loops)

### Toggle Active Algorithm

```pascal
ALGORITHM toggleActive(id, isActive)
INPUT: id (UUID), isActive (boolean)
OUTPUT: UserRow

BEGIN
  // Self-guard already checked at route layer before this call
  ASSERT request.user.id ≠ id  // enforced by route
  
  updated ← await db.update(users)
    .set({ is_active: isActive })
    .where(eq(users.id, id))
    .returning(USER_SAFE_COLUMNS)
  
  IF updated.length = 0 THEN
    THROW AppError(NOT_FOUND, 'User not found', 404)
  END IF
  
  IF isActive = false THEN
    // Force logout: delete all sessions for this user
    await db.delete(userSessions)
      .where(eq(userSessions.user_id, id))
  END IF
  
  RETURN updated[0]
END
```

**Preconditions:**
- Self-guard enforced before reaching service
- `id` is a valid UUID string

**Postconditions:**
- `is_active` updated in DB
- When `isActive = false`: all sessions deleted atomically after status update
- 404 thrown if user ID does not exist

### Web: Confirmation Flow Algorithm

```pascal
ALGORITHM handleActionWithConfirmation(action, user, mutationFn)
INPUT: action (string), user (User), mutationFn (async function)
OUTPUT: void (side effects: toast, table refresh)

BEGIN
  openConfirmDialog({
    title: buildTitle(action, user.name),
    description: buildDescription(action, user.name),
    variant: IF action = 'deactivate' THEN 'destructive' ELSE 'default'
  })
  
  AWAIT userConfirm
  
  IF confirmed THEN
    TRY
      await mutationFn()
      // React Query onSuccess handler fires:
      // invalidateQueries(['users']) → table auto-refreshes
      toast.success(buildSuccessMessage(action, user.name))
    CATCH err
      toast.error('Action Failed', err.message)
    END TRY
  END IF
  
  closeConfirmDialog()
END
```

**Preconditions:**
- `user` is a valid `User` object from the table
- `mutationFn` is a bound React Query mutation

**Postconditions:**
- If confirmed: mutation runs, query cache invalidated, success/error toast shown
- If cancelled: no mutation, dialog closes silently

**Loop Invariants:** N/A

---

## Example Usage

### API — list users (via curl)

```typescript
// GET /api/users
// Authorization: Bearer <admin_access_token>
// Response:
{
  success: true,
  data: [
    {
      id: "550e8400-e29b-41d4-a716-446655440000",
      name: "Alice Admin",
      email: "alice@quant-os.io",
      role: "admin",
      is_active: true,
      last_login_at: "2025-01-15T10:30:00Z",
      created_at: "2024-11-01T08:00:00Z"
    }
  ],
  requestId: "req_abc123"
}
```

### API — create user

```typescript
// POST /api/users
// Body: { name: "Bob Editor", email: "bob@quant-os.io", password: "secure123", role: "editor" }
// Response 201:
{
  success: true,
  data: {
    id: "b3e9c200-...",
    name: "Bob Editor",
    email: "bob@quant-os.io",
    role: "editor",
    is_active: true,
    last_login_at: null,
    created_at: "2025-01-20T14:00:00Z"
  }
}

// Error — email conflict:
// Status 409: { success: false, error: "EMAIL_CONFLICT", message: "Email already in use" }
```

### Web — useUsers hook

```typescript
// In the page component:
const { data: users = [], isLoading } = useUsers()
const { data: me } = useQuery({ queryKey: ['me'], queryFn: () => get('/auth/me') })

const changeRoleMutation = useChangeRole(selectedUser.id)

await changeRoleMutation.mutateAsync({ role: UserRole.Editor })
// → PATCH /api/users/:id/role { role: "editor" }
// → onSuccess: invalidateQueries(['users'])
// → toast.success('Role Updated', `${user.name} is now an Editor`)
```

### Web — own-user row rendering

```typescript
// Row highlighting for own account:
const isOwnRow = user.id === me?.id

<TableRow
  className={isOwnRow
    ? 'border border-accent-blue/30 bg-accent-blue/5'
    : ''
  }
>
  {/* ... cells ... */}
  <TableCell>
    {/* Change Role dropdown */}
    <Select
      disabled={isOwnRow}
      title={isOwnRow ? 'Cannot change your own role' : undefined}
    >
      ...
    </Select>
  </TableCell>
</TableRow>
```

---

## Error Handling

### Error Scenario 1: Email Already Exists (POST /api/users)

**Condition**: Admin attempts to create a user with an email that's already in the `users` table.
**API Response**: `409 EMAIL_CONFLICT` — `"Email already in use"`
**Web Response**: `toast.error('Create Failed', 'Email already in use')` — sheet stays open for correction.
**Recovery**: Admin corrects the email field and resubmits.

### Error Scenario 2: Self-Targeting Guard (PATCH /:id/role or /:id/active)

**Condition**: Admin sends a request where `params.id === request.user.id`.
**API Response**: `400 SELF_MODIFY_FORBIDDEN` — `"You cannot modify your own role/status"`
**Web Response**: Action buttons for own row are disabled in the UI (`disabled` prop + tooltip). This error is a backstop for direct API calls.
**Recovery**: No recovery needed from the UI — buttons are disabled.

### Error Scenario 3: User Not Found (any /:id route)

**Condition**: The target user UUID doesn't exist in the DB (race condition after delete, or invalid ID).
**API Response**: `404 NOT_FOUND` — `"User not found"`
**Web Response**: `toast.error('Not Found', 'User not found')` — table refreshes to sync.
**Recovery**: `invalidateQueries(['users'])` is called even on error to resync.

### Error Scenario 4: Non-Admin Access Attempt

**Condition**: A non-admin user navigates to `/admin/users` or calls any `/api/users` endpoint.
**API Response**: `403 FORBIDDEN` — `"You do not have permission to access this resource"`
**Web Response**: Page-level redirect to `/` on mount (role check against `/api/auth/me`).
**Recovery**: Automatic redirect.

### Error Scenario 5: Password Too Short (POST /:id/reset-password)

**Condition**: `new_password.length < 8`
**API Response**: `400 VALIDATION_ERROR` — Zod error describing the constraint.
**Web Response**: Form validation prevents submission; inline error message on the password input.
**Recovery**: User enters a longer password.

---

## Testing Strategy

### Unit Testing Approach

Test `UsersService` methods in isolation using a mocked Drizzle `db` instance.

Key test cases:
- `listAll()` — returns rows without `password_hash`
- `create()` with unique email — inserts and returns row
- `create()` with duplicate email — throws `409 EMAIL_CONFLICT`
- `toggleActive(id, false)` — updates `is_active` AND deletes sessions
- `toggleActive(id, true)` — updates `is_active` only (no session delete)
- `resetPassword()` — updates hash AND deletes sessions
- `changeRole()` — updates role, does NOT delete sessions

### Property-Based Testing Approach

**Property Test Library**: fast-check (already used in the project ecosystem via TypeScript)

Properties to verify:
- For any valid `CreateUserBody`, `create()` always returns a user without `password_hash` field
- For any user where `is_active = false`, after `toggleActive(id, true)` followed by `toggleActive(id, false)`, the session count for that user is 0
- `listAll()` result never contains a row where `password_hash` is defined
- The bcrypt hash stored for a user's password always verifies against the original plaintext

### Integration Testing Approach

- `POST /api/users` with valid body → returns 201 with user
- `POST /api/users` with duplicate email → returns 409
- `PATCH /api/users/:id/active` with `is_active: false` → user sessions row count = 0
- `PATCH /api/users/:own-id/role` → returns 400 self-guard error
- All routes with non-admin token → 403

---

## Security Considerations

- `password_hash` is never selected in `listAll`, `create`, `changeRole`, or `toggleActive` return values — enforced by selecting only `USER_SAFE_COLUMNS` (a constant defining the safe column list, never using `select *`)
- All `/api/users` routes apply `authenticate` + `requireRole('admin')` as preHandlers at the route group level, so a missing `preHandler` on a new sub-route still enforces the parent-level guard
- Self-guard (`request.user.id !== params.id`) is checked at the route layer before calling the service, providing defense in depth
- bcrypt cost 10 is used for new passwords (vs cost 8 for refresh token hashes), as user passwords are higher-value secrets
- Session deletion on deactivation and password reset is synchronous — it runs in the same request before returning success, ensuring no window where the user holds a valid session after the action completes
- Role changes intentionally do NOT delete sessions — the 15-minute JWT access token lag is an accepted trade-off documented in the spec for this personal system

## Performance Considerations

- `listAll()` fetches all users without pagination. For a personal system with a small user count (single-digit to low dozens), this is acceptable. If the user count grows, add `limit/offset` to the query and table.
- React Query cache for `['users']` is invalidated on every mutation, triggering a fresh fetch. Given the small dataset, this is preferable over optimistic updates that could leave stale role/status data visible.
- The `/admin/users` page uses the `/api/auth/me` query (already in React Query cache from the auth flow) to determine the current user's ID for own-row highlighting — no additional network call.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Password hash is never exposed

For any response from any `/api/users` endpoint, `password_hash` must not appear in `response.data` — whether `data` is a single `UserRow` or an array of `UserRow` objects. This holds for `listAll`, `create`, `changeRole`, `toggleActive`, and `resetPassword`.

**Validates: Requirements 2.3, 3.1, 4.1, 5.1**

### Property 2: Created user role is exactly as requested

For any `CreateUserInput` where `role ∈ { 'admin', 'editor', 'viewer' }`, the user returned by `create(input)` must have `role === input.role`.

**Validates: Requirements 3.1**

### Property 3: Deactivation always clears sessions

For any user `u` where `toggleActive(u.id, false)` succeeds, the count of rows in `user_sessions` where `user_id = u.id` must equal `0`. This holds regardless of how many sessions the user held before deactivation.

**Validates: Requirements 5.1**

### Property 4: Activation does not delete sessions

For any user `u` with `N` existing sessions where `toggleActive(u.id, true)` is called, the session count after the call must be ≥ `N` (no sessions are deleted on re-activation).

**Validates: Requirements 5.2**

### Property 5: Password reset always clears sessions

For any user `u`, after `resetPassword(u.id, anyValidPassword)` succeeds, the count of rows in `user_sessions` where `user_id = u.id` must equal `0`.

**Validates: Requirements 6.1**

### Property 6: Invalid role is always rejected

For any string `r` where `r ∉ { 'admin', 'editor', 'viewer' }`, a `POST /api/users` request with `{ role: r }` must always return a `400 VALIDATION_ERROR` response, never a `201`.

**Validates: Requirements 3.5**

### Property 7: Non-admin is always forbidden

For any request to any `/api/users` route bearing a Bearer token whose `role ≠ 'admin'`, the response status must always be `403 FORBIDDEN`.

**Validates: Requirements 1.1**

### Property 8: Self-guard is always enforced

For any request to `PATCH /api/users/:id/role` or `PATCH /api/users/:id/active` where `request.user.id === params.id`, the response must always be `400 SELF_MODIFY_FORBIDDEN`, regardless of the request body payload.

**Validates: Requirements 4.2, 5.3**

### Property 9: bcrypt hash verifies correctly

For any `create(input)` or `resetPassword(userId, password)` call that succeeds, `bcrypt.compare(password, storedHash)` must return `true`, and `bcrypt.compare(anyOtherPassword, storedHash)` must return `false` (with overwhelming probability).

**Validates: Requirements 3.2, 6.1**

### Property 10: List result is consistent with DB state

For any DB state, `listAll()` must return exactly the set of rows present in the `users` table — no phantom rows and no missing rows. The count returned by `listAll()` must equal `SELECT COUNT(*) FROM users`.

**Validates: Requirements 2.1, 2.5**

---

## Dependencies

**API**:
- `bcryptjs` (already installed at `apps/api`) — password hashing
- `drizzle-orm` (already installed) — DB queries
- `zod` (already installed) — request validation
- `fastify` + `fastify-plugin` (already installed) — route registration

**Web**:
- `@tanstack/react-query` (already installed) — data fetching/mutation
- `@radix-ui/react-dialog` (already installed) — `ConfirmDialog`, `ResetPasswordModal`
- `@radix-ui/react-select` (already installed) — role dropdown
- `lucide-react` (already installed) — icons
- `sonner` / internal `toast.store` (already installed) — toast notifications
- `@quant-os/shared-types` (workspace package) — `User`, `UserRole`, `CreateUserInput`
- All UI primitives (`Badge`, `Button`, `Dialog`, `Input`, `Label`, `Select`, `Sheet`, `Table`) already exist in `apps/web/src/components/ui/`
