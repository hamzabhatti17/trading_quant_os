export enum UserRole {
  Admin = 'admin',
  Editor = 'editor',
  Viewer = 'viewer'
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  last_login_at: Date | null;
  created_at: Date;
  // password_hash is intentionally omitted — never returned in API responses
}

export interface AuthTokens {
  access_token: string;
  refresh_token: string;
  /** Seconds until the access token expires */
  expires_in: number;
}

export interface JWTPayload {
  /** Subject — the user's UUID */
  sub: string;
  email: string;
  role: UserRole;
  iat: number;
  exp: number;
}
