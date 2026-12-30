import { FastifyInstance } from 'fastify';

import { authRoutes } from './auth/auth.routes';
import { aiRoutes } from './ai/ai.routes';
import { backtestResultsRoutes } from './backtest/backtest-results.routes';
import { backtestRoutes } from './backtest/backtest.routes';
import { chartsRoutes } from './charts/charts.routes';
import { exchangeRoutes } from './exchange/exchange.routes';
import { newsRoutes } from './news/news.routes';
import { devicesRoutes } from './devices/devices.routes';
import { healthRoutes } from './health.routes';
import { marketDataIngestRoutes } from './market-data/market-data-ingest.routes';
import { marketDataRoutes } from './market-data/market-data.routes';
import { signalsRoutes } from './signals/signals.routes';
import { strategiesRoutes } from './strategies/strategies.routes';
import { adminUsersRoutes } from './admin/users.routes';
import { paperTradingRoutes } from './paper-trading/paper-trading.routes';
import { portfolioRoutes } from './portfolio/portfolio.routes';
import { riskRoutes } from './risk/risk.routes';
import { systemRoutes } from './system.routes';

export async function registerRoutes(app: FastifyInstance): Promise<void> {
  // Auth routes must be registered first — login and refresh are public
  await app.register(authRoutes, { prefix: '/auth' });

  // Public health endpoint (no auth) — see health.routes.ts
  await app.register(healthRoutes);

  // Authenticated system endpoints (/system/health, /system/queues, /system/logs)
  await app.register(systemRoutes);

  await app.register(exchangeRoutes, { prefix: '/exchange' });
  await app.register(strategiesRoutes, { prefix: '/strategies' });
  await app.register(signalsRoutes, { prefix: '/signals' });
  await app.register(backtestRoutes, { prefix: '/backtest' });
  // Finished runs pushed by the quant engine — x-internal-key auth, no JWT
  await app.register(backtestResultsRoutes, { prefix: '/backtest' });
  await app.register(chartsRoutes, { prefix: '/charts' });
  await app.register(aiRoutes, { prefix: '/ai' });
  // Economic calendar, crypto headlines and the per-pair news verdict
  await app.register(newsRoutes, { prefix: '/news' });
  await app.register(devicesRoutes, { prefix: '/devices' });
  await app.register(adminUsersRoutes, { prefix: '/admin/users' });
  // Risk limits, kill switch, positions, audit log and Telegram alerts
  await app.register(riskRoutes, { prefix: '/risk' });
  // Paper trading of the quant portfolio, read only
  await app.register(portfolioRoutes, { prefix: '/portfolio' });
  // Paper trading control proxy (forwards to Python quant engine)
  await app.register(paperTradingRoutes, { prefix: '/paper-trading' });
  // Market data proxy (sync, status, coverage, ohlcv)
  await app.register(marketDataRoutes, { prefix: '/market-data' });
  // Candle push endpoint for external feeders (MT5 bridge) — x-internal-key auth, no JWT
  await app.register(marketDataIngestRoutes, { prefix: '/market-data' });
}
