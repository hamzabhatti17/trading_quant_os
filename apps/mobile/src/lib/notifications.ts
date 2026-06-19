/* eslint-disable no-console */
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { Platform } from 'react-native';

// Detect if running inside Expo Go (remote push not supported in SDK 53+)
const isExpoGo = Constants.appOwnership === 'expo';

// ─── Foreground notification handler ─────────────────────────────────────────
// Always show notifications even when the app is in the foreground.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

// ─── Notification tap handler ─────────────────────────────────────────────────
// Navigate to the relevant screen when the user taps a push notification.
Notifications.addNotificationResponseReceivedListener((response) => {
  const data = response.notification.request.content.data as Record<string, unknown> | undefined;
  if (!data) return;

  if (data.type === 'signal' && typeof data.signalId === 'string') {
    router.push(`/signal/${data.signalId}`);
  } else if (data.type === 'strategy' && typeof data.strategyId === 'string') {
    router.push(`/strategy/${data.strategyId}`);
  }
});

// ─── Register for push notifications ─────────────────────────────────────────

/**
 * Request push notification permissions and return the Expo push token.
 * Returns null if permissions are denied or device is a simulator.
 */
export async function registerForPushNotifications(): Promise<string | null> {
  if (!Device.isDevice) {
    // Simulators cannot receive push notifications
    console.warn('[Notifications] Push notifications are not supported on simulators');
    return null;
  }

  // Remote push notifications are not supported in Expo Go since SDK 53.
  // Local notifications still work, so we skip token registration only.
  if (isExpoGo) {
    console.warn('[Notifications] Remote push notifications are not supported in Expo Go. Use a development build for full functionality.');
    return null;
  }

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== 'granted') {
    console.warn('[Notifications] Push notification permission not granted');
    return null;
  }

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('signals', {
      name: 'Trading Signals',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#58A6FF',
      sound: 'default',
    });

    await Notifications.setNotificationChannelAsync('strategy', {
      name: 'Strategy Alerts',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250],
      lightColor: '#F78166',
      sound: 'default',
    });
  }

  try {
    const tokenData = await Notifications.getExpoPushTokenAsync();
    return tokenData.data;
  } catch (err) {
    console.warn('[Notifications] Failed to get Expo push token:', err);
    return null;
  }
}

// ─── Schedule local notification ─────────────────────────────────────────────

/**
 * Schedule a local push notification immediately.
 */
export async function scheduleLocalNotification(
  title: string,
  body: string,
  data?: Record<string, unknown>,
  channelId: 'signals' | 'strategy' = 'signals'
): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    content: {
      title,
      body,
      data: data ?? {},
      sound: true,
      ...(Platform.OS === 'android' ? { channelId } : {}),
    },
    trigger: null, // fire immediately
  });
}
