import { ServerToClientEvents } from '@quant-os/shared-types';
import { useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';

import { config } from '../config';

// Singleton socket instance — auto-reconnect enabled by default in socket.io-client
let _socket: Socket<ServerToClientEvents> | null = null;

export function getSocket(): Socket<ServerToClientEvents> {
  if (!_socket) {
    _socket = io(config.WS_URL, {
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
      transports: ['websocket', 'polling'],
    });
  }
  return _socket;
}

/**
 * React hook that returns the socket instance and its live connection state.
 * Components can use this to subscribe to events or check connectivity.
 */
export function useSocket() {
  const socket = getSocket();
  const [connected, setConnected] = useState(socket.connected);

  useEffect(() => {
    function onConnect() {
      setConnected(true);
    }
    function onDisconnect() {
      setConnected(false);
    }

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);

    // Sync immediate state in case we mounted after connection
    setConnected(socket.connected);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
    };
  }, [socket]);

  return { socket, connected };
}
