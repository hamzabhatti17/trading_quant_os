import * as bcrypt from 'bcryptjs';
import { and, eq, gt } from 'drizzle-orm';
import * as jwt from 'jsonwebtoken';

import { config } from '../../config';
import { db } from '../../db/client';
import { userSessions, users } from '../../db/schema';
import { AppError, ErrorCode } from '../../utils/typed-errors';

import { twoFactor } from './two-factor.service';

export interface AuthTokens {
  access_token: string;
  refresh_token: string;
  /** Seconds until the access token expires */
  expires_in: number;
}

export interface JWTPayload {
  sub: string;
  email: string;
  role: string;
}

/** Shape placed on `request.user` — derived from the access token, no DB round-trip. */
export interface AuthUser {
  id: string;
  email: string;
  role: string;
}

// ─── Access token TTL as a numeric constant so we can return it verbatim ────
const ACCESS_TOKEN_EXPIRES_IN_SECONDS = 900; // 15 min

export class AuthService {
  // ── register ─────────────────────────────────────────────────────────────
  async register(
    name: string,
    email: string,
    password: string
  ): Promise<any> {
    // 1. Check if user already exists
    const [existingUser] = await db
      .select()
      .from(users)
      .where(eq(users.email, email.toLowerCase().trim()))
      .limit(1);

    if (existingUser) {
      throw AppError.conflict('User with this email already registered');
    }

    // 2. Hash password
    const passwordHash = await bcrypt.hash(password, 10);

    // 3. Create user (role defaults to 'viewer')
    const [user] = await db
      .insert(users)
      .values({
        name: name.trim(),
        email: email.toLowerCase().trim(),
        password_hash: passwordHash,
        role: 'viewer',
        is_active: true,
      })
      .returning({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
      });

    return user;
  }

  // ── login ────────────────────────────────────────────────────────────────
  async login(
    email: string,
    password: string,
    ip?: string,
    userAgent?: string,
    code?: string
  ): Promise<AuthTokens> {
    // 1. Fetch user by email
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    // 2. Not found or inactive — same message to prevent enumeration
    if (!user || !user.is_active) {
      throw new AppError(
        ErrorCode.INVALID_CREDENTIALS,
        'Invalid email or password',
        401
      );
    }

    // 3. Verify password
    const passwordMatch = await bcrypt.compare(password, user.password_hash);
    if (!passwordMatch) {
      throw new AppError(
        ErrorCode.INVALID_CREDENTIALS,
        'Invalid email or password',
        401
      );
    }

    // Only after the password was right, so a guesser does not learn who has it on.
    await twoFactor.requireIfEnabled(user.id, code);

    // 4. Update last_login_at
    await db
      .update(users)
      .set({ last_login_at: new Date() })
      .where(eq(users.id, user.id));

    // 5-6. Generate tokens and store session
    return this._issueTokens(user.id, user.email, user.role, ip, userAgent);
  }

  // ── refresh ──────────────────────────────────────────────────────────────
  async refresh(
    refreshToken: string,
    ip?: string,
    userAgent?: string
  ): Promise<AuthTokens> {
    // 1. Verify refresh token signature — throws if invalid / expired
    let payload: jwt.JwtPayload;
    try {
      payload = jwt.verify(
        refreshToken,
        config.JWT_REFRESH_SECRET
      ) as jwt.JwtPayload;
    } catch {
      throw new AppError(
        ErrorCode.INVALID_REFRESH_TOKEN,
        'Invalid or expired refresh token',
        401
      );
    }

    const userId = payload.sub as string;

    // 2. Fetch all non-expired sessions for this user
    const activeSessions = await db
      .select()
      .from(userSessions)
      .where(
        and(
          eq(userSessions.user_id, userId),
          gt(userSessions.expires_at, new Date())
        )
      );

    // 3. Find the matching session by comparing the hash
    let matchedSessionId: string | null = null;
    for (const session of activeSessions) {
      const isMatch = await bcrypt.compare(
        refreshToken,
        session.refresh_token_hash
      );
      if (isMatch) {
        matchedSessionId = session.id;
        break;
      }
    }

    if (!matchedSessionId) {
      throw new AppError(
        ErrorCode.INVALID_REFRESH_TOKEN,
        'Invalid or expired refresh token',
        401
      );
    }

    // 4. Fetch the user record (role may have changed since token was issued)
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user || !user.is_active) {
      throw new AppError(
        ErrorCode.INVALID_REFRESH_TOKEN,
        'Invalid or expired refresh token',
        401
      );
    }

    // 5. Delete old session
    await db
      .delete(userSessions)
      .where(eq(userSessions.id, matchedSessionId));

    // 6. Issue new tokens
    return this._issueTokens(user.id, user.email, user.role, ip, userAgent);
  }

  // ── logout ───────────────────────────────────────────────────────────────
  async logout(refreshToken: string): Promise<void> {
    // We still need to identify the session; verify signature first.
    let payload: jwt.JwtPayload;
    try {
      payload = jwt.verify(
        refreshToken,
        config.JWT_REFRESH_SECRET
      ) as jwt.JwtPayload;
    } catch {
      // If the token is already invalid/expired, nothing to revoke — silently return.
      return;
    }

    const userId = payload.sub as string;

    const activeSessions = await db
      .select()
      .from(userSessions)
      .where(eq(userSessions.user_id, userId));

    for (const session of activeSessions) {
      const isMatch = await bcrypt.compare(
        refreshToken,
        session.refresh_token_hash
      );
      if (isMatch) {
        await db
          .delete(userSessions)
          .where(eq(userSessions.id, session.id));
        break;
      }
    }
  }

  // ── getUserFromToken ─────────────────────────────────────────────────────
  /** Validates an access token and returns the embedded user claims. No DB call. */
  getUserFromToken(token: string): AuthUser {
    try {
      const payload = jwt.verify(token, config.JWT_SECRET) as JWTPayload;
      return {
        id: payload.sub,
        email: payload.email,
        role: payload.role,
      };
    } catch (err) {
      if (err instanceof jwt.TokenExpiredError) {
        throw new AppError(ErrorCode.TOKEN_EXPIRED, 'Token has expired', 401);
      }
      throw new AppError(ErrorCode.UNAUTHORIZED, 'Invalid token', 401);
    }
  }

  // ── private helpers ──────────────────────────────────────────────────────
  private async _issueTokens(
    userId: string,
    email: string,
    role: string,
    ip?: string,
    userAgent?: string
  ): Promise<AuthTokens> {
    const accessToken = jwt.sign(
      { sub: userId, email, role } satisfies JWTPayload,
      config.JWT_SECRET,
      { expiresIn: config.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] }
    );

    const refreshToken = jwt.sign(
      { sub: userId },
      config.JWT_REFRESH_SECRET,
      { expiresIn: config.JWT_REFRESH_EXPIRES_IN as jwt.SignOptions['expiresIn'] }
    );

    // Hash the refresh token before persisting (bcrypt cost 8 for speed — refresh
    // tokens are already long-random values so lower cost is acceptable here)
    const refreshTokenHash = await bcrypt.hash(refreshToken, 8);

    // Derive expires_at from JWT_REFRESH_EXPIRES_IN (default: 7d)
    const expiresAt = this._refreshExpiresAt();

    await db.insert(userSessions).values({
      user_id: userId,
      refresh_token_hash: refreshTokenHash,
      expires_at: expiresAt,
      ip_address: ip,
      user_agent: userAgent,
    });

    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
    };
  }

  /** Parses JWT_REFRESH_EXPIRES_IN (e.g. "7d", "24h") into a Date. */
  private _refreshExpiresAt(): Date {
    const raw = config.JWT_REFRESH_EXPIRES_IN; // e.g. "7d"
    const match = raw.match(/^(\d+)([smhd])$/);
    if (!match) {
      // Fallback: 7 days
      return new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    }
    const amount = match[1]!;
    const unit = match[2]!;
    const multipliers: Record<string, number> = {
      s: 1_000,
      m: 60_000,
      h: 3_600_000,
      d: 86_400_000,
    };
    return new Date(Date.now() + parseInt(amount, 10) * multipliers[unit]!);
  }
}

export const authService = new AuthService();
