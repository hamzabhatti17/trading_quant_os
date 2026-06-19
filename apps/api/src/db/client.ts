import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { config } from '../config';

import * as schema from './schema';

// config.ts validates DATABASE_URL via Zod at startup — use it as the single source of truth.
// dotenv loading is handled by config.ts itself before this module is evaluated.

export const pool = new Pool({
  connectionString: config.DATABASE_URL,
});

export const db = drizzle(pool, { schema });
