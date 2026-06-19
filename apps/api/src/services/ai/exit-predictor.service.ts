import { eq, and, isNotNull, desc, sql } from 'drizzle-orm';
import Redis from 'ioredis';
import { db } from '../../db/client';
import { signals } from '../../db/schema';
import { config } from '../../config';
import { AIService } from './ai.service';
import { calculateActualRR } from '@quant-os/shared-utils';
import { logger } from '../../utils/logger';

export interface ExitSuggestion {
  current_r: number;
  tp_r: number;
  suggestion_type: 'hold_to_tp' | 'partial_exit' | 'exit_now' | 'move_sl_to_be';
  suggested_exit_r: number | null;
  confidence: number;
  reasoning: string;
  historical_basis: string;
  risk_if_hold: string;
}

export class ExitPredictorService {
  private aiService: AIService;

  constructor(
    private readonly dbClient: typeof db = db,
    private readonly redis: Redis | null = null
  ) {
    this.aiService = new AIService(dbClient);
  }

  async suggestExitForOpenTrade(signalId: string): Promise<ExitSuggestion> {
    // 1. Check Cache first
    if (this.redis) {
      try {
        const cached = await this.redis.get(`exit_suggest:${signalId}`);
        if (cached) {
          logger.info({ signalId }, 'Returning cached exit suggestion');
          return JSON.parse(cached);
        }
      } catch (err) {
        logger.warn({ err, signalId }, 'Failed to read exit suggestion cache from Redis');
      }
    }

    // 2. Fetch open signal from DB
    const [signal] = await this.dbClient
      .select()
      .from(signals)
      .where(eq(signals.id, signalId));

    if (!signal) {
      throw new Error(`Signal not found: ${signalId}`);
    }

    if (signal.status !== 'executed') {
      throw new Error(`Signal is not in executed status (current status: ${signal.status})`);
    }

    // 3. Fetch current market price from Redis or use entry_price as proxy
    let currentPrice = parseFloat(signal.entry_price);
    if (this.redis) {
      try {
        const priceStr = await this.redis.get(`price:${signal.pair}`);
        if (priceStr) {
          const parsed = parseFloat(priceStr);
          if (!isNaN(parsed) && parsed > 0) {
            currentPrice = parsed;
          } else {
            try {
              const jsonParsed = JSON.parse(priceStr);
              const extracted = parseFloat(jsonParsed.price ?? jsonParsed.close ?? '');
              if (!isNaN(extracted) && extracted > 0) {
                currentPrice = extracted;
              }
            } catch {}
          }
        }
      } catch (err) {
        logger.warn({ err, signalId }, 'Failed to fetch current price from Redis');
      }
    }

    // 4. Calculate current R
    const entry = parseFloat(signal.entry_price);
    const sl = parseFloat(signal.sl_price);
    const tp = parseFloat(signal.tp_price);
    const direction: 'long' | 'short' = tp > entry ? 'long' : 'short';
    const current_r = calculateActualRR(entry, sl, currentPrice, direction);

    // 5. Build historical pattern context:
    // a. Fetch last 20 closed trades for same strategy + same session
    const strategySessionTrades = await this.dbClient
      .select()
      .from(signals)
      .where(
        and(
          eq(signals.strategy_id, signal.strategy_id),
          eq(signals.session, signal.session),
          isNotNull(signals.closed_at)
        )
      )
      .orderBy(desc(signals.closed_at))
      .limit(20);

    // Calculate stats
    // avg_max_favorable_r (what's the typical R peak?)
    const favorableRVals = strategySessionTrades
      .map(t => t.max_favorable_r ? parseFloat(t.max_favorable_r) : null)
      .filter((v): v is number => v !== null);

    const avg_max_favorable_r = favorableRVals.length > 0
      ? favorableRVals.reduce((a, b) => a + b, 0) / favorableRVals.length
      : 0;

    // percentile_75_r (75th percentile of max R — conservative target)
    const percentile_75_r = favorableRVals.length > 0
      ? this.calculatePercentile(favorableRVals, 0.75)
      : 0;

    // early_exit_accuracy_at_current_r
    // Fetch all closed early exits for the strategy to calculate exit accuracy at similar R
    const historicalExits = await this.dbClient
      .select()
      .from(signals)
      .where(
        and(
          eq(signals.strategy_id, signal.strategy_id),
          eq(signals.outcome, 'early_exit'),
          isNotNull(signals.exit_validated)
        )
      );

    const similarExits = historicalExits.filter(t => {
      if (!t.actual_rr) return false;
      const r = parseFloat(t.actual_rr);
      return Math.abs(r - current_r) <= 0.5;
    });

    const early_exit_accuracy_at_current_r = similarExits.length > 0
      ? similarExits.filter(t => t.exit_validated === true).length / similarExits.length
      : 1.0; // fallback if no exits at this level yet

    // typical_reversal_zones: where does price usually reverse?
    const zoneCounts: Record<string, number> = {};
    for (const t of strategySessionTrades) {
      if (t.early_exit_zone_type && t.exit_validated === true) {
        zoneCounts[t.early_exit_zone_type] = (zoneCounts[t.early_exit_zone_type] || 0) + 1;
      }
    }
    const typical_reversal_zones = Object.entries(zoneCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([zone]) => zone);

    // If AI is not enabled, show historical stats only (no AI text)
    if (!config.AI_ENABLED) {
      logger.info('AI is disabled. Returning historical stats only (no AI suggestion).');
      const suggestion: ExitSuggestion = {
        current_r,
        tp_r: parseFloat(signal.planned_rr),
        suggestion_type: current_r >= percentile_75_r ? 'exit_now' : 'hold_to_tp',
        suggested_exit_r: percentile_75_r > 0 ? percentile_75_r : null,
        confidence: 50,
        reasoning: `Historical Stats: Typical peak R is ${avg_max_favorable_r.toFixed(2)}, 75th percentile is ${percentile_75_r.toFixed(2)}.`,
        historical_basis: `Based on ${strategySessionTrades.length} strategy session closed trades. Reversal zones: ${typical_reversal_zones.join(', ') || 'none'}.`,
        risk_if_hold: `Historical stats suggest typical reversal occurs around ${avg_max_favorable_r.toFixed(2)}R.`,
      };

      if (this.redis) {
        // Cache suggestion in Redis: TTL 15 minutes (900 seconds)
        await this.redis.setex(`exit_suggest:${signalId}`, 900, JSON.stringify(suggestion));
      }
      return suggestion;
    }

    // 5. Build AI prompt
    const systemPrompt = `You are a quantitative risk management AI for a proprietary trading system.
Your task is to analyze the current state of an open trade, compare it against historical trade patterns for the same strategy and session, and recommend an optimal exit suggestion.
Respond ONLY with a valid JSON object matching the ExitSuggestion schema.
Do NOT include any markdown formatting, backticks, or extra text.

ExitSuggestion Schema:
{
  "current_r": number,
  "tp_r": number,
  "suggestion_type": "hold_to_tp" | "partial_exit" | "exit_now" | "move_sl_to_be",
  "suggested_exit_r": number | null,
  "confidence": number (between 0 and 100),
  "reasoning": "string (concise reasoning backing the suggestion)",
  "historical_basis": "string (evidence-based context, e.g., 'In X similar trades, Y% went to TP from this level')",
  "risk_if_hold": "string (what happens if you hold and it reverses)"
}`;

    const userPrompt = `Analyze this open trade for an exit suggestion:

Current Trade State:
- Direction: ${direction}
- Pair: ${signal.pair}
- Entry Price: ${entry}
- Stop Loss: ${sl}
- Take Profit: ${tp}
- Planned R: ${signal.planned_rr}
- Current R: ${current_r.toFixed(4)}
- Session: ${signal.session}
- Market Regime: ${signal.market_regime ?? 'unknown'}

Historical Pattern Stats (from similar closed trades of the same strategy/session):
- Typical Peak R (Average Max Favorable R): ${avg_max_favorable_r.toFixed(2)}
- 75th Percentile of Max Favorable R (Conservative Target): ${percentile_75_r.toFixed(2)}
- Typical Reversal Zones: ${typical_reversal_zones.join(', ') || 'None recorded'}
- Early Exit Accuracy at current R (+/- 0.5R): ${(early_exit_accuracy_at_current_r * 100).toFixed(0)}%

Based on this data, what exit strategy do you recommend for the current R level?`;

    try {
      const rawResponse = await this.aiService.generateExitSuggestion(systemPrompt, userPrompt);
      const stripped = rawResponse
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```\s*$/, '')
        .trim();
      
      const parsed: ExitSuggestion = JSON.parse(stripped);

      // Cache suggestion in Redis: TTL 15 minutes (900 seconds)
      if (this.redis) {
        await this.redis.setex(`exit_suggest:${signalId}`, 900, JSON.stringify(parsed));
      }

      return parsed;
    } catch (err) {
      logger.error({ err, signalId }, 'Failed to generate AI exit suggestion, falling back to historical stats');
      
      // Fallback if AI call fails
      const suggestion: ExitSuggestion = {
        current_r,
        tp_r: parseFloat(signal.planned_rr),
        suggestion_type: current_r >= percentile_75_r ? 'exit_now' : 'hold_to_tp',
        suggested_exit_r: percentile_75_r > 0 ? percentile_75_r : null,
        confidence: 50,
        reasoning: `AI suggestion failed to generate. Typical peak R is ${avg_max_favorable_r.toFixed(2)}, 75th percentile is ${percentile_75_r.toFixed(2)}.`,
        historical_basis: `Based on ${strategySessionTrades.length} strategy session closed trades. Reversal zones: ${typical_reversal_zones.join(', ') || 'none'}.`,
        risk_if_hold: `Historical stats suggest typical reversal occurs around ${avg_max_favorable_r.toFixed(2)}R.`,
      };

      if (this.redis) {
        await this.redis.setex(`exit_suggest:${signalId}`, 900, JSON.stringify(suggestion));
      }
      return suggestion;
    }
  }

  private calculatePercentile(values: number[], percentile: number): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const pos = (sorted.length - 1) * percentile;
    const base = Math.floor(pos);
    const rest = pos - base;
    if (sorted[base + 1] !== undefined) {
      return sorted[base]! + rest * (sorted[base + 1]! - sorted[base]!);
    }
    return sorted[base]!;
  }
}
