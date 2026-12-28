import bcrypt from 'bcryptjs';

import { logger } from '../utils/logger';

import { db, pool } from './client';
import { backtestRuns, signals, strategies, users } from './schema';

async function seed(): Promise<void> {
  logger.info('Seeding database...');
  try {
    // Clean up existing data to prevent duplicate primary key/unique issues in seed runs
    logger.info('Cleaning up existing data...');
    await db.delete(signals);
    await db.delete(backtestRuns);
    await db.delete(strategies);
    await db.delete(users);

    // Seed dev users — passwords are bcrypt-hashed, never stored as plain text
    logger.info('Seeding users...');
    const BCRYPT_ROUNDS = 10;
    await db.insert(users).values([
      {
        name: 'Admin',
        email: 'admin@quantos.local',
        password_hash: await bcrypt.hash('admin123', BCRYPT_ROUNDS),
        role: 'admin'
      },
      {
        name: 'Editor',
        email: 'editor@quantos.local',
        password_hash: await bcrypt.hash('editor123', BCRYPT_ROUNDS),
        role: 'editor'
      },
      {
        name: 'Viewer',
        email: 'viewer@quantos.local',
        password_hash: await bcrypt.hash('viewer123', BCRYPT_ROUNDS),
        role: 'viewer'
      }
    ]);
    logger.info('Seeded 3 dev users (admin, editor, viewer)');

    const inserted = await db.insert(strategies).values({
      name: 'Liquidity Sweep V1',
      description: 'Finds sweeps of key liquidity levels on high timeframe support/resistance before checking for low timeframe structure shifts.',
      version: 1,
      status: 'draft',
      rules_json: {
        timeframes: ['1H', '15M'],
        indicators: ['ATR', 'EMA'],
        parameters: { sweep_multiplier: 1.05 }
      },
      asset_classes: ['crypto'],
      supported_pairs: ['BTCUSDT'],
      sessions: ['NY', 'LDN'],
      min_rr_to_generate: '2.0000',
      preferred_rr: '3.0000',
      signal_expiry_minutes: 240,
      min_winrate: '0.4500',
      min_profit_factor: '1.4000',
      max_drawdown: '0.2000',
      early_exit_allowed: true,
      r_capture_threshold: '0.6500',
      notes: 'Initial test of the liquidity sweep model'
    }).returning();
    const strategy = inserted[0];
    if (!strategy) {
      throw new Error('Failed to create seed strategy');
    }

    logger.info({ strategyId: strategy.id }, 'Created seed strategy');

    const insertedGold = await db.insert(strategies).values({
      name: 'Gold Breakout V1',
      description: 'Finds breakouts on gold (XAUUSD) during key market sessions.',
      version: 1,
      status: 'active',
      rules_json: {
        timeframes: ['1H'],
        indicators: ['EMA'],
        parameters: { breakout_factor: 1.02 }
      },
      asset_classes: ['gold'],
      supported_pairs: ['XAUUSD'],
      sessions: ['NY', 'LDN'],
      min_rr_to_generate: '2.0000',
      preferred_rr: '3.0000',
      signal_expiry_minutes: 240,
      min_winrate: '0.5000',
      min_profit_factor: '1.5000',
      max_drawdown: '0.1500',
      early_exit_allowed: true,
      r_capture_threshold: '0.7000',
      notes: 'Initial test of the gold breakout model'
    }).returning();
    const goldStrategy = insertedGold[0];
    if (!goldStrategy) {
      throw new Error('Failed to create seed gold strategy');
    }

    logger.info({ strategyId: goldStrategy.id }, 'Created seed gold strategy');

    logger.info('Inserting signals...');
    const insertedSignals = await db.insert(signals).values([
      {
        strategy_id: strategy.id,
        strategy_version: strategy.version,
        asset_class: 'crypto',
        pair: 'BTCUSDT',
        type: 'backtest',
        status: 'generated',
        entry_price: '65000.00000000',
        sl_price: '64500.00000000',
        tp_price: '66500.00000000',
        planned_rr: '3.0000',
        expiry_minutes: 240,
        session: 'NY',
        market_regime: 'Bullish Expansion',
        htf_bias: 'Bullish',
        ai_confidence: '78.50',
        triggered_at: new Date()
      },
      {
        strategy_id: strategy.id,
        strategy_version: strategy.version,
        asset_class: 'crypto',
        pair: 'BTCUSDT',
        type: 'paper',
        status: 'pending_review',
        entry_price: '66000.00000000',
        sl_price: '65500.00000000',
        tp_price: '67500.00000000',
        planned_rr: '3.0000',
        expiry_minutes: 240,
        session: 'LDN',
        market_regime: 'Range Bound',
        htf_bias: 'Neutral',
        ai_confidence: '62.00',
        triggered_at: new Date()
      },
      {
        strategy_id: strategy.id,
        strategy_version: strategy.version,
        asset_class: 'crypto',
        pair: 'BTCUSDT',
        type: 'live',
        status: 'closed_win',
        entry_price: '67000.00000000',
        sl_price: '66500.00000000',
        tp_price: '68500.00000000',
        planned_rr: '3.0000',
        actual_rr: '3.0000',
        outcome: 'win',
        actual_pnl: '1500.00000000',
        expiry_minutes: 240,
        session: 'NY',
        market_regime: 'Bullish Expansion',
        htf_bias: 'Bullish',
        ai_confidence: '85.00',
        triggered_at: new Date(),
        executed_at: new Date(),
        closed_at: new Date()
      },
      {
        strategy_id: goldStrategy.id,
        strategy_version: goldStrategy.version,
        asset_class: 'gold',
        pair: 'XAUUSD',
        type: 'paper',
        status: 'generated',
        entry_price: '2350.00000000',
        sl_price: '2340.00000000',
        tp_price: '2370.00000000',
        planned_rr: '2.0000',
        expiry_minutes: 240,
        session: 'NY',
        market_regime: 'Bullish Expansion',
        htf_bias: 'Bullish',
        ai_confidence: '82.00',
        triggered_at: new Date()
      }
    ]).returning();

    logger.info({ count: insertedSignals.length }, 'Signals inserted successfully');
    logger.info('Seeding finished successfully!');
  } catch (error) {
    logger.error({ error }, 'Seeding database failed');
    process.exit(1);
  } finally {
    await pool.end();
  }
}

seed();
