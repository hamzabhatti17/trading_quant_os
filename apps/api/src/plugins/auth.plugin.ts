import { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';

import { authService } from '../services/auth/auth.service';
import { AppError, ErrorCode } from '../utils/typed-errors';

type UserRole = 'admin' | 'editor' | 'viewer';

const authPlugin: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  // ── fastify.authenticate ──────────────────────────────────────────────────
  // Validates the Bearer access token and sets request.user.
  // Use as a preHandler on individual routes or route groups.
  fastify.decorate(
    'authenticate',
    async function authenticate(
      request: FastifyRequest,
      _reply: FastifyReply
    ): Promise<void> {
      const authHeader = request.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        throw new AppError(
          ErrorCode.UNAUTHORIZED,
          'Missing or malformed Authorization header',
          401
        );
      }

      const token = authHeader.slice(7); // strip "Bearer "

      // getUserFromToken throws TOKEN_EXPIRED (401) or UNAUTHORIZED (401) on failure.
      // We never expose raw JWT error messages to the client.
      const user = authService.getUserFromToken(token);
      request.user = user;
    }
  );

  // ── fastify.requireRole ───────────────────────────────────────────────────
  // Returns a preHandler that enforces RBAC on top of authenticate.
  // Always chain it AFTER authenticate so request.user is guaranteed to exist.
  fastify.decorate(
    'requireRole',
    function requireRole(...roles: UserRole[]) {
      return async function roleGuard(
        request: FastifyRequest,
        _reply: FastifyReply
      ): Promise<void> {
        const user = request.user;
        if (!user) {
          throw new AppError(
            ErrorCode.UNAUTHORIZED,
            'Authentication required',
            401
          );
        }

        if (!roles.includes(user.role as UserRole)) {
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'You do not have permission to access this resource',
            403
          );
        }
      };
    }
  );
};

export default fp(authPlugin, { name: 'auth-plugin' });
