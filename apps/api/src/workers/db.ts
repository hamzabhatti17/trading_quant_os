import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { config } from '../config';
import * as schema from '../db/schema';

export const workerPool = new Pool({
  connectionString: config.DATABASE_URL,
  max: 10, // Optimized pool size for background workers
});

export const workerDb = drizzle(workerPool, { schema });
