import { and, desc, eq, gte, isNotNull, not } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import Redis from 'ioredis';

import { config } from '../../config';
import * as schema from '../../db/schema';
import { aiInsights, signalExitAnalysis, signals, strategies, strategyHealth } from '../../db/schema';
import { logger } from '../../utils/logger';
import { NewsAssessment, newsService } from '../news/news.service';
import { AppError, ErrorCode } from '../../utils/typed-errors';
import { aiAnalysisCounter, aiAnalysisDurationHistogram } from '../../utils/metrics';

let globalRedis: Redis | null = null;
function getRedis(): Redis | null {
  if (!config.REDIS_URL) return null;
  if (!globalRedis) {
    try {
      const isUpstash = config.REDIS_URL.startsWith('rediss://');
      if (isUpstash) {
        globalRedis = new Redis(config.REDIS_URL, {
          tls: {},
          lazyConnect: true,
          maxRetriesPerRequest: 3,
        });
      } else {
        globalRedis = new Redis(config.REDIS_URL, {
          maxRetriesPerRequest: null,
        });
      }
    } catch (err) {
      logger.warn({ err }, 'Failed to initialize Redis client in AIService');
      globalRedis = null;
    }
  }
  return globalRedis;
}

import {
  AIInsight,
  EarlyExitAnalysisResult,
  EarlyExitContext,
  InsightsContext,
  SignalAnalysisContext,
  SignalAnalysisResult,
} from './ai-context.types';
import { IAIProvider } from './ai-provider.interface';
import { GeminiProvider } from './gemini-provider';
import { GroqProvider } from './groq-provider';
import { OpenAIProvider } from './openai-provider';
import { ClaudeProvider } from './claude-provider';


type DB = NodePgDatabase<typeof schema>;

interface RegisteredProvider {
  name: string;
  provider: IAIProvider;
  isFailed: boolean;
  lastFailureTime: number;
}

/** Confidence ceiling while a high-impact release is on top of the trade. */
const UNSAFE_NEWS_CONFIDENCE_CAP = 35;

/**
 * Put the news verdict on the review, whatever the model wrote: the summary
 * always states it, and an unsafe verdict caps confidence and turns a "take"
 * into "wait".
 */
export function applyNewsVerdict(
  result: SignalAnalysisResult,
  news: NewsAssessment | null
): SignalAnalysisResult {
  if (!news || result.confidence === 0) return result;
  const out: SignalAnalysisResult = {
    ...result,
    summary: `News check: ${news.verdict} ${result.summary}`.trim(),
  };
  if (!news.safe) {
    out.confidence = Math.min(result.confidence, UNSAFE_NEWS_CONFIDENCE_CAP);
    out.recommendation = result.recommendation === 'take' ? 'wait' : result.recommendation;
    out.risk_factors = [news.verdict, ...result.risk_factors];
  } else if (news.level === 'medium') {
    out.risk_factors = [news.verdict, ...result.risk_factors];
  }
  return out;
}

export class AIService {
  private providers: RegisteredProvider[] = [];
  private db: DB;

  constructor(db: DB) {
    this.db = db;

    if (!config.AI_ENABLED) {
      logger.info('AI_ENABLED=false — AIService initialized in disabled mode');
      return;
    }

    const providerOpts = { maxTokens: config.AI_MAX_TOKENS, timeoutMs: config.AI_TIMEOUT_MS };

    // Register active provider based on selection logic
    if (config.AI_PRIMARY_PROVIDER === 'groq' && config.GROQ_API_KEY) {
      this.providers.push({
        name: 'groq',
        provider: new GroqProvider(config.GROQ_API_KEY),
        isFailed: false,
        lastFailureTime: 0,
      });
    } else if (config.AI_PRIMARY_PROVIDER === 'gemini' && config.GEMINI_API_KEY) {
      this.providers.push({
        name: 'gemini',
        provider: new GeminiProvider(config.GEMINI_API_KEY),
        isFailed: false,
        lastFailureTime: 0,
      });
    } else if (config.ANTHROPIC_API_KEY) {
      this.providers.push({
        name: 'claude',
        provider: new ClaudeProvider(config.ANTHROPIC_API_KEY, providerOpts),
        isFailed: false,
        lastFailureTime: 0,
      });
    } else if (config.OPENAI_API_KEY) {
      this.providers.push({
        name: 'openai',
        provider: new OpenAIProvider(config.OPENAI_API_KEY, providerOpts),
        isFailed: false,
        lastFailureTime: 0,
      });
    }

    if (this.providers.length === 0) {
      logger.warn('No AI providers have API keys configured — AI calls will be skipped');
    } else {
      logger.info(
        { providers: this.providers.map((p) => p.name) },
        'AIService initialized with the active provider'
      );
    }
  }

  // ─── analyzeSignal ──────────────────────────────────────────────────────────

  async analyzeSignal(signalId: string): Promise<SignalAnalysisResult> {
    if (!config.AI_ENABLED) {
      return this.disabledResult();
    }

    const redis = getRedis();
    const cacheKey = `ai:analysis:signal:${signalId}`;
    if (redis) {
      try {
        const cached = await redis.get(cacheKey);
        if (cached) {
          logger.info({ signalId }, 'Returning cached AI signal analysis result (Optimization 2)');
          return JSON.parse(cached);
        }
      } catch (err) {
        logger.warn({ err, signalId }, 'Redis read failed in analyzeSignal');
      }
    }

    if (this.providers.length === 0) {
      logger.warn('AI analysis skipped: No active AI providers configured');
      return this.disabledResult();
    }

    // 1. Fetch signal + strategy
    const [signalRow] = await this.db
      .select()
      .from(signals)
      .where(eq(signals.id, signalId));

    if (!signalRow) {
      throw AppError.notFound('Signal', signalId);
    }

    const [strategyRow] = await this.db
      .select()
      .from(strategies)
      .where(eq(strategies.id, signalRow.strategy_id));

    if (!strategyRow) {
      throw AppError.notFound('Strategy', signalRow.strategy_id);
    }

    // 2. Fetch last 10 signals for this strategy
    const recentSignals = await this.db
      .select({
        outcome: signals.outcome,
        actual_rr: signals.actual_rr,
        session: signals.session,
        pair: signals.pair,
      })
      .from(signals)
      .where(
        and(
          eq(signals.strategy_id, signalRow.strategy_id),
          isNotNull(signals.outcome)
        )
      )
      .orderBy(desc(signals.triggered_at))
      .limit(10);

    // 3. Fetch latest strategy health
    const [healthRow] = await this.db
      .select()
      .from(strategyHealth)
      .where(eq(strategyHealth.strategy_id, signalRow.strategy_id))
      .orderBy(desc(strategyHealth.calculated_at))
      .limit(1);

    // 3b. Live news around the signal (never blocks the review if a feed is down)
    let news: NewsAssessment | null = null;
    try {
      news = await newsService.assess(signalRow.pair, signalRow.triggered_at ?? new Date());
    } catch (err) {
      logger.warn({ err, signalId }, 'News assessment unavailable for AI review');
    }

    // 4. Build context
    const context: SignalAnalysisContext = {
      strategy: {
        name: strategyRow.name,
        version: strategyRow.version,
        sessions: strategyRow.sessions ?? [],
        rules_summary: JSON.stringify(strategyRow.rules_json).slice(0, 500),
        backtest_wr: healthRow ? parseFloat(healthRow.backtest_wr ?? '0') : 0,
        backtest_pf: healthRow ? parseFloat(healthRow.profit_factor ?? '0') : 0,
      },
      signal: {
        pair: signalRow.pair,
        asset_class: signalRow.asset_class,
        entry_price: parseFloat(signalRow.entry_price),
        sl_price: parseFloat(signalRow.sl_price),
        tp_price: parseFloat(signalRow.tp_price),
        planned_rr: parseFloat(signalRow.planned_rr),
        session: signalRow.session,
      },
      market: {
        current_price: parseFloat(signalRow.entry_price), // best proxy at signal time
        market_regime: signalRow.market_regime ?? 'unknown',
        htf_bias: signalRow.htf_bias ?? 'unknown',
        news_impact_level: news?.level ?? signalRow.news_impact_level ?? 'none',
        atr: null,
      },
      ...(news
        ? {
            news: {
              level: news.level,
              safe: news.safe,
              verdict: news.verdict,
              scheduled_events: news.events.map((e) => ({
                title: e.title,
                currency: e.currency,
                time: e.time,
                impact: e.impact,
              })),
              recent_headlines: news.headlines.map((h) => h.title),
            },
          }
        : {}),
      health: {
        recent_wr: healthRow ? parseFloat(healthRow.live_wr ?? '0') : 0,
        recent_pf: healthRow ? parseFloat(healthRow.profit_factor ?? '0') : 0,
        deviation_from_bt: healthRow ? parseFloat(healthRow.deviation ?? '0') : 0,
        r_capture_rate: healthRow ? parseFloat(healthRow.r_capture_rate ?? '0') : 0,
      },
      history: recentSignals.map((s) => ({
        outcome: s.outcome ?? 'unknown',
        actual_rr: s.actual_rr ? parseFloat(s.actual_rr) : null,
        session: s.session,
        pair: s.pair,
      })),
    };

    // 5. Call active providers in priority order
    for (const entry of this.providers) {
      // If a provider has failed, skip it unless 10 minutes have passed
      if (entry.isFailed && Date.now() - entry.lastFailureTime < 10 * 60 * 1000) {
        logger.warn({ provider: entry.name, signalId }, 'Skipping failed/exhausted AI provider');
        continue;
      }

      const startTime = Date.now();
      try {
        logger.info({ provider: entry.name, signalId }, 'Attempting AI signal analysis');
        const result = applyNewsVerdict(await entry.provider.analyzeSignal(context), news);

        // Reset failure status on success
        entry.isFailed = false;

        // Collect metrics
        const durationSec = (Date.now() - startTime) / 1000;
        aiAnalysisDurationHistogram.observe(durationSec);
        aiAnalysisCounter.labels(entry.name, 'true').inc();

        // 6. Persist AI fields back to signal
        await this.db
          .update(signals)
          .set({
            ai_confidence: result.confidence.toString(),
            ai_market_summary: result.summary,
            ...(news ? { news_impact_level: news.level } : {}),
          })
          .where(eq(signals.id, signalId));

        if (redis && result && result.confidence !== 0) {
          try {
            await redis.setex(cacheKey, 600, JSON.stringify(result));
          } catch (err) {
            logger.warn({ err, signalId }, 'Redis write failed in analyzeSignal');
          }
        }

        logger.info({ signalId, confidence: result.confidence, provider: entry.name }, 'Signal AI analysis stored successfully');
        return result;
      } catch (err) {
        entry.isFailed = true;
        entry.lastFailureTime = Date.now();

        // Collect metrics
        const durationSec = (Date.now() - startTime) / 1000;
        aiAnalysisDurationHistogram.observe(durationSec);
        aiAnalysisCounter.labels(entry.name, 'false').inc();

        logger.error({ err, provider: entry.name, signalId }, 'AI provider execution failed — falling back to next provider');
      }
    }

    logger.error({ signalId }, 'All available AI providers failed to analyze signal');
    return this.disabledResult();
  }

  // ─── analyzeEarlyExit ───────────────────────────────────────────────────────

  async analyzeEarlyExit(signalId: string): Promise<EarlyExitAnalysisResult> {
    if (!config.AI_ENABLED) {
      return this.disabledExitResult();
    }

    if (this.providers.length === 0) {
      logger.warn('AI early exit analysis skipped: No active AI providers configured');
      return this.disabledExitResult();
    }

    // 1. Fetch signal + exit analysis record
    const [signalRow] = await this.db
      .select()
      .from(signals)
      .where(eq(signals.id, signalId));

    if (!signalRow) {
      throw AppError.notFound('Signal', signalId);
    }

    const [exitRow] = await this.db
      .select()
      .from(signalExitAnalysis)
      .where(eq(signalExitAnalysis.signal_id, signalId))
      .orderBy(desc(signalExitAnalysis.created_at))
      .limit(1);

    if (!exitRow) {
      throw new AppError(
        ErrorCode.NOT_FOUND,
        `No exit analysis record found for signal ${signalId}`,
        404,
        { signalId }
      );
    }

    // 2. Fetch last 5 early exits for same pair + strategy
    const similarExits = await this.db
      .select({
        actual_rr: signals.actual_rr,
        exit_validated: signals.exit_validated,
        early_exit_zone_type: signals.early_exit_zone_type,
      })
      .from(signals)
      .where(
        and(
          eq(signals.strategy_id, signalRow.strategy_id),
          eq(signals.pair, signalRow.pair),
          eq(signals.outcome, 'early_exit'),
          isNotNull(signals.exit_validated)
        )
      )
      .orderBy(desc(signals.triggered_at))
      .limit(5);

    // 3. Build context
    const context: EarlyExitContext = {
      signal: {
        pair: signalRow.pair,
        entry_price: parseFloat(signalRow.entry_price),
        sl_price: parseFloat(signalRow.sl_price),
        tp_price: parseFloat(signalRow.tp_price),
        planned_rr: parseFloat(signalRow.planned_rr),
        exit_price: parseFloat(exitRow.exit_price),
        exit_r: parseFloat(exitRow.exit_r),
      },
      exit_reason: signalRow.early_exit_reason ?? 'unspecified',
      exit_zone_type: exitRow.exit_zone_type ?? 'unknown',
      max_r_after_exit: exitRow.max_r_after_exit ? parseFloat(exitRow.max_r_after_exit) : null,
      price_hit_tp_after: exitRow.price_hit_tp_after ?? null,
      session: signalRow.session,
      similar_exits: similarExits.map((s) => ({
        exit_r: s.actual_rr ? parseFloat(s.actual_rr) : 0,
        was_correct: s.exit_validated ?? false,
        zone_type: s.early_exit_zone_type ?? 'unknown',
      })),
    };

    // 4. Call active providers in priority order
    for (const entry of this.providers) {
      if (entry.isFailed && Date.now() - entry.lastFailureTime < 10 * 60 * 1000) {
        logger.warn({ provider: entry.name, signalId }, 'Skipping failed/exhausted AI provider');
        continue;
      }

      const startTime = Date.now();
      try {
        logger.info({ provider: entry.name, signalId }, 'Attempting AI early exit analysis');
        const result = await entry.provider.analyzeEarlyExit(context);

        // Reset failure status on success
        entry.isFailed = false;

        // Collect metrics
        const durationSec = (Date.now() - startTime) / 1000;
        aiAnalysisDurationHistogram.observe(durationSec);
        aiAnalysisCounter.labels(entry.name, 'true').inc();

        // 5. Persist AI exit analysis to signal
        await this.db
          .update(signals)
          .set({ ai_exit_analysis: result.full_analysis })
          .where(eq(signals.id, signalId));

        logger.info({ signalId, exitQuality: result.exit_quality, provider: entry.name }, 'Early exit AI analysis stored successfully');
        return result;
      } catch (err) {
        entry.isFailed = true;
        entry.lastFailureTime = Date.now();

        // Collect metrics
        const durationSec = (Date.now() - startTime) / 1000;
        aiAnalysisDurationHistogram.observe(durationSec);
        aiAnalysisCounter.labels(entry.name, 'false').inc();

        logger.error({ err, provider: entry.name, signalId }, 'AI provider execution failed — falling back to next provider');
      }
    }

    logger.error({ signalId }, 'All available AI providers failed to analyze early exit');
    return this.disabledExitResult();
  }

  // ─── generateStrategyInsights ───────────────────────────────────────────────

  async generateStrategyInsights(strategyId: string, days: number): Promise<AIInsight[]> {
    if (!config.AI_ENABLED) {
      return [];
    }

    const redis = getRedis();
    const cacheKey = `ai:insights:${strategyId}:${days}`;
    if (redis) {
      try {
        const cached = await redis.get(cacheKey);
        if (cached) {
          logger.info({ strategyId, days }, 'Returning cached AI strategy insights (Optimization 2)');
          return JSON.parse(cached);
        }
      } catch (err) {
        logger.warn({ err, strategyId, days }, 'Redis read failed in generateStrategyInsights');
      }
    }

    if (this.providers.length === 0) {
      logger.warn('AI insights generation skipped: No active AI providers configured');
      return [];
    }

    // 1. Fetch all signals for strategy in last {days} days
    const since = new Date();
    since.setDate(since.getDate() - days);

    const allSignals = await this.db
      .select()
      .from(signals)
      .where(
        and(
          eq(signals.strategy_id, strategyId),
          gte(signals.triggered_at, since)
        )
      );

    const total = allSignals.length;
    const wins = allSignals.filter((s) => s.outcome === 'win').length;
    const losses = allSignals.filter((s) => s.outcome === 'loss').length;
    const early_exits = allSignals.filter((s) => s.outcome === 'early_exit').length;
    const skips = allSignals.filter((s) => s.outcome === 'not_taken').length;
    const expires = allSignals.filter((s) => s.outcome === 'expired').length;

    const closedSignals = allSignals.filter((s) => s.actual_rr !== null);
    const avg_planned_rr =
      total > 0
        ? allSignals.reduce((sum, s) => sum + parseFloat(s.planned_rr), 0) / total
        : 0;
    const avg_actual_rr =
      closedSignals.length > 0
        ? closedSignals.reduce((sum, s) => sum + parseFloat(s.actual_rr!), 0) / closedSignals.length
        : 0;
    const r_capture_rate = avg_planned_rr > 0 ? avg_actual_rr / avg_planned_rr : 0;

    // 2. Aggregate by session: win count, loss count, win_rate per session
    const sessionMap: Record<string, { count: number; wins: number; losses: number }> = {};
    for (const s of allSignals) {
      if (!sessionMap[s.session]) sessionMap[s.session] = { count: 0, wins: 0, losses: 0 };
      sessionMap[s.session]!.count++;
      if (s.outcome === 'win') sessionMap[s.session]!.wins++;
      if (s.outcome === 'loss') sessionMap[s.session]!.losses++;
    }
    const session_breakdown: Record<string, { count: number; win_rate: number }> = {};
    for (const [sess, data] of Object.entries(sessionMap)) {
      session_breakdown[sess] = {
        count: data.count,
        win_rate: data.count > 0 ? data.wins / data.count : 0,
      };
    }

    // 3. Aggregate by pair: win count, loss count, avg_rr, avg_actual_rr
    const pairMap: Record<string, { count: number; wins: number; losses: number; planned_rr_sum: number; actual_rr_sum: number; actual_rr_count: number }> = {};
    for (const s of allSignals) {
      if (!pairMap[s.pair]) pairMap[s.pair] = { count: 0, wins: 0, losses: 0, planned_rr_sum: 0, actual_rr_sum: 0, actual_rr_count: 0 };
      pairMap[s.pair]!.count++;
      if (s.outcome === 'win') pairMap[s.pair]!.wins++;
      if (s.outcome === 'loss') pairMap[s.pair]!.losses++;
      pairMap[s.pair]!.planned_rr_sum += parseFloat(s.planned_rr);
      if (s.actual_rr) {
        pairMap[s.pair]!.actual_rr_sum += parseFloat(s.actual_rr);
        pairMap[s.pair]!.actual_rr_count++;
      }
    }
    const pair_breakdown: Record<string, { count: number; win_rate: number; avg_rr: number }> = {};
    for (const [pair, data] of Object.entries(pairMap)) {
      pair_breakdown[pair] = {
        count: data.count,
        win_rate: data.count > 0 ? data.wins / data.count : 0,
        avg_rr: data.actual_rr_count > 0 ? data.actual_rr_sum / data.actual_rr_count : 0,
      };
    }

    // 4. Calculate early_exit_accuracy, skip_accuracy, expired_tp_hit_rate
    const earlyExitSignals = allSignals.filter((s) => s.outcome === 'early_exit');
    const correctExits = earlyExitSignals.filter((s) => s.exit_validated === true).length;
    const early_exit_accuracy =
      earlyExitSignals.length > 0 ? correctExits / earlyExitSignals.length : 0;

    const skippedSignals = allSignals.filter((s) => s.outcome === 'not_taken');
    const correctSkips = skippedSignals.filter((s) => s.skip_validated === true).length;
    const skip_accuracy = skippedSignals.length > 0 ? correctSkips / skippedSignals.length : 0;

    // expired_tp_hit_rate: placeholder — market data lookup not available at insight generation time
    const expired_tp_hit_rate = 0;

    // 5. Build InsightsContext
    const context: InsightsContext = {
      strategy_id: strategyId,
      period_days: days,
      signals_summary: {
        total,
        wins,
        losses,
        early_exits,
        skips,
        expires,
        avg_planned_rr,
        avg_actual_rr,
        r_capture_rate,
        session_breakdown,
        pair_breakdown,
        early_exit_accuracy,
        skip_accuracy,
        expired_tp_hit_rate,
      },
    };

    // 6. Call active providers in priority order
    for (const entry of this.providers) {
      if (entry.isFailed && Date.now() - entry.lastFailureTime < 10 * 60 * 1000) {
        logger.warn({ provider: entry.name, strategyId }, 'Skipping failed/exhausted AI provider');
        continue;
      }

      try {
        logger.info({ provider: entry.name, strategyId }, 'Attempting AI performance insights generation');
        const rawInsights = await entry.provider.generateInsights(context);

        // Reset failure status on success
        entry.isFailed = false;

        // 7. Filter: only keep insights with data_points >= 5 (minimum sample size)
        const insights = rawInsights.filter((i) => i.data_points >= 5);

        // 8. Delete previous un-dismissed insights for this strategy before inserting fresh ones
        await this.db
          .delete(aiInsights)
          .where(
            and(
              eq(aiInsights.strategy_id, strategyId),
              not(aiInsights.is_dismissed)
            )
          );

        // 9. Batch insert new insights
        if (insights.length > 0) {
          await this.db.insert(aiInsights).values(
            insights.map((insight) => ({
              strategy_id: strategyId,
              category: insight.category,
              severity: insight.severity,
              title: insight.title,
              detail: insight.detail,
              data_points: insight.data_points,
              action_recommended: insight.action_recommended,
            }))
          );
        }

        logger.info({ strategyId, days, insightCount: insights.length, provider: entry.name }, 'Strategy insights generated and stored successfully');
        if (redis && insights.length > 0) {
          try {
            await redis.setex(cacheKey, 3600, JSON.stringify(insights));
          } catch (err) {
            logger.warn({ err, strategyId, days }, 'Redis write failed in generateStrategyInsights');
          }
        }
        return insights;
      } catch (err) {
        entry.isFailed = true;
        entry.lastFailureTime = Date.now();
        logger.error({ err, provider: entry.name, strategyId }, 'AI provider execution failed — falling back to next provider');
      }
    }

    logger.error({ strategyId }, 'All available AI providers failed to generate strategy insights');
    return [];
  }

  // ─── Provider resolution with fallback (retained for external compatibility) ───

  private async resolveProvider(_method: string): Promise<IAIProvider | null> {
    for (const entry of this.providers) {
      if (entry.isFailed && Date.now() - entry.lastFailureTime < 10 * 60 * 1000) {
        continue;
      }
      return entry.provider;
    }
    return null;
  }

  // ─── Disabled-mode safe defaults ─────────────────────────────────────────────

  private disabledResult(): SignalAnalysisResult {
    return {
      confidence: 0,
      summary: 'AI analysis is disabled or unavailable.',
      risk_factors: [],
      supporting_factors: [],
      recommendation: 'wait',
      reasoning: 'AI_ENABLED is false or no providers are fully active.',
    };
  }

  private disabledExitResult(): EarlyExitAnalysisResult {
    return {
      exit_quality: 'neutral',
      lesson: 'AI analysis is disabled or unavailable.',
      pattern_match: null,
      full_analysis: 'AI_ENABLED is false or no providers are fully active.',
    };
  }

  async generateStrategyDraft(systemPrompt: string, userPrompt: string): Promise<string> {
    if (!config.AI_ENABLED) {
      throw new Error('AI is disabled');
    }

    if (this.providers.length === 0) {
      throw new Error('No AI providers configured');
    }

    for (const entry of this.providers) {
      if (entry.isFailed && Date.now() - entry.lastFailureTime < 10 * 60 * 1000) {
        logger.warn({ provider: entry.name }, 'Skipping failed/exhausted AI provider for strategy draft');
        continue;
      }

      try {
        let rawText = '';
        logger.info({ provider: entry.name }, 'Attempting AI strategy draft generation');

        if (entry.provider instanceof GroqProvider) {
          const client = (entry.provider as any).client;
          const response = await client.chat.completions.create({
            model: 'llama-3.3-70b-versatile',
            max_tokens: 4000,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          });
          rawText = response.choices[0]?.message?.content ?? '';
        } else if (entry.provider instanceof GeminiProvider) {
          const res = await (entry.provider as any).callGemini(systemPrompt, userPrompt);
          rawText = res.text;
        } else if (entry.provider instanceof OpenAIProvider) {
          const client = (entry.provider as any).client;
          const response = await client.chat.completions.create({
            model: 'gpt-4o',
            max_tokens: 4000,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          });
          rawText = response.choices[0]?.message?.content ?? '';
        } else if (entry.provider instanceof ClaudeProvider) {
          const client = (entry.provider as any).client;
          const response = await client.messages.create({
            model: 'claude-3-5-sonnet-20241022',
            max_tokens: 4000,
            system: systemPrompt,
            messages: [{ role: 'user', content: userPrompt }],
          });
          const firstBlock = response.content[0];
          rawText = firstBlock?.type === 'text' ? firstBlock.text : '';
        } else {
          continue;
        }

        if (!rawText) {
          throw new Error('Empty response from AI provider');
        }

        // Reset failure status on success
        entry.isFailed = false;
        return rawText;
      } catch (err) {
        entry.isFailed = true;
        entry.lastFailureTime = Date.now();
        logger.error({ err, provider: entry.name }, 'AI provider draft generation failed — trying fallback');
      }
    }

    throw new Error('All available AI providers failed to generate strategy draft');
  }

  async generateExitSuggestion(systemPrompt: string, userPrompt: string): Promise<string> {
    if (!config.AI_ENABLED) {
      throw new Error('AI is disabled');
    }

    if (this.providers.length === 0) {
      throw new Error('No AI providers configured');
    }

    for (const entry of this.providers) {
      if (entry.isFailed && Date.now() - entry.lastFailureTime < 10 * 60 * 1000) {
        logger.warn({ provider: entry.name }, 'Skipping failed/exhausted AI provider for exit suggestion');
        continue;
      }

      try {
        let rawText = '';
        logger.info({ provider: entry.name }, 'Attempting AI exit suggestion generation');

        if (entry.provider instanceof GroqProvider) {
          const client = (entry.provider as any).client;
          const response = await client.chat.completions.create({
            model: 'llama-3.3-70b-versatile',
            max_tokens: 1000,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          });
          rawText = response.choices[0]?.message?.content ?? '';
        } else if (entry.provider instanceof GeminiProvider) {
          const res = await (entry.provider as any).callGemini(systemPrompt, userPrompt);
          rawText = res.text;
        } else if (entry.provider instanceof OpenAIProvider) {
          const client = (entry.provider as any).client;
          const response = await client.chat.completions.create({
            model: 'gpt-4o',
            max_tokens: 1000,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          });
          rawText = response.choices[0]?.message?.content ?? '';
        } else if (entry.provider instanceof ClaudeProvider) {
          const client = (entry.provider as any).client;
          const response = await client.messages.create({
            model: 'claude-3-5-sonnet-20241022',
            max_tokens: 1000,
            system: systemPrompt,
            messages: [{ role: 'user', content: userPrompt }],
          });
          const firstBlock = response.content[0];
          rawText = firstBlock?.type === 'text' ? firstBlock.text : '';
        } else {
          continue;
        }

        if (!rawText) {
          throw new Error('Empty response from AI provider');
        }

        // Reset failure status on success
        entry.isFailed = false;
        return rawText;
      } catch (err) {
        entry.isFailed = true;
        entry.lastFailureTime = Date.now();
        logger.error({ err, provider: entry.name }, 'AI provider exit suggestion failed — trying fallback');
      }
    }

    throw new Error('All available AI providers failed to generate exit suggestion');
  }
}
