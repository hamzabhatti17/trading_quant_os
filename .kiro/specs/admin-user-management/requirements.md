# Requirements Document

## Introduction

This document defines the requirements for the Admin User Management feature in quant-os. The feature provides administrators with a dedicated `/admin/users` page in the Next.js dashboard and a `/api/users` route group in the Fastify API, enabling them to list, create, and manage all users in the system. All operations are gated behind admin-only authorization. Self-guard rails prevent an admin from modifying their own account's role or active status. Session invalidation forces immediate logout when a user is deactivated or their password is reset.

---

## Glossary

- **Admin**: A user whose `role` field equals `'admin'`
- **API**: The Fastify backend application serving the `/api` namespace
- **UsersService**: The server-side service class that encapsulates all DB operations for user management
- **UsersPage**: The Next.js page component rendered at `/admin/users`
- **UsersTable**: The React component that renders the full list of users in tabular form
- **AddUserSheet**: The slide-in sheet component containing the form for creating a new user
- **ConfirmDialog**: The reusable confirmation modal used for destructive or irreversible actions
- **ResetPasswordModal**: The dialog component for entering a new password before resetting
- **useUsers**: The React Query hook that fetches and caches the full user list
- **Self-guard**: The rule that an admin may not change their own role or toggle their own active status
- **Session invalidation**: The act of deleting all rows in `user_sessions` for a given user, forcing immediate logout
- **UserRow**: The safe database row shape returned by all API endpoints, which never includes `password_hash`
- **UserRole**: The enum `'admin' | 'editor' | 'viewer'`
- **Bearer token**: The JWT access token passed in the `Authorization` header for API authentication
- **bcrypt**: The password hashing algorithm used with cost factor 10 for all user passwords
- **EMAIL_CONFLICT**: The error code returned when a duplicate email is detected on user creation
- **SELF_MODIFY_FORBIDDEN**: The error code returned when an admin targets their own account for a role or status change
- **React Query**: The data-fetching and caching library (`@tanstack/react-query`) used by the web layer

---

## Requirements

### Requirement 1: API Authorization

**User Story:** As a system administrator, I want all user management API endpoints to be restricted to admin-role users, so that only authorized personnel can view or modify user accounts.

#### Acceptance Criteria

1. WHEN a request to any `/api/users` endpoint is received with a valid, decodable Bearer token whose `role` claim is not `'admin'`, THEN THE API SHALL return a `403 FORBIDDEN` response with an error message indicating insufficient permissions.
2. WHEN a request to any `/api/users` endpoint is received with an absent, expired, malformed, or role-less Bearer token, THEN THE API SHALL return a `401 UNAUTHORIZED` response with an error message indicating authentication is required.
3. THE API SHALL enforce authentication and admin-role authorization on every `/api/users` route, including all parameterized sub-routes (e.g., `/:id/role`, `/:id/active`, `/:id/reset-password`), such that no route can be reached without passing both checks.
4. WHEN a non-admin user navigates to `/admin/users` in the dashboard, THE UsersPage SHALL redirect the user to `/` before fetching or displaying any user data.

---

### Requirement 2: List Users

**User Story:** As an admin, I want to view a list of all users in the system, so that I can monitor and manage accounts.

#### Acceptance Criteria

1. WHEN THE UsersPage mounts, THE useUsers hook SHALL send a `GET /api/users` request with the current user's Bearer token within 10 seconds of mount.
2. WHEN `GET /api/users` is received, THE UsersService SHALL return all rows from the `users` table ordered by `created_at` descending.
3. THE UsersService SHALL never include the `password_hash` field in any row returned by `listAll()`.
4. WHEN the `GET /api/users` request succeeds, THE API SHALL return a success response containing an array of `UserRow` objects.
5. WHEN no users exist in the database, THE UsersService SHALL return an empty array without error.
6. WHEN a request to `GET /api/users` is received with a missing, expired, or invalid Bearer token, THEN THE API SHALL return an error response indicating the request is unauthorized.
7. WHEN the database or service layer encounters an error while processing `GET /api/users`, THEN THE API SHALL return an error response indicating a server-side failure without exposing internal error details.
8. WHEN a request to `GET /api/users` is received from an authenticated user whose role is not `'admin'`, THEN THE API SHALL return an error response indicating insufficient permissions.

---

### Requirement 3: Create User

**User Story:** As an admin, I want to create new user accounts, so that I can onboard team members with the appropriate role.

#### Acceptance Criteria

1. WHEN `POST /api/users` is received with a valid `CreateUserBody`, THE API SHALL create the user in the database and return `201` with the created `UserRow` (without `password_hash`).
2. THE UsersService SHALL hash the provided password using bcrypt at cost factor 10 before inserting the record.
3. WHEN a new user is created, THE UsersService SHALL set `is_active` to `true` by default.
4. WHEN `POST /api/users` is received and the provided email already exists in the `users` table, THEN THE API SHALL return `409` with error code `EMAIL_CONFLICT` and message `"Email already in use"`.
5. WHEN `POST /api/users` is received with a `role` value not in `{ 'admin', 'editor', 'viewer' }`, THEN THE API SHALL return `400 VALIDATION_ERROR` with an error message indicating the invalid field.
6. WHEN `POST /api/users` is received with a `password` field shorter than 8 characters or longer than 72 characters, THEN THE API SHALL return `400 VALIDATION_ERROR` with an error message indicating the invalid field.
7. WHEN `POST /api/users` is received with an empty or missing `name` field, THEN THE API SHALL return `400 VALIDATION_ERROR` with an error message indicating the invalid field.
8. WHEN `POST /api/users` is received with an invalid `email` format, THEN THE API SHALL return `400 VALIDATION_ERROR` with an error message indicating the invalid field.
9. WHEN a user is successfully created, THE useCreateUser mutation SHALL refresh the users table to reflect the new user.
10. WHEN `POST /api/users` is received with any required field (`name`, `email`, `password`, or `role`) absent from the request body, THEN THE API SHALL return `400 VALIDATION_ERROR` with an error message identifying the missing field.

---

### Requirement 4: Change User Role

**User Story:** As an admin, I want to change the role of any user, so that I can adjust access levels as responsibilities change.

#### Acceptance Criteria

1. WHEN `PATCH /api/users/:id/role` is received with a `role` value in `{ 'admin', 'editor', 'viewer' }`, THE UsersService SHALL update the user's `role` field and return the updated `UserRow` without `password_hash`.
2. WHEN `PATCH /api/users/:id/role` is received with a `role` value not in `{ 'admin', 'editor', 'viewer' }` or with the `role` field absent, THEN THE API SHALL return `400 INVALID_ROLE` with an error message indicating the field is invalid.
3. WHEN `PATCH /api/users/:id/role` is received and `request.user.id === params.id`, THEN THE API SHALL return `400` with error code `SELF_MODIFY_FORBIDDEN`.
4. WHEN `PATCH /api/users/:id/role` is received and the target user does not exist, THEN THE API SHALL return `404 NOT_FOUND`.
5. WHEN a role change succeeds, THE UsersService SHALL NOT delete any rows from the `user_sessions` table for that user, regardless of whether the new role has fewer permissions than the previous role.
6. WHEN a role change succeeds, THE useChangeRole mutation SHALL refresh the users table to reflect the updated role.
7. WHEN an admin selects a new role for a user in the UI, THE UsersTable SHALL display a ConfirmDialog identifying the target user's name, current role, and selected new role before calling the useChangeRole mutation.

---

### Requirement 5: Toggle User Active Status

**User Story:** As an admin, I want to activate or deactivate user accounts, so that I can revoke or restore access without permanently deleting accounts.

#### Acceptance Criteria

1. WHEN `PATCH /api/users/:id/active` is received with `{ is_active: false }`, THE UsersService SHALL set `is_active` to `false` for the target user and invalidate all active sessions for that user so they cannot make further authenticated requests.
2. WHEN `PATCH /api/users/:id/active` is received with `{ is_active: true }`, THE UsersService SHALL set `is_active` to `true` for the target user without affecting any existing sessions.
3. IF `PATCH /api/users/:id/active` is received AND `request.user.id === params.id`, THEN THE API SHALL return `400` with error code `SELF_MODIFY_FORBIDDEN` without modifying any data.
4. WHEN `PATCH /api/users/:id/active` is received and the target user does not exist, THEN THE API SHALL return `404 NOT_FOUND`.
5. WHEN a deactivation request succeeds, the user's `is_active` status and session invalidation SHALL both be applied before the success response is returned; IF session invalidation fails, THEN THE API SHALL roll back the `is_active` update and return a server error.
6. WHEN a toggle active action succeeds, THE useToggleActive mutation SHALL refresh the users table to reflect the updated status.
7. WHEN an admin clicks the deactivate button for a user, THE UsersTable SHALL display a visually distinct destructive ConfirmDialog communicating that the user will be immediately logged out before calling the useToggleActive mutation.
8. WHEN `PATCH /api/users/:id/active` is received and the target user's `is_active` field already equals the requested `is_active` value, THE API SHALL return a success response with the unchanged user data (idempotent behavior).

---

### Requirement 6: Reset User Password

**User Story:** As an admin, I want to reset a user's password, so that I can restore access for users who are locked out or whose credentials are compromised.

#### Acceptance Criteria

1. WHEN `POST /api/users/:id/reset-password` is received with a valid `new_password` by an authenticated admin, THE API SHALL update the target user's stored password credential to a secure hash of `new_password` and invalidate all active sessions for that user.
2. WHEN `POST /api/users/:id/reset-password` succeeds, THE API SHALL return a success response.
3. WHEN `POST /api/users/:id/reset-password` is received with `new_password` shorter than 8 characters or longer than 72 characters, THEN THE API SHALL return a validation error response without modifying any data.
4. WHEN `POST /api/users/:id/reset-password` is received and the target user does not exist, THEN THE API SHALL return a not-found error response.
5. WHEN a password reset succeeds, the password credential update and session invalidation SHALL both be applied before the success response is returned.
6. WHEN a password reset succeeds, THE users table SHALL refresh to reflect any observable changes.
7. WHEN an admin initiates a password reset for a user, THE ResetPasswordModal SHALL be displayed and the confirm action SHALL only become available after a valid new password has been entered; the modal SHALL close after the mutation is invoked.
8. WHEN `POST /api/users/:id/reset-password` is received by a caller who is not an authenticated admin, THEN THE API SHALL return an authorization error response without modifying any data.
9. WHEN `POST /api/users/:id/reset-password` encounters a server-side failure during credential update or session invalidation, THEN THE API SHALL return a server error response and leave the user's data in its prior state.

---

### Requirement 7: Users Table UI

**User Story:** As an admin, I want a clear, interactive table of all users, so that I can quickly see account statuses and take actions from a single view.

#### Acceptance Criteria

1. WHEN the useUsers query returns data, THE UsersTable SHALL render exactly one row for every user in the returned array.
2. WHEN the useUsers query is loading, THE UsersTable SHALL display a loading indicator in place of the table rows.
3. THE UsersTable SHALL display each user's name, email, role (as a colored badge), active status (as a labeled indicator — "Active" or "Inactive"), last login date (formatted as a human-readable date, or "Never" if null), and creation date (formatted as a human-readable date).
4. THE UsersTable SHALL display role badges using a fixed color per role: blue for `admin`, green for `editor`, and orange for `viewer`.
5. WHEN a row corresponds to the currently authenticated user (`user.id === currentUserId`), THE UsersTable SHALL apply a visually distinguishable border and background tint to that row so it is identifiable at a glance.
6. WHEN a row corresponds to the currently authenticated user, THE UsersTable SHALL render all action buttons for that row as disabled and display a tooltip with the text "Cannot modify your own account" when hovered.
7. THE UsersTable SHALL provide per-row action controls: a Change Role dropdown, a toggle active button, and a Reset Password button.
8. WHEN the useUsers query returns an empty array, THE UsersTable SHALL display a message indicating that no users are present.
9. WHEN a mutation is pending for a specific user row, THE UsersTable SHALL disable all action buttons for that row until the mutation settles.

---

### Requirement 8: Add User Sheet

**User Story:** As an admin, I want a slide-in form to add new users, so that I can create accounts without leaving the user management page.

#### Acceptance Criteria

1. WHEN an admin clicks the Add User button, THE UsersPage SHALL open the AddUserSheet.
2. THE AddUserSheet SHALL include form fields for name (text, max 100 characters), email (email), password (password), and role (select dropdown with options `admin`, `editor`, `viewer`).
3. WHEN the AddUserSheet form is submitted with all fields present and valid, THE AddUserSheet SHALL call the useCreateUser mutation.
4. WHEN the AddUserSheet form is submitted with any invalid field (empty name, name exceeding 100 characters, invalid email format, password outside 8–72 characters, or no role selected), THEN THE AddUserSheet SHALL prevent submission and display an inline validation error beneath each offending field.
5. WHEN the useCreateUser mutation succeeds, THE AddUserSheet SHALL close, reset all form fields to their empty state, and display a success toast notification.
6. IF the useCreateUser mutation returns an `EMAIL_CONFLICT` error, THEN THE AddUserSheet SHALL remain open and display `"Email already in use"` as an inline error on the email field.
7. WHEN the useCreateUser mutation is pending, THE AddUserSheet submit button SHALL be disabled and show a loading indicator until the mutation settles.
8. WHEN the AddUserSheet is opened, all form fields SHALL be empty and contain no data from a previous submission.

---

### Requirement 9: Confirmation Flows

**User Story:** As an admin, I want confirmation prompts before irreversible or high-impact actions, so that I can avoid accidental changes.

#### Acceptance Criteria

1. WHEN an admin selects a new role for a user, THE UsersTable SHALL display a ConfirmDialog identifying the target user's name and the selected new role before invoking the useChangeRole mutation.
2. WHEN an admin clicks the deactivate action for a user, THE UsersTable SHALL display a visually distinct destructive ConfirmDialog stating that the user will be immediately logged out, and THE UsersTable SHALL NOT invoke the useToggleActive mutation until the admin explicitly confirms in the dialog.
3. WHEN an admin clicks the reset password action for a user, THE UsersPage SHALL display the ResetPasswordModal, and the confirm action SHALL only become available after a new password of at least 8 characters is entered; the modal SHALL close after the mutation is invoked.
4. WHEN an admin cancels any confirmation dialog, THE UsersPage SHALL close the dialog without invoking any mutation and SHALL reset the triggering action's selection state (e.g., the role dropdown returns to its previous value).

---

### Requirement 10: Error Feedback

**User Story:** As an admin, I want clear error messages when an action fails, so that I can understand what went wrong and correct it.

#### Acceptance Criteria

1. WHEN any user management mutation fails, THE web application SHALL display a toast notification with an error title and a descriptive message for at least 4 seconds, even if other parts of the interface are still loading. IF the API returns an unstructured error, THEN THE toast SHALL display a generic fallback message such as "An unexpected error occurred."
2. WHEN `GET /api/users` fails, THE UsersTable SHALL display a visible error message indicating the data could not be loaded; the admin must manually refresh the page or navigate away and back to retry.
3. WHEN a mutation fails with a `NOT_FOUND` error, THE web application SHALL automatically re-fetch the users list to resynchronize the table with the current server state.
4. IF THE API returns an `EMAIL_CONFLICT` error on user creation, THEN THE AddUserSheet SHALL display `"Email already in use"` as an inline field error on the email input and keep the sheet open.
5. WHEN any user management mutation fails with an error other than `EMAIL_CONFLICT`, THE AddUserSheet (if open) SHALL remain open and display the error as a toast notification.
