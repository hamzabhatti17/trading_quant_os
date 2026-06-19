import { and, desc, eq, ne } from 'drizzle-orm';
import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import * as bcrypt from 'bcryptjs';

import { users } from '../../db/schema';
import { AppError, ErrorCode } from '../../utils/typed-errors';

const UserCreateBody = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(6),
  role: z.enum(['admin', 'editor', 'viewer']),
  is_active: z.boolean().optional().default(true),
});

const UserUpdateBody = z.object({
  name: z.string().min(1).optional(),
  email: z.string().email().optional(),
  password: z.string().min(6).optional(),
  role: z.enum(['admin', 'editor', 'viewer']).optional(),
  is_active: z.boolean().optional(),
});

const UserParams = z.object({
  id: z.string().uuid(),
});

export const adminUsersRoutes: FastifyPluginAsync = async (app: FastifyInstance): Promise<void> => {
  // Enforce authentication & admin role for ALL routes in this plugin
  app.addHook('preHandler', app.authenticate);
  app.addHook('preHandler', app.requireRole('admin'));

  // GET /admin/users
  app.get('/', async (request, reply) => {
    const allUsers = await app.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        is_active: users.is_active,
        last_login_at: users.last_login_at,
        created_at: users.created_at,
        updated_at: users.updated_at,
      })
      .from(users)
      .orderBy(desc(users.created_at));

    return {
      success: true,
      data: allUsers,
      requestId: request.id,
    };
  });

  // POST /admin/users
  app.post('/', async (request, reply) => {
    const { name, email, password, role, is_active } = UserCreateBody.parse(request.body);

    // Check if user already exists
    const [existingUser] = await app.db
      .select()
      .from(users)
      .where(eq(users.email, email.toLowerCase().trim()))
      .limit(1);

    if (existingUser) {
      throw AppError.conflict('User with this email already registered');
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const [newUser] = await app.db
      .insert(users)
      .values({
        name: name.trim(),
        email: email.toLowerCase().trim(),
        password_hash: passwordHash,
        role,
        is_active,
      })
      .returning({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        is_active: users.is_active,
        created_at: users.created_at,
      });

    return {
      success: true,
      data: newUser,
      requestId: request.id,
    };
  });

  // PATCH /admin/users/:id
  app.patch('/:id', async (request, reply) => {
    const { id } = UserParams.parse(request.params);
    const body = UserUpdateBody.parse(request.body);

    // Prevent changing own role or deactivating oneself
    const currentUser = request.user!;
    if (id === currentUser.id) {
      if (body.role && body.role !== 'admin') {
        throw new AppError(ErrorCode.FORBIDDEN, 'You cannot change your own admin role', 403);
      }
      if (body.is_active === false) {
        throw new AppError(ErrorCode.FORBIDDEN, 'You cannot deactivate yourself', 403);
      }
    }

    // Check if user exists
    const [user] = await app.db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);

    if (!user) {
      throw AppError.notFound('User', id);
    }

    // Check if new email already exists for another user
    if (body.email && body.email.toLowerCase().trim() !== user.email) {
      const [emailUser] = await app.db
        .select()
        .from(users)
        .where(
          and(
            eq(users.email, body.email.toLowerCase().trim()),
            ne(users.id, id)
          )
        )
        .limit(1);

      if (emailUser) {
        throw AppError.conflict('Email already in use by another account');
      }
    }

    // Prepare update data
    const updateData: any = {};
    if (body.name !== undefined) updateData.name = body.name.trim();
    if (body.email !== undefined) updateData.email = body.email.toLowerCase().trim();
    if (body.role !== undefined) updateData.role = body.role;
    if (body.is_active !== undefined) updateData.is_active = body.is_active;
    if (body.password !== undefined) {
      updateData.password_hash = await bcrypt.hash(body.password, 10);
    }
    updateData.updated_at = new Date();

    const [updatedUser] = await app.db
      .update(users)
      .set(updateData)
      .where(eq(users.id, id))
      .returning({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        is_active: users.is_active,
        created_at: users.created_at,
        updated_at: users.updated_at,
      });

    return {
      success: true,
      data: updatedUser,
      requestId: request.id,
    };
  });

  // DELETE /admin/users/:id
  app.delete('/:id', async (request, reply) => {
    const { id } = UserParams.parse(request.params);

    // Prevent deleting oneself
    const currentUser = request.user!;
    if (id === currentUser.id) {
      throw new AppError(ErrorCode.FORBIDDEN, 'You cannot delete yourself', 403);
    }

    // Check if user exists
    const [user] = await app.db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);

    if (!user) {
      throw AppError.notFound('User', id);
    }

    await app.db.delete(users).where(eq(users.id, id));

    return {
      success: true,
      data: { id },
      message: 'User deleted successfully',
      requestId: request.id,
    };
  });
};

export default adminUsersRoutes;
