export * from './enums';
export * from './strategies';
export * from './signals';
export * from './strategy-health';
export * from './signal-exit-analysis';
export * from './market-data';
export * from './ai-insights';
export * from './devices';
export * from './ai-strategy-drafts';
export * from './users';
export * from './sessions';
export * from './backtest-runs';
export * from './order-flow';
export * from './risk';
export * from './derivatives';

import { aiInsights } from './ai-insights';
import { pushDevices } from './devices';
import { marketData } from './market-data';
import { signalExitAnalysis } from './signal-exit-analysis';
import { signals } from './signals';
import { strategies } from './strategies';
import { strategyHealth } from './strategy-health';
import { aiStrategyDrafts } from './ai-strategy-drafts';
import { users } from './users';
import { userSessions } from './sessions';

// Inferred TypeScript types for Select queries
export type Strategy = typeof strategies.$inferSelect;
export type Signal = typeof signals.$inferSelect;
export type StrategyHealth = typeof strategyHealth.$inferSelect;
export type SignalExitAnalysis = typeof signalExitAnalysis.$inferSelect;
export type MarketData = typeof marketData.$inferSelect;
export type PushDevice = typeof pushDevices.$inferSelect;
export type StrategyDraft = typeof aiStrategyDrafts.$inferSelect;
export type User = typeof users.$inferSelect;
export type UserSession = typeof userSessions.$inferSelect;

// Inferred TypeScript types for Insert operations
export type NewStrategy = typeof strategies.$inferInsert;
export type NewSignal = typeof signals.$inferInsert;
export type NewStrategyHealth = typeof strategyHealth.$inferInsert;
export type NewSignalExitAnalysis = typeof signalExitAnalysis.$inferInsert;
export type NewMarketData = typeof marketData.$inferInsert;
export type NewPushDevice = typeof pushDevices.$inferInsert;
export type NewStrategyDraft = typeof aiStrategyDrafts.$inferInsert;
export type NewUser = typeof users.$inferInsert;
export type NewUserSession = typeof userSessions.$inferInsert;

// AI Insights — re-exported from ai-insights.ts for convenience
export { aiInsights, pushDevices, aiStrategyDrafts, users, userSessions };
export * from './exchange';
export * from './portfolio-days';
