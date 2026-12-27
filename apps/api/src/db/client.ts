import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { config } from '../config';
import { logger } from '../utils/logger';

import * as schema from './schema';

// config.ts validates DATABASE_URL via Zod at startup — use it as the single source of truth.
// dotenv loading is handled by config.ts itself before this module is evaluated.

export const pool = new Pool({
  connectionString: config.DATABASE_URL,
});

// Without a handler, Postgres closing an idle connection (a restart, for example)
// ends the whole process. The pool opens a new connection on the next query.
pool.on('error', (err) => logger.error({ error: err.message }, 'Idle database connection lost'));

export const db = drizzle(pool, { schema });
