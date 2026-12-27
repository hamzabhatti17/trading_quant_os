import { io, Socket } from 'socket.io-client';
import { useState, useEffect } from 'react';
import { ServerToClientEvents } from '@quant-os/shared-types';
import { config } from './config';
import { useAuthStore } from '../stores/auth.store';

// Create a singleton socket client instance.
// The auth token is seeded at creation time from the store so that if the
// page is hard-refreshed while the user is already logged in the socket
// connects authenticated immediately.
export const socket: Socket<ServerToClientEvents> = io(config.WS_URL, {
  autoConnect: false,
  transports: ['websocket', 'polling'],
  // Without this the client keeps retrying a blocked WebSocket and never tries polling.
  tryAllTransports: true,
  auth: {
    token: useAuthStore.getState().accessToken ?? '',
  },
});

/**
 * Subscribe to auth store changes so that whenever the access token is
 * refreshed (or cleared on logout) the socket re-connects with the new
 * credentials.  socket.io supports updating `socket.auth` at runtime —
 * the next reconnect will pick up the new value automatically.
 */
useAuthStore.subscribe((state) => {
  const token = state.accessToken ?? '';

  // Update the in-memory auth object used for the next (re)connect
  (socket.auth as { token: string }).token = token;

  if (token) {
    // If we have a token, connect / reconnect with it
    if (!socket.connected) {
      socket.connect();
    } else {
      // Already connected with a stale token — reconnect to re-authenticate
      socket.disconnect().connect();
    }
  } else {
    // Logged out — close the connection
    socket.disconnect();
  }
});

export function useSocket() {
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

    // Sync immediate connection state
    setConnected(socket.connected);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
    };
  }, []);

  return { connected, socket };
}
