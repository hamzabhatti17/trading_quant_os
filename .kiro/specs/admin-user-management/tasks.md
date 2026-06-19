# Implementation Plan: Admin User Management

## Overview

Implement the admin-only user management feature end-to-end: a Fastify API route group (`/api/users`) with a `UsersService`, and a Next.js dashboard page (`/admin/users`) with React Query hooks and all associated UI components. The implementation follows the existing patterns established by `strategies.routes.ts` / `StrategiesService` on the API side and `use-strategies.ts` on the web side.

---

## Tasks

- [ ] 1. Extend shared types and add Zod validation schemas
  - [ ] 1.1 Add `CreateUserInput` interface to `packages/shared-types/src/auth.types.ts`
    - Append `CreateUserInput` interface with fields: `name`, `email`, `password`, `role`
    - _Requirements: 3.1, 3.5_

  - [ ] 1.2 Create `apps/api/src/routes/users/users.schema.ts` with Zod schemas
    - Define `CreateUserBody`, `ChangeRoleBody`, `ToggleActiveBody`, `ResetPasswordBody` schemas matching the design spec
    - Export a `USER_SAFE_COLUMNS` constant listing all `UserRow` columns (excluding `password_hash`)
    - _Requirements: 3.5, 3.6, 3.7, 3.8, 3.10, 4.2, 6.3_

- [ ] 2. Implement `UsersService`
  - [ ] 2.1 Create `apps/api/src/routes/users/users.service.ts`
    - Implement `listAll()`: select `USER_SAFE_COLUMNS` from `users` ordered by `created_at DESC`
    - Implement `create(body)`: bcrypt-hash password (cost 10), insert row, catch `23505` DB error and throw `AppError(EMAIL_CONFLICT, 409)`
    - Implement `changeRole(id, role)`: update `users.role`, return updated `UserRow`, do NOT touch `user_sessions`
    - Implement `toggleActive(id, isActive)`: update `users.is_active`; when `isActive === false`, delete all `user_sessions` rows for that user; throw 404 if user not found
    - Implement `resetPassword(id, newPassword)`: bcrypt-hash new password (cost 10), update `password_hash`, delete all `user_sessions` rows for that user
    - _Requirements: 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 4.1, 4.5, 5.1, 5.2, 5.5, 6.1, 6.5_

  - [ ]* 2.2 Write property test: password hash never exposed (Property 1)
    - **Property 1: Password hash is never exposed**
    - Use fast-check to generate arbitrary valid `CreateUserBody` inputs and verify `password_hash` is absent from the returned object for `listAll`, `create`, `changeRole`, `toggleActive`
    - **Validates: Requirements 2.3, 3.1, 4.1, 5.1**

  - [ ]* 2.3 Write property test: created user role matches input (Property 2)
    - **Property 2: Created user role is exactly as requested**
    - Use fast-check with `fc.oneof` over `['admin', 'editor', 'viewer']` to verify `create(input).role === input.role`
    - **Validates: Requirements 3.1**

  - [ ]* 2.4 Write property test: deactivation clears sessions (Property 3)
    - **Property 3: Deactivation always clears sessions**
    - Use fast-check to verify that after `toggleActive(id, false)`, session count for that user equals 0
    - **Validates: Requirements 5.1**

  - [ ]* 2.5 Write property test: activation does not delete sessions (Property 4)
    - **Property 4: Activation does not delete sessions**
    - Use fast-check to verify session count is ≥ N after `toggleActive(id, true)` when user had N sessions
    - **Validates: Requirements 5.2**

  - [ ]* 2.6 Write property test: password reset clears sessions (Property 5)
    - **Property 5: Password reset always clears sessions**
    - Use fast-check to verify that after `resetPassword(id, anyValidPassword)`, session count for that user equals 0
    - **Validates: Requirements 6.1**

  - [ ]* 2.7 Write property test: listAll result consistent with DB state (Property 10)
    - **Property 10: List result is consistent with DB state**
    - Use fast-check to verify `listAll().length === SELECT COUNT(*) FROM users` for any DB state
    - **Validates: Requirements 2.1, 2.5**

  - [ ]* 2.8 Write unit tests for `UsersService`
    - `listAll()` — returns rows without `password_hash`
    - `create()` with unique email — inserts and returns row
    - `create()` with duplicate email — throws `409 EMAIL_CONFLICT`
    - `toggleActive(id, false)` — updates `is_active` AND deletes sessions
    - `toggleActive(id, true)` — updates `is_active` only, no session delete
    - `changeRole()` — updates role, does NOT delete sessions
    - `resetPassword()` — updates hash AND deletes sessions
    - `toggleActive` / `changeRole` / `resetPassword` with non-existent id — throws 404
    - _Requirements: 2.2, 2.3, 2.5, 3.1–3.4, 4.1, 4.5, 5.1, 5.2, 6.1_

- [ ] 3. Checkpoint — API service layer complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 4. Implement Fastify route plugin
  - [ ] 4.1 Create `apps/api/src/routes/users/users.routes.ts`
    - Register `authenticate` + `requireRole('admin')` as preHandlers on the route group
    - Implement `GET /` → `service.listAll()`, response `200`
    - Implement `POST /` → validate `CreateUserBody`, call `service.create()`, response `201`
    - Implement `PATCH /:id/role` → self-guard check (`request.user.id === params.id` → 400 `SELF_MODIFY_FORBIDDEN`), validate `ChangeRoleBody`, call `service.changeRole()`
    - Implement `PATCH /:id/active` → self-guard check, validate `ToggleActiveBody`, call `service.toggleActive()`
    - Implement `POST /:id/reset-password` → validate `ResetPasswordBody`, call `service.resetPassword()`, return `{ success: true }`
    - All responses shaped as `{ success: true, data: ..., requestId: request.id }`
    - _Requirements: 1.1, 1.2, 1.3, 2.4, 3.1, 3.4, 4.3, 5.3, 5.5, 6.1, 6.2, 6.5_

  - [ ]* 4.2 Write property test: invalid role is always rejected (Property 6)
    - **Property 6: Invalid role is always rejected**
    - Use fast-check to generate arbitrary strings not in `{ 'admin', 'editor', 'viewer' }` and verify `POST /api/users` returns `400`
    - **Validates: Requirements 3.5**

  - [ ]* 4.3 Write property test: non-admin is always forbidden (Property 7)
    - **Property 7: Non-admin is always forbidden**
    - Use fast-check over `['editor', 'viewer']` (and arbitrary non-admin roles) to verify any `/api/users` request returns `403`
    - **Validates: Requirements 1.1**

  - [ ]* 4.4 Write property test: self-guard always enforced (Property 8)
    - **Property 8: Self-guard is always enforced**
    - Use fast-check with arbitrary request bodies where `request.user.id === params.id` and verify response is `400 SELF_MODIFY_FORBIDDEN`
    - **Validates: Requirements 4.2, 5.3**

  - [ ]* 4.5 Write integration tests for route plugin
    - `POST /api/users` with valid body → `201` with user (no `password_hash`)
    - `POST /api/users` with duplicate email → `409 EMAIL_CONFLICT`
    - `PATCH /api/users/:id/active` with `is_active: false` → session count = 0
    - `PATCH /api/users/:own-id/role` → `400 SELF_MODIFY_FORBIDDEN`
    - All routes with non-admin token → `403`
    - Missing/expired token on any route → `401`
    - Target user not found on /:id routes → `404`
    - _Requirements: 1.1, 1.2, 1.3, 3.4, 3.5, 3.6, 4.3, 5.3_

- [ ] 5. Register users routes plugin in the API app
  - [ ] 5.1 Import and register `users.routes.ts` plugin in `apps/api/src/app.ts` (or the route registration file) under the `/api/users` prefix
    - Follow the same registration pattern used for `strategies.routes.ts`
    - _Requirements: 1.3_

- [ ] 6. Checkpoint — API layer complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 7. Implement `useUsers` React Query hook
  - [ ] 7.1 Create `apps/web/src/hooks/use-users.ts`
    - Implement `useUsers()` query: `GET /api/users`, queryKey `['users']`
    - Implement `useCreateUser()` mutation: `POST /api/users`, invalidate `['users']` on success
    - Implement `useChangeRole(id)` mutation: `PATCH /api/users/:id/role`, invalidate `['users']` on success
    - Implement `useToggleActive(id)` mutation: `PATCH /api/users/:id/active`, invalidate `['users']` on success
    - Implement `useResetPassword(id)` mutation: `POST /api/users/:id/reset-password`, invalidate `['users']` on success
    - Mirror the pattern in `use-strategies.ts` for error handling and query client usage
    - _Requirements: 2.1, 3.9, 4.6, 5.6, 6.6, 10.1, 10.3_

  - [ ]* 7.2 Write property test: bcrypt hash verifies correctly (Property 9)
    - **Property 9: bcrypt hash verifies correctly**
    - Use fast-check to generate arbitrary valid passwords (length 8–72) and verify `bcrypt.compare(password, storedHash) === true` and `bcrypt.compare(differentPassword, storedHash) === false`
    - **Validates: Requirements 3.2, 6.1**

  - [ ]* 7.3 Write unit tests for `use-users.ts`
    - Mock API responses and verify query/mutation behaviour, cache invalidation, and error forwarding
    - _Requirements: 2.1, 3.9, 4.6, 5.6, 6.6_

- [ ] 8. Build shared UI components
  - [ ] 8.1 Create `ConfirmDialog` component at `apps/web/src/components/admin/confirm-dialog.tsx`
    - Accept `open`, `title`, `description`, `confirmLabel`, `variant` (`'default' | 'destructive'`), `onConfirm`, `onCancel`, `isLoading` props
    - Wrap the existing `Dialog` primitive; apply destructive styling when `variant === 'destructive'`
    - Disable the confirm button when `isLoading` is true
    - _Requirements: 9.1, 9.2, 9.4_

  - [ ] 8.2 Create `ResetPasswordModal` component at `apps/web/src/components/admin/reset-password-modal.tsx`
    - Accept `open`, `user`, `onConfirm`, `onCancel`, `isLoading` props
    - Controlled `new_password` input; confirm button disabled until value length ≥ 8
    - Close modal after `onConfirm` is invoked
    - _Requirements: 6.7, 9.3_

  - [ ]* 8.3 Write unit tests for `ConfirmDialog` and `ResetPasswordModal`
    - Confirm renders with correct title/description, fires `onConfirm`/`onCancel`, disables button when `isLoading`
    - `ResetPasswordModal` — confirm disabled for passwords < 8 chars, enabled at ≥ 8 chars
    - _Requirements: 9.1, 9.2, 9.3, 9.4_

- [ ] 9. Build `AddUserSheet` component
  - [ ] 9.1 Create `apps/web/src/components/admin/add-user-sheet.tsx`
    - Form fields: `name` (text, max 100), `email` (email), `password` (password, 8–72 chars), `role` (Select: admin/editor/viewer)
    - Client-side validation with inline error display per offending field
    - On submit: call `useCreateUser` mutation; on success, close and reset all fields and show success toast
    - On `EMAIL_CONFLICT` error: keep sheet open, display `"Email already in use"` as inline error on email field
    - Disable submit button with loading indicator while mutation is pending
    - Reset all fields to empty when sheet is opened
    - _Requirements: 8.1–8.8, 10.4, 10.5_

  - [ ]* 9.2 Write unit tests for `AddUserSheet`
    - Test field validation, inline error display, mutation call, success close+reset, EMAIL_CONFLICT handling, loading state
    - _Requirements: 8.3, 8.4, 8.5, 8.6, 8.7, 8.8_

- [ ] 10. Build `UsersTable` component
  - [ ] 10.1 Create `apps/web/src/components/admin/users-table.tsx`
    - Render one row per user with columns: name, email, role badge (blue=admin, green=editor, orange=viewer), active status badge, last login (human-readable or "Never"), created at (human-readable)
    - Show loading indicator rows when `isLoading` is true
    - Show "No users found" empty state when array is empty
    - Highlight own-user row with `border border-accent-blue/30 bg-accent-blue/5`
    - Disable all action controls on own-user row, add tooltip "Cannot modify your own account"
    - Disable all action controls for a row while its mutation is pending
    - Per-row actions: Change Role dropdown (calls `onChangeRole`), Toggle Active button (calls `onToggleActive`), Reset Password button (calls `onResetPassword`)
    - _Requirements: 7.1–7.9_

  - [ ]* 10.2 Write unit tests for `UsersTable`
    - Renders correct row count, badge colors, own-user row styles, disabled states, loading indicator, empty state
    - _Requirements: 7.1–7.9_

- [ ] 11. Build `UsersPage` and wire all components together
  - [ ] 11.1 Create `apps/web/src/app/(dashboard)/admin/users/page.tsx`
    - Fetch `useUsers()` for user list and `useQuery(['me'])` for current user
    - Redirect non-admin users to `/` on mount (check `me.role !== 'admin'`)
    - Manage state for `addUserSheetOpen`, `confirmDialog` (action type, target user), `resetPasswordModal` (target user)
    - Render `PageHeader` with an "Add User" button that opens `AddUserSheet`
    - Render `UsersTable` passing users, currentUserId, loading state, and action handlers
    - `onChangeRole` handler: open `ConfirmDialog` with role-change details; on confirm call `useChangeRole(user.id).mutate({ role })`; on cancel reset dropdown selection
    - `onToggleActive` handler: open destructive `ConfirmDialog` with logout warning; on confirm call `useToggleActive(user.id).mutate({ is_active })`
    - `onResetPassword` handler: open `ResetPasswordModal`; on confirm call `useResetPassword(user.id).mutate({ new_password })`
    - Show success/error toasts on mutation settle (at least 4 seconds visibility)
    - On `NOT_FOUND` mutation error, also call `invalidateQueries(['users'])`
    - _Requirements: 1.4, 2.1, 7.1, 8.1, 9.1–9.4, 10.1–10.5_

  - [ ]* 11.2 Write integration tests for `UsersPage`
    - Full render with mocked hooks; test redirect for non-admin, table render, sheet open/close, confirm dialog flows, reset password modal, toast notifications
    - _Requirements: 1.4, 9.1–9.4, 10.1–10.5_

- [ ] 12. Final checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

---

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation at the API service, API route, and web layers
- Property tests use the `fast-check` library (already in the project TypeScript ecosystem)
- Unit tests mock the Drizzle `db` instance to keep them fast and isolated from PostgreSQL
- `USER_SAFE_COLUMNS` constant must be defined before any service method to prevent accidental `password_hash` leakage
- All API response envelopes follow the `{ success: true, data: ..., requestId }` shape used by existing routes

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "2.4", "2.5", "2.6", "2.7", "2.8"] },
    { "id": 3, "tasks": ["4.1"] },
    { "id": 4, "tasks": ["4.2", "4.3", "4.4", "4.5"] },
    { "id": 5, "tasks": ["5.1"] },
    { "id": 6, "tasks": ["7.1", "8.1", "8.2"] },
    { "id": 7, "tasks": ["7.2", "7.3", "8.3", "9.1"] },
    { "id": 8, "tasks": ["9.2", "10.1"] },
    { "id": 9, "tasks": ["10.2", "11.1"] },
    { "id": 10, "tasks": ["11.2"] }
  ]
}
```
