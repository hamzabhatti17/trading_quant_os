import { ServerToClientEvents, SOCKET_EVENTS } from '@quant-os/shared-types';
import { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import Redis from 'ioredis';
import * as jwt from 'jsonwebtoken';
import { Server } from 'socket.io';

import { config } from '../config';
import { JWTPayload } from '../services/auth/auth.service';
import { setSocketServer, emitToRoom as emitterEmitToRoom } from '../utils/socket-emitter';


export const emitToRoom = emitterEmitToRoom;

// Shape of messages published to the 'socket-events' Redis channel
type SocketEventName = keyof ServerToClientEvents;

type SocketEventMessage = {
  [K in SocketEventName]: {
    event: K;
    data: Parameters<ServerToClientEvents[K]>[0];
  };
}[SocketEventName];

// Lazily initialized to avoid circular-dependency / module-init-order issues
// where SOCKET_EVENTS may be undefined at module evaluation time.
let _socketEventNames: Set<SocketEventName> | null = null;
function getSocketEventNames(): Set<SocketEventName> {
  if (!_socketEventNames) {
    _socketEventNames = new Set<SocketEventName>(Object.values(SOCKET_EVENTS));
  }
  return _socketEventNames;
}

function isSocketEventMessage(value: unknown): value is SocketEventMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    'event' in value &&
    'data' in value &&
    typeof (value as Record<string, unknown>).event === 'string' &&
    getSocketEventNames().has((value as Record<string, unknown>).event as SocketEventName)
  );
}

function emitSocketEvent<K extends SocketEventName>(
  io: Server<Record<string, never>, ServerToClientEvents>,
  event: K,
  data: Parameters<ServerToClientEvents[K]>[0]
): void {
  const emit = io.emit.bind(io) as unknown as <EventName extends SocketEventName>(
    event: EventName,
    data: Parameters<ServerToClientEvents[EventName]>[0]
  ) => boolean;
  emit(event, data);
}

export default fp(async (fastify: FastifyInstance) => {
  const io = new Server<Record<string, never>, ServerToClientEvents>(fastify.server, {
    cors: {
      origin: config.CORS_ORIGINS,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  fastify.decorate('io', io);

  // Set the socket server reference in the utility module
  setSocketServer(io);

  // Intercept socket.io requests and forward them to the socket.io engine
  fastify.addHook('onRequest', (request, reply, done) => {
    if (request.raw.url && request.raw.url.includes('/socket.io/')) {
      reply.hijack();
      io.engine.handleRequest(request.raw, reply.raw);
      return;
    }
    done();
  });

  // Create isolated Redis connection for socket subscriptions if Redis is available
  let subClient: Redis | null = null;

  if (fastify.hasDecorator('redis')) {
    subClient = new Redis(config.REDIS_URL, {
      maxRetriesPerRequest: null,
    });

    subClient.on('error', (err) => {
      fastify.log.error({ err }, 'Socket Plugin Redis Subscriber client error');
    });

    subClient.on('message', (channel, message) => {
      try {
        const parsed: unknown = JSON.parse(message);
        if (channel === 'socket-events') {
          if (isSocketEventMessage(parsed)) {
            emitSocketEvent(io, parsed.event, parsed.data);
          } else {
            fastify.log.warn({ channel, parsed }, 'Received malformed socket-events message');
          }
        } else {
          // For direct channel-named events, validate the channel is a known event
          if (getSocketEventNames().has(channel as SocketEventName)) {
            const knownEvent = channel as SocketEventName;
            emitSocketEvent(io, knownEvent, parsed as Parameters<ServerToClientEvents[typeof knownEvent]>[0]);
          } else {
            fastify.log.warn({ channel }, 'Received message for unknown socket event channel');
          }
        }
      } catch (err) {
        fastify.log.error({ err, channel, message }, 'Failed to parse or forward Redis Pub/Sub message');
      }
    });

    // Subscribe to real-time events channels
    try {
      await subClient.subscribe(
        SOCKET_EVENTS.backtestProgress,
        SOCKET_EVENTS.backtestComplete,
        SOCKET_EVENTS.backtestFailed,
        'socket-events',
        SOCKET_EVENTS.strategyHealthUpdated,
        SOCKET_EVENTS.signalAiAnalyzed,
        SOCKET_EVENTS.signalExitAnalyzed,
        SOCKET_EVENTS.insightsUpdated
      );
      fastify.log.info('Redis Pub/Sub Socket Subscriber initialized and listening to topics');
    } catch (err) {
      fastify.log.error({ err }, 'Failed to subscribe to Redis Pub/Sub channels');
    }
  } else {
    fastify.log.warn('Redis is not reachable; socket events will not be synchronized via Redis Pub/Sub');
  }

  // ── JWT handshake middleware ───────────────────────────────────────────────
  // Every socket connection must provide a valid access token via
  // socket.handshake.auth.token.  The verified payload is stored on
  // socket.data.user so downstream handlers can read the user identity.
  io.use((socket, next) => {
    const token = socket.handshake.auth.token as string | undefined;
    if (!token) {
      return next(new Error('UNAUTHORIZED'));
    }
    try {
      const payload = jwt.verify(token, config.JWT_SECRET) as JWTPayload;
      socket.data.user = payload;
      next();
    } catch {
      next(new Error('INVALID_TOKEN'));
    }
  });

  io.on('connection', (socket) => {
    fastify.log.info({ clientId: socket.id, userId: socket.data.user?.sub }, 'Socket.io client connected');

    // Join 'signals' and 'strategies' rooms by default
    socket.join(['signals', 'strategies']);

    socket.on('disconnect', () => {
      fastify.log.info({ clientId: socket.id }, 'Socket.io client disconnected');
    });
  });

  // Gracefully close on server shutdown
  fastify.addHook('onClose', async () => {
    io.close();
    if (subClient) {
      await subClient.quit();
    }
  });
});
