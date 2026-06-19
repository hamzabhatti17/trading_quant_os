import { eq, lt, and, desc } from 'drizzle-orm';
import Redis from 'ioredis';

import { db } from '../../db/client';
import { aiStrategyDrafts, strategies, signals, strategyHealth } from '../../db/schema';
import { config } from '../../config';
import { AIService } from './ai.service';
import { StrategyDraftResponseSchema } from './ai-response.schemas';

export type AssetClass = 'crypto' | 'forex' | 'gold' | 'stock';

export interface StrategyDraftInput {
  asset_class: AssetClass;
  pairs: string[];
  sessions: string[];
  inspiration: 'improve_existing' | 'new_approach' | 'fix_weakness';
  existing_strategy_id?: string;
  target_rr: number;
  notes?: string;
}

let redisInstance: Redis | null = null;
function getRedis(): Redis {
  if (!redisInstance) {
    redisInstance = new Redis(config.REDIS_URL, {
      maxRetriesPerRequest: null,
    });
  }
  return redisInstance;
}

export class StrategyDraftService {
  private aiService: AIService;

  constructor() {
    this.aiService = new AIService(db);
  }

  async generateDraftStrategy(input: StrategyDraftInput): Promise<any> {
    // 1. Enforce rate limiting: Max 3 drafts per day
    const redis = getRedis();
    const today = new Date().toISOString().split('T')[0];
    const rateLimitKey = `draft_gen_count:${today}`;
    
    const count = await redis.incr(rateLimitKey);
    if (count === 1) {
      await redis.expire(rateLimitKey, 86400); // 1 day TTL
    }
    if (count > 3) {
      throw new Error('Daily AI draft generation limit (3 suggestions) has been reached. Please try again tomorrow.');
    }

    // 2. Gather context based on inspiration type
    const contextData: any = {
      inspiration: input.inspiration,
      desiredParameters: {
        asset_class: input.asset_class,
        pairs: input.pairs,
        sessions: input.sessions,
        target_rr: input.target_rr,
        notes: input.notes
      }
    };

    if (input.inspiration === 'improve_existing' && input.existing_strategy_id) {
      const [strategy] = await db
        .select()
        .from(strategies)
        .where(eq(strategies.id, input.existing_strategy_id));

      if (!strategy) {
        throw new Error(`Strategy not found: ${input.existing_strategy_id}`);
      }

      const recentSignals = await db
        .select()
        .from(signals)
        .where(eq(signals.strategy_id, input.existing_strategy_id))
        .orderBy(desc(signals.triggered_at))
        .limit(50);

      const [health] = await db
        .select()
        .from(strategyHealth)
        .where(eq(strategyHealth.strategy_id, input.existing_strategy_id))
        .orderBy(desc(strategyHealth.calculated_at))
        .limit(1);

      contextData.targetStrategy = {
        name: strategy.name,
        description: strategy.description,
        asset_classes: strategy.asset_classes,
        supported_pairs: strategy.supported_pairs,
        sessions: strategy.sessions,
        rules_json: strategy.rules_json,
      };
      
      contextData.recentSignals = recentSignals.map((s) => ({
        pair: s.pair,
        session: s.session,
        outcome: s.outcome,
        planned_rr: s.planned_rr,
        actual_rr: s.actual_rr,
        market_regime: s.market_regime,
        htf_bias: s.htf_bias,
      }));

      contextData.health = health ? {
        total_signals: health.total_signals,
        win_rate: health.win_rate,
        profit_factor: health.profit_factor,
        max_drawdown: health.max_drawdown,
        avg_rr: health.avg_rr,
      } : null;

    } else if (input.inspiration === 'fix_weakness') {
      const lowHealthRecords = await db
        .select()
        .from(strategyHealth)
        .where(lt(strategyHealth.health_score, '50.00'))
        .orderBy(desc(strategyHealth.calculated_at))
        .limit(10);

      const weaknesses = [];
      for (const health of lowHealthRecords) {
        const [strat] = await db
          .select()
          .from(strategies)
          .where(eq(strategies.id, health.strategy_id));

        if (strat) {
          weaknesses.push({
            name: strat.name,
            description: strat.description,
            health: {
              health_score: health.health_score,
              win_rate: health.win_rate,
              profit_factor: health.profit_factor,
              max_drawdown: health.max_drawdown,
            }
          });
        }
      }
      contextData.weaknesses = weaknesses;

    } else {
      // Default fallback / new approach: Fetch general metadata of all strategies & their performance
      const allStrategies = await db.select().from(strategies);
      const summaries = [];
      for (const strat of allStrategies) {
        const [health] = await db
          .select()
          .from(strategyHealth)
          .where(eq(strategyHealth.strategy_id, strat.id))
          .orderBy(desc(strategyHealth.calculated_at))
          .limit(1);

        summaries.push({
          name: strat.name,
          description: strat.description,
          health: health ? {
            win_rate: health.win_rate,
            profit_factor: health.profit_factor,
            health_score: health.health_score,
          } : null
        });
      }
      contextData.allStrategiesSummary = summaries;
    }

    // 3. Prompt AI
    const systemPrompt = `You are a quantitative trading strategy researcher. Generate a concrete, testable trading strategy hypothesis based on the trader's historical performance data.
The strategy must be specific enough to backtest. Output only valid JSON.
Your JSON must strictly match the following schema:
{
  "name": "string (AI-generated name)",
  "hypothesis": "string (explanation of why this setup should work, based on historical patterns or market regimes)",
  "entry_conditions": ["string (detailed condition 1)", "string (detailed condition 2)"],
  "exit_conditions": ["string (detailed exit 1)", "string (detailed exit 2)"],
  "session_recommendation": ["string"],
  "pair_recommendation": ["string"],
  "expected_rr": number (desirable ratio, must be >= target_rr requested),
  "confidence_in_hypothesis": number (value between 0 and 100),
  "reasoning": "string (detailed walkthrough of the quantitative basis for the entry/exit rules)",
  "warnings": ["string (potential failure modes, regime changes, or market conditions to watch out for)"],
  "rules_json_draft": {
    "timeframes": ["string"],
    "indicators": ["string"],
    "parameters": {
      "key": "value"
    }
  }
}`;

    const userPrompt = `Generate a strategy draft using the following context and parameters:
${JSON.stringify(contextData, null, 2)}`;

    // 4. Call AIService
    const rawResult = await this.aiService.generateStrategyDraft(systemPrompt, userPrompt);
    
    // 5. Parse response and validate with Zod
    const stripped = rawResult
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```\s*$/, '')
      .trim();
    
    const parsedJson = JSON.parse(stripped);
    const validated = StrategyDraftResponseSchema.parse(parsedJson);

    // 6. Save in DB
    const [inserted] = await db
      .insert(aiStrategyDrafts)
      .values({
        name: validated.name,
        hypothesis: validated.hypothesis,
        entry_conditions: validated.entry_conditions,
        exit_conditions: validated.exit_conditions,
        session_recommendation: validated.session_recommendation,
        pair_recommendation: validated.pair_recommendation,
        expected_rr: validated.expected_rr.toString(),
        confidence_in_hypothesis: validated.confidence_in_hypothesis.toString(),
        reasoning: validated.reasoning,
        warnings: validated.warnings,
        rules_json_draft: validated.rules_json_draft,
        inspiration_type: input.inspiration,
        source_strategy_id: input.existing_strategy_id || null,
        is_approved: false,
        is_rejected: false,
      })
      .returning();

    return inserted;
  }
}
