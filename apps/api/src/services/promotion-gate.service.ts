import { createHash } from 'crypto';

import { BacktestGatePair, GateCheck, StrategyGate, StrategyStatus } from '@quant-os/shared-types';
import { PROMOTION_GATES } from '@quant-os/shared-utils';
import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

import { db } from '../db/client';
import { backtestRuns, signals, strategies } from '../db/schema';
import { AppError, ErrorCode } from '../utils/typed-errors';

type StrategyRow = typeof strategies.$inferSelect;

/** Raise when the engine's rules or limits change enough that old verdicts must not count. */
const GATE_VERSION = 1;

export const MIN_PAPER_DAYS = 30;
export const MIN_PAPER_TRADES = 20;
export const MAX_WIN_RATE_DEVIATION = 0.15;

const DAY_MS = 86_400_000;

/**
 * Fingerprint of everything a backtest verdict depends on. Change a rule, the
 * expiry or a limit, and earlier runs no longer count.
 */
export function settingsHash(s: StrategyRow): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        GATE_VERSION,
        s.rules_json,
        Number(s.min_rr_to_generate),
        s.signal_expiry_minutes,
        Number(s.min_winrate),
        Number(s.min_profit_factor),
        Number(s.max_drawdown),
      ])
    )
    .digest('hex');
}

const percent = (x: number): string => `${(x * 100).toFixed(1)}%`;

export class PromotionGateService {
  constructor(private readonly dbClient: typeof db) {}

  async evaluate(strategyId: string): Promise<StrategyGate> {
    const [strategy] = await this.dbClient
      .select()
      .from(strategies)
      .where(and(eq(strategies.id, strategyId), isNull(strategies.deleted_at)));
    if (!strategy) throw AppError.notFound('Strategy', strategyId);
    return this.evaluateRow(strategy);
  }

  /** Throws, naming what is missing, unless the strategy has earned `next`. */
  async assertAllowed(strategy: StrategyRow, next: StrategyStatus): Promise<void> {
    const needed = PROMOTION_GATES[next];
    if (!needed) return;

    const gate = await this.evaluateRow(strategy);
    const missing: string[] = [];
    if (needed.includes('backtest')) {
      if (gate.backtest.pairs.length === 0) missing.push('the strategy has no pairs');
      for (const p of gate.backtest.pairs.filter((x) => !x.passed)) {
        missing.push(
          p.run_id
            ? `${p.pair} backtest failed (${describe(p.checks)})`
            : `${p.pair} has no backtest with the current settings`
        );
      }
    }
    if (needed.includes('paper') && !gate.paper.passed) {
      missing.push(`paper trading (${describe(gate.paper.checks)})`);
    }
    if (missing.length > 0) {
      throw new AppError(
        ErrorCode.PROMOTION_BLOCKED,
        `Not ready for ${next}: ${missing.join('; ')}`,
        409,
        { missing }
      );
    }
  }

  private async evaluateRow(strategy: StrategyRow): Promise<StrategyGate> {
    // The newest run per pair decides, so a failed re-test is not hidden by an older pass.
    const runs = await this.dbClient
      .selectDistinctOn([backtestRuns.pair], {
        id: backtestRuns.id,
        pair: backtestRuns.pair,
        passed: backtestRuns.passed,
        total_trades: backtestRuns.total_trades,
        win_rate: backtestRuns.win_rate,
        report: backtestRuns.report,
        created_at: backtestRuns.created_at,
      })
      .from(backtestRuns)
      .where(
        and(
          eq(backtestRuns.strategy_id, strategy.id),
          eq(backtestRuns.settings_hash, settingsHash(strategy)),
          eq(backtestRuns.official, true)
        )
      )
      .orderBy(backtestRuns.pair, desc(backtestRuns.created_at));
    const byPair = new Map(runs.map((r) => [r.pair, r]));

    const pairs: BacktestGatePair[] = strategy.supported_pairs.map((pair) => {
      const run = byPair.get(pair);
      const verdict = (run?.report as { verdict?: { checks?: GateCheck[] } } | undefined)?.verdict;
      return {
        pair,
        run_id: run?.id ?? null,
        tested_at: run?.created_at.toISOString() ?? null,
        passed: run?.passed ?? false,
        checks: verdict?.checks ?? [],
      };
    });

    const tested = strategy.supported_pairs.flatMap((p) => byPair.get(p) ?? []);
    const testedTrades = tested.reduce((n, r) => n + r.total_trades, 0);
    const backtestWinRate =
      testedTrades > 0
        ? tested.reduce((n, r) => n + Number(r.win_rate) * r.total_trades, 0) / testedTrades
        : 0;

    return {
      backtest: { passed: pairs.length > 0 && pairs.every((p) => p.passed), pairs },
      paper: await this.evaluatePaper(strategy.id, backtestWinRate, testedTrades > 0),
    };
  }

  private async evaluatePaper(
    strategyId: string,
    backtestWinRate: number,
    hasBacktest: boolean
  ): Promise<StrategyGate['paper']> {
    const closed = await this.dbClient
      .select({ r: signals.actual_rr, triggered_at: signals.triggered_at })
      .from(signals)
      .where(
        and(
          eq(signals.strategy_id, strategyId),
          eq(signals.type, 'paper'),
          inArray(signals.outcome, ['win', 'loss', 'breakeven']),
          isNotNull(signals.actual_rr)
        )
      )
      .orderBy(asc(signals.triggered_at));

    const results = closed.map((s) => Number(s.r));
    const won = results.filter((r) => r > 0).reduce((a, b) => a + b, 0);
    const lost = -results.filter((r) => r < 0).reduce((a, b) => a + b, 0);
    const netR = won - lost;
    const winRate = results.length > 0 ? results.filter((r) => r > 0).length / results.length : 0;
    const deviation = Math.abs(winRate - backtestWinRate);
    const first = closed[0]?.triggered_at;
    const days = first ? Math.floor((Date.now() - first.getTime()) / DAY_MS) : 0;

    const checks: GateCheck[] = [
      {
        key: 'days',
        label: 'Days since the first paper trade',
        passed: days >= MIN_PAPER_DAYS,
        value: String(days),
        limit: `at least ${MIN_PAPER_DAYS}`,
      },
      {
        key: 'trades',
        label: 'Closed paper trades',
        passed: results.length >= MIN_PAPER_TRADES,
        value: String(results.length),
        limit: `at least ${MIN_PAPER_TRADES}`,
      },
      {
        key: 'net_r',
        label: 'Paper result after costs',
        passed: netR > 0,
        value: `${netR.toFixed(2)}R`,
        limit: 'above 0R',
      },
      {
        key: 'deviation',
        label: 'Win rate difference from backtest',
        passed: hasBacktest && results.length > 0 && deviation <= MAX_WIN_RATE_DEVIATION,
        value: hasBacktest && results.length > 0 ? percent(deviation) : 'not known yet',
        limit: `at most ${percent(MAX_WIN_RATE_DEVIATION)}`,
      },
    ];

    return {
      passed: checks.every((c) => c.passed),
      checks,
      closed_trades: results.length,
      win_rate: winRate,
      profit_factor: lost > 0 ? won / lost : 0,
      net_r: netR,
      backtest_win_rate: backtestWinRate,
    };
  }
}

function describe(checks: GateCheck[]): string {
  return checks
    .filter((c) => !c.passed)
    .map((c) => `${c.label.toLowerCase()} ${c.value}, needs ${c.limit}`)
    .join('; ');
}
