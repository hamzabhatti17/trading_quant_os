import * as path from 'path';

import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';


import { config } from '../config';
import { db, pool } from '../db/client';

const dbPlugin: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  // Decorate the fastify instance with the db client
  fastify.decorate('db', db);

  // Test connection on startup
  try {
    await db.execute(sql`SELECT 1`);
    fastify.log.info('Database connected successfully');
  } catch (error) {
    fastify.log.error({ err: error }, 'Failed to connect to the database');
    throw error;
  }

  // Run migrations if NODE_ENV is production
  if (config.NODE_ENV === 'production') {
    fastify.log.info('Production mode detected: Running database migrations...');
    try {
      await migrate(db, {
        migrationsFolder: path.resolve(__dirname, '../db/migrations'),
      });
      fastify.log.info('Database migrations completed successfully');
    } catch (error) {
      fastify.log.error({ err: error }, 'Database migration failed');
      throw error;
    }
  }

  // On close hook: pool.end()
  fastify.addHook('onClose', async () => {
    fastify.log.info('Closing database pool...');
    await pool.end();
  });
};

export default fp(dbPlugin, { name: 'db-plugin' });
