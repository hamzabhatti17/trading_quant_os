import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { config } from '../config';
import * as schema from '../db/schema';
import { logger } from '../utils/logger';

export const workerPool = new Pool({
  connectionString: config.DATABASE_URL,
  max: 10, // Optimized pool size for background workers
});

// See db/client.ts: an unhandled idle-connection error would end the process.
workerPool.on('error', (err) => logger.error({ error: err.message }, 'Idle worker database connection lost'));

export const workerDb = drizzle(workerPool, { schema });
