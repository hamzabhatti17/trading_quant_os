import * as path from 'path';

import * as dotenv from 'dotenv';
import { z } from 'zod';

// Load environment variables from standard and monorepo root paths
dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../../.env') });

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string(),
  PORT: z.coerce.number().default(3001),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  CORS_ORIGINS: z.string().transform(s => s.split(',')),
  QUANT_ENGINE_URL: z.string().url().default('http://localhost:8080'),
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
  // AI Provider Config
  GROQ_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  AI_PRIMARY_PROVIDER: z.enum(['groq','gemini','claude','openai','ollama']).default('groq'),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  GROQ_API_KEY_1: z.string().optional(),
  GROQ_API_KEY_2: z.string().optional(),
  GEMINI_API_KEY_1: z.string().optional(),
  GEMINI_API_KEY_2: z.string().optional(),
  AI_ENABLED: z.coerce.boolean().default(true),
  AI_MAX_TOKENS: z.coerce.number().default(1000),
  AI_TIMEOUT_MS: z.coerce.number().default(15000),
  // JWT Config
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_SECRET: z.string().min(32),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  // Bull Board admin dashboard
  BULL_BOARD_USERNAME: z.string().default('admin'),
  BULL_BOARD_PASSWORD: z.string().min(1).default('changeme'),
  // Internal service-to-service API key (used by the Python quant engine)
  INTERNAL_API_KEY: z.string().min(32),
  // Bot that sends the risk alerts; the chat is linked from the Risk page
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  // Encrypts the exchange keys and two-step login secrets in the database.
  // Changing it makes both unreadable: keys and two-step login have to be set up again.
  SECRETS_KEY: z.string().min(32).optional().or(z.literal('').transform(() => undefined)),
  // Data source credentials (used by the Python quant engine for sync)
  OANDA_API_KEY: z.string().optional(),
});

const parseResult = envSchema.safeParse(process.env);

if (!parseResult.success) {
  process.stderr.write(`❌ Invalid environment variables: ${JSON.stringify(parseResult.error.format(), null, 2)}\n`);
  throw new Error('Invalid environment variables');
}

export const config = parseResult.data;
export type Config = typeof config;
