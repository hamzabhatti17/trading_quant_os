import Constants from 'expo-constants';

const extra = Constants.expoConfig?.extra ?? {};

/**
 * Mobile app configuration — values come from app.json `extra` field,
 * which can be overridden per environment via EAS build profiles.
 */
export const config = {
  API_URL: (extra.apiUrl as string | undefined) ?? 'http://localhost:4000/api',
  WS_URL: (extra.wsUrl as string | undefined) ?? 'http://localhost:4000',
  APP_VERSION: Constants.expoConfig?.version ?? '1.0.0',
} as const;

export type AppConfig = typeof config;
