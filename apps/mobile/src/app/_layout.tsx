import { QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';
import { UserRole } from '@quant-os/shared-types';

import { registerForPushNotifications } from '../lib/notifications';
import { queryClient } from '../lib/query-client';
import { SocketProvider } from '../providers/socket-provider';
import { useAuthStore } from '../stores/auth.store';
import { config } from '../config';
import { Colors } from '../theme';

// ─── Offline banner ───────────────────────────────────────────────────────────

function useIsOnline() {
  const [isOnline, setIsOnline] = useState(onlineManager.isOnline());

  useEffect(() => {
    return onlineManager.subscribe((online) => {
      setIsOnline(online);
    });
  }, []);

  return isOnline;
}

function OfflineBanner() {
  const isOnline = useIsOnline();
  const insets = useSafeAreaInsets();

  if (isOnline) return null;

  return (
    <View style={[styles.offlineBanner, { paddingTop: Math.max(insets.top, 12) }]}>
      <Ionicons name="cloud-offline" size={14} color="#fff" style={{ marginRight: 6 }} />
      <Text style={styles.offlineText}>No Internet Connection — Live Signals Paused</Text>
    </View>
  );
}

// ─── Auth gate ────────────────────────────────────────────────────────────────

interface MeResponse {
  success: boolean;
  data?: {
    access_token: string;
    user: { id: string; name: string; email: string; role: string };
  };
  message?: string;
}

function AuthGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const segments = useSegments();
  const { user, setAuth, clearAuth, setLoading, isLoading } = useAuthStore();
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    async function verifySession() {
      setLoading(true);

      try {
        // Always re-verify with /api/auth/me on cold start, even if user cached
        const url = `${config.API_URL}/auth/me`;
        const response = await fetch(url, {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
        });

        if (response.ok) {
          const json: MeResponse = await response.json();
          if (json.success && json.data?.access_token) {
            const { user: u, access_token } = json.data;
            setAuth(
              {
                id: u.id,
                name: u.name,
                email: u.email,
                role: u.role as UserRole,
              },
              access_token
            );
            setIsReady(true);
            return;
          }
        }
      } catch {
        // Network error or no session — fall through
      }

      // No valid session found
      clearAuth();
      setIsReady(true);
    }

    void verifySession();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Once ready, route based on auth state
  useEffect(() => {
    if (!isReady) return;

    const inAuthGroup = (segments[0] as string) === '(auth)';

    if (!user && !inAuthGroup) {
      router.replace('/(auth)/login' as any);
    } else if (user && inAuthGroup) {
      router.replace('/(tabs)' as any);
    }
  }, [isReady, user, segments, router]);

  // Show splash while verifying
  if (!isReady || isLoading) {
    return (
      <View style={styles.splash}>
        <Text style={styles.splashLogo}>QUANT OS</Text>
        <ActivityIndicator color={Colors.accentBlue} style={{ marginTop: 24 }} />
      </View>
    );
  }

  return <>{children}</>;
}

// ─── Root layout ──────────────────────────────────────────────────────────────

function RootLayout() {
  useEffect(() => {
    // Request push notification permissions on first launch
    void registerForPushNotifications();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <SafeAreaProvider>
        <OfflineBanner />
        <AuthGate>
          <SocketProvider>
            <StatusBar style="light" backgroundColor="#0D1117" />
            <Stack
              screenOptions={{
                headerStyle: { backgroundColor: '#161B22' },
                headerTintColor: '#F0F6FC',
                headerTitleStyle: { fontWeight: '700', color: '#F0F6FC' },
                contentStyle: { backgroundColor: '#0D1117' },
                headerShadowVisible: false,
              }}
            >
              <Stack.Screen name="(auth)" options={{ headerShown: false }} />
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen
                name="signal/[id]"
                options={{
                  title: 'Signal Detail',
                  presentation: 'card',
                }}
              />
              <Stack.Screen
                name="strategy/[id]"
                options={{
                  title: 'Strategy Detail',
                  presentation: 'card',
                }}
              />
              <Stack.Screen
                name="ai-drafts"
                options={{
                  title: 'AI Drafts',
                  presentation: 'card',
                  headerShown: false,
                }}
              />
            </Stack>
          </SocketProvider>
        </AuthGate>
      </SafeAreaProvider>
    </QueryClientProvider>
  );
}

const styles = StyleSheet.create({
  offlineBanner: {
    backgroundColor: '#FF3B30',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 10,
    paddingHorizontal: 16,
    zIndex: 999,
  },
  offlineText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  splash: {
    flex: 1,
    backgroundColor: Colors.bgBase,
    justifyContent: 'center',
    alignItems: 'center',
  },
  splashLogo: {
    color: Colors.accentBlue,
    fontSize: 32,
    fontWeight: '900',
    letterSpacing: 4,
  },
});

export default RootLayout;
