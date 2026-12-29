import { eq } from 'drizzle-orm';
import { FastifyInstance, FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';

import { config } from '../../config';
import { users } from '../../db/schema';
import { audit, actorOf } from '../../services/audit.service';
import { authService } from '../../services/auth/auth.service';
import { twoFactor } from '../../services/auth/two-factor.service';
import { AppError, ErrorCode } from '../../utils/typed-errors';

// ─── Validation schemas ──────────────────────────────────────────────────────

const LoginBody = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  code: z.string().optional(),
});
const CodeBody = z.object({ code: z.string() });

const RegisterBody = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(6),
});

// ─── Cookie helpers ──────────────────────────────────────────────────────────

const REFRESH_COOKIE = 'refresh_token';
const COOKIE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60; // 7 days — matches JWT_REFRESH_EXPIRES_IN default

function setRefreshCookie(reply: FastifyReply, token: string): void {
  reply.setCookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.NODE_ENV === 'production',
    path: '/',
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
}

function clearRefreshCookie(reply: FastifyReply): void {
  reply.clearCookie(REFRESH_COOKIE, { path: '/' });
}

// ─── Routes ──────────────────────────────────────────────────────────────────

export const authRoutes: FastifyPluginAsync = async (app: FastifyInstance): Promise<void> => {
  // ── POST /register ─────────────────────────────────────────────────────────
  // PUBLIC — no auth required
  app.post('/register', async (request, reply) => {
    const { name, email, password } = RegisterBody.parse(request.body);

    const user = await authService.register(name, email, password);

    // Auto-login the user after successful registration to issue cookies/tokens
    const tokens = await authService.login(
      email,
      password,
      request.ip,
      request.headers['user-agent']
    );

    setRefreshCookie(reply, tokens.refresh_token);

    return {
      success: true,
      data: {
        access_token: tokens.access_token,
        expires_in: tokens.expires_in,
        user,
      },
      requestId: request.id,
    };
  });

  // ── POST /login ────────────────────────────────────────────────────────────
  // PUBLIC — no auth required
  app.post('/login', {
    // Tighter than the global limit: this is where passwords get guessed.
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { email, password, code } = LoginBody.parse(request.body);

    const tokens = await authService.login(
      email,
      password,
      request.ip,
      request.headers['user-agent'],
      code
    );

    setRefreshCookie(reply, tokens.refresh_token);

    // Fetch user details for the response payload
    const [user] = await request.server.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
      })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    return {
      success: true,
      data: {
        access_token: tokens.access_token,
        expires_in: tokens.expires_in,
        user,
      },
      requestId: request.id,
    };
  });

  // ── POST /refresh ──────────────────────────────────────────────────────────
  // PUBLIC — reads refresh_token from HTTP-only cookie, never from body
  app.post('/refresh', async (request, reply) => {
    const refreshToken = request.cookies[REFRESH_COOKIE];

    if (!refreshToken) {
      throw new AppError(
        ErrorCode.INVALID_REFRESH_TOKEN,
        'Refresh token cookie is missing',
        401
      );
    }

    const tokens = await authService.refresh(
      refreshToken,
      request.ip,
      request.headers['user-agent']
    );

    setRefreshCookie(reply, tokens.refresh_token);

    return {
      success: true,
      data: {
        access_token: tokens.access_token,
        expires_in: tokens.expires_in,
      },
      requestId: request.id,
    };
  });

  // ── POST /logout ───────────────────────────────────────────────────────────
  // PROTECTED
  app.post('/logout', {
    preHandler: [app.authenticate],
  }, async (request, reply) => {
    const refreshToken = request.cookies[REFRESH_COOKIE];

    if (refreshToken) {
      await authService.logout(refreshToken);
    }

    clearRefreshCookie(reply);

    return { success: true, requestId: request.id };
  });

  // ── Two-step login ─────────────────────────────────────────────────────────
  const signedIn = { preHandler: [app.authenticate] };
  app.get('/2fa', signedIn, async (request) =>
    ({ success: true, data: await twoFactor.state(request.user!.id), requestId: request.id }));
  app.post('/2fa/setup', signedIn, async (request) =>
    ({ success: true, data: await twoFactor.setup(request.user!.id), requestId: request.id }));
  app.post('/2fa/enable', signedIn, async (request) => {
    await twoFactor.enable(request.user!.id, CodeBody.parse(request.body).code);
    await audit({ kind: 'setting', actor: actorOf(request), message: 'Two-step login turned on' });
    return { success: true, data: null, requestId: request.id };
  });
  app.post('/2fa/disable', signedIn, async (request) => {
    await twoFactor.disable(request.user!.id, CodeBody.parse(request.body).code);
    await audit({ kind: 'setting', actor: actorOf(request), message: 'Two-step login turned off' });
    return { success: true, data: null, requestId: request.id };
  });

  // ── GET /me ────────────────────────────────────────────────────────────────
  // PROTECTED
  app.get('/me', {
    preHandler: [app.authenticate],
  }, async (request, _reply) => {
    const userId = request.user!.id;

    const [user] = await request.server.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        last_login_at: users.last_login_at,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      throw new AppError(ErrorCode.UNAUTHORIZED, 'User not found', 401);
    }

    return {
      success: true,
      data: user,
      requestId: request.id,
    };
  });
};

export default authRoutes;
