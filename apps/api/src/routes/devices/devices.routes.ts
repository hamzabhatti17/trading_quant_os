import { ApiResponse } from '@quant-os/shared-types';
import { eq } from 'drizzle-orm';
import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { z } from 'zod';

import { pushDevices } from '../../db/schema';
import { NotificationService } from '../../services/notification.service';

// ─── Schemas ──────────────────────────────────────────────────────────────────

const RegisterDeviceBody = z.object({
  token: z.string().min(1).max(200),
  platform: z.enum(['ios', 'android']),
  app_version: z.string().max(20).optional(),
});

const DeregisterDeviceParams = z.object({
  token: z.string().min(1),
});

const TestPushBody = z.object({
  title: z.string().max(100).optional().default('🧪 Test Notification'),
  body: z.string().max(200).optional().default('quant-os push notification is working correctly.'),
});

// ─── Routes ───────────────────────────────────────────────────────────────────

export const devicesRoutes: FastifyPluginAsync = async (app: FastifyInstance): Promise<void> => {
  // POST /api/devices/register — upsert device push token
  app.post<{
    Body: z.infer<typeof RegisterDeviceBody>;
  }>('/register', async (request, reply): Promise<ApiResponse<{ registered: boolean }>> => {
    const body = RegisterDeviceBody.parse(request.body);

    // Upsert: insert or update last_seen_at + is_active on conflict
    await request.server.db
      .insert(pushDevices)
      .values({
        push_token: body.token,
        platform: body.platform,
        app_version: body.app_version ?? null,
        is_active: true,
        registered_at: new Date(),
        last_seen_at: new Date(),
      })
      .onConflictDoUpdate({
        target: pushDevices.push_token,
        set: {
          is_active: true,
          last_seen_at: new Date(),
          platform: body.platform,
          app_version: body.app_version ?? null,
        },
      });

    request.log.info(
      { token: body.token.slice(0, 20) + '…', platform: body.platform },
      'Push device registered'
    );

    reply.status(200);
    return { success: true, data: { registered: true }, requestId: request.id };
  });

  // DELETE /api/devices/:token — deactivate a device token
  app.delete<{
    Params: z.infer<typeof DeregisterDeviceParams>;
  }>('/:token', async (request, reply): Promise<ApiResponse<{ deregistered: boolean }>> => {
    const { token } = DeregisterDeviceParams.parse(request.params);

    await request.server.db
      .update(pushDevices)
      .set({ is_active: false })
      .where(eq(pushDevices.push_token, token));

    request.log.info(
      { token: token.slice(0, 20) + '…' },
      'Push device deregistered'
    );

    reply.status(200);
    return { success: true, data: { deregistered: true }, requestId: request.id };
  });

  // POST /api/devices/test-push — DEV ONLY: send a test push notification to all active devices
  app.post<{
    Body: z.infer<typeof TestPushBody>;
  }>('/test-push', async (request, reply) => {
    const body = TestPushBody.parse(request.body ?? {});

    if (!request.server.redis) {
      reply.status(503);
      return {
        success: false,
        error: 'Redis not available — push notifications require Redis',
        requestId: request.id,
      };
    }

    // Count active devices first
    const activeDevices = await request.server.db
      .select({ push_token: pushDevices.push_token })
      .from(pushDevices)
      .where(eq(pushDevices.is_active, true));

    if (activeDevices.length === 0) {
      reply.status(200);
      return {
        success: true,
        data: { sent: false, reason: 'No active push devices registered', device_count: 0 },
        requestId: request.id,
      };
    }

    const notificationService = new NotificationService(request.server.redis, request.server.db);

    await notificationService.sendToAll({
      title: body.title,
      body: body.body,
      data: { type: 'test', timestamp: new Date().toISOString() },
    });

    request.log.info(
      { deviceCount: activeDevices.length, title: body.title },
      'Test push notification dispatched to all active devices'
    );

    reply.status(200);
    return {
      success: true,
      data: {
        sent: true,
        device_count: activeDevices.length,
        title: body.title,
        body: body.body,
      },
      requestId: request.id,
    };
  });
};


export default devicesRoutes;
