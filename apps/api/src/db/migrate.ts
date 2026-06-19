import * as path from 'path';

import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

import { logger } from '../utils/logger';

import { db, pool } from './client';

async function createHypertable(): Promise<void> {
  try {
    // Create TimescaleDB hypertable on market_data if not already created.
    // The IF NOT EXISTS flag makes this idempotent — safe to run on every migration.
    // OPTIMIZATION 1: Add chunk_time_interval => INTERVAL '7 days' for optimal 1h candle storage chunks.
    await db.execute(
      sql`SELECT create_hypertable('market_data', 'time', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE)`
    );
    logger.info('TimescaleDB hypertable ensured on market_data.time (7 days chunk interval)');

    // OPTIMIZATION 1: Add continuous aggregate for 1D from 1h data (pre-computed daily candles)
    await db.execute(
      sql`
        CREATE MATERIALIZED VIEW IF NOT EXISTS market_data_1d
        WITH (timescaledb.continuous) AS
        SELECT
          time_bucket('1 day', time) AS time,
          pair,
          '1D'::varchar as timeframe,
          first(open, time) as open,
          max(high) as high,
          min(low) as low,
          last(close, time) as close,
          sum(volume) as volume
        FROM market_data
        WHERE timeframe = '1h'
        GROUP BY time_bucket('1 day', time), pair
        WITH NO DATA;
      `
    );
    logger.info('TimescaleDB continuous aggregate market_data_1d ensured');
  } catch (error) {
    // If TimescaleDB extension is not installed, log a warning but do not fail.
    // The table will still work as a regular PostgreSQL table.
    logger.warn(
      { error },
      'Could not create TimescaleDB hypertable/aggregate (TimescaleDB may not be installed). market_data will function as a regular table.'
    );
  }
}

async function runMigrations(): Promise<void> {
  logger.info('Running database migrations...');
  try {
    await migrate(db, {
      migrationsFolder: path.resolve(__dirname, 'migrations'),
    });
    logger.info('Database migrations completed successfully!');

    // Ensure TimescaleDB hypertable is created after schema is in place
    await createHypertable();
  } catch (error) {
    logger.error({ error }, 'Database migration failed');
    process.exit(1);
  } finally {
    // End the pool connection after migrations run
    await pool.end();
  }
}

runMigrations();
