const webConfig = {
  API_BASE_URL: process.env.NEXT_PUBLIC_API_URL
    ? (process.env.NEXT_PUBLIC_API_URL.endsWith('/api') ? process.env.NEXT_PUBLIC_API_URL : `${process.env.NEXT_PUBLIC_API_URL}/api`)
    : 'http://localhost:3000/api',
  WS_URL: process.env.NEXT_PUBLIC_WS_URL || 'http://localhost:4000',
  // Quant engine is on a separate port — coverage/sync endpoints live here
  QUANT_ENGINE_URL: process.env.NEXT_PUBLIC_QUANT_ENGINE_URL || 'http://localhost:8000',
};

export type WebConfig = typeof webConfig;
export const config: WebConfig = webConfig;
