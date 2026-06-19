import { ServerToClientEvents } from '@quant-os/shared-types';
import { Server } from 'socket.io';

let socketServer: Server<Record<string, never>, ServerToClientEvents> | null = null;

interface TypedSocketEmitter {
  emit<K extends keyof ServerToClientEvents>(
    event: K,
    data: Parameters<ServerToClientEvents[K]>[0]
  ): boolean;
  to(room: string): TypedSocketEmitter;
}

export function setSocketServer(io: Server<Record<string, never>, ServerToClientEvents>): void {
  socketServer = io;
}

export function emit<K extends keyof ServerToClientEvents>(
  event: K,
  data: Parameters<ServerToClientEvents[K]>[0]
): void {
  if (socketServer) {
    const emitter = socketServer as unknown as TypedSocketEmitter;
    emitter.emit(event, data);
  }
}

export function emitToRoom<K extends keyof ServerToClientEvents>(
  room: string,
  event: K,
  data: Parameters<ServerToClientEvents[K]>[0]
): void {
  if (socketServer) {
    const emitter = socketServer as unknown as TypedSocketEmitter;
    emitter.to(room).emit(event, data);
  }
}
