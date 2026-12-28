import React from 'react';
import { ShieldCheck, ShieldX } from 'lucide-react';

import { GateChecks } from '@/components/strategy/GateChecks';

import { BacktestReport, PeriodStats } from './backtest.types';
import { MetricCard } from './MetricCard';

const MARKET_LABELS: Record<string, string> = {
  spot: 'Spot',
  futures_taker: 'Futures (taker)',
  futures_maker: 'Futures (maker)',
  cfd: 'Broker CFD',
};

export const pct = (value: number, digits = 1) => `${(value * 100).toFixed(digits)}%`;
const signedR = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(1)}R`;

function PeriodRow({ label, stats }: { label: string; stats: PeriodStats }) {
  return (
    <tr className="border-t border-border-default/40">
      <td className="py-1.5 pr-3 text-text-primary font-medium">{label}</td>
      <td className="py-1.5 pr-3 font-mono text-text-secondary whitespace-nowrap">
        {stats.start} → {stats.end}
      </td>
      <td className="py-1.5 pr-3 font-mono text-right">{stats.trades}</td>
      <td className="py-1.5 pr-3 font-mono text-right">{pct(stats.win_rate, 0)}</td>
      <td className="py-1.5 pr-3 font-mono text-right">{stats.profit_factor.toFixed(2)}</td>
      <td
        className={`py-1.5 font-mono font-bold text-right ${
          stats.net_r > 0 ? 'text-accent-green' : 'text-accent-orange'
        }`}
      >
        {signedR(stats.net_r)}
      </td>
    </tr>
  );
}

/** Verdict of the promotion gate, what trading cost, and how stable the result is. */
export function RobustnessPanel({ report }: { report: BacktestReport }) {
  const { verdict, robustness, costs } = report;
  const passed = verdict.passed && report.official;
  const failed = verdict.checks.filter((c) => !c.passed).length;

  return (
    <div className="space-y-3">
      <div className="p-5 rounded-xl border border-border-default bg-bg-surface space-y-4">
        <div className="flex items-center gap-2 flex-wrap">
          {passed ? (
            <ShieldCheck className="w-5 h-5 text-accent-green" />
          ) : (
            <ShieldX className="w-5 h-5 text-accent-orange" />
          )}
          <h3 className="text-sm font-bold text-text-primary">
            {passed
              ? 'Backtest passed: this pair is ready for paper trading'
              : failed > 0
              ? `Backtest not passed: ${failed} of ${verdict.checks.length} checks failed`
              : 'All checks met, but this run does not count for promotion'}
          </h3>
        </div>
        {!report.official && (
          <p className="text-xs text-text-secondary">
            This is a comparison run with costs other than the strategy&apos;s own, so it does not count for
            promotion.
          </p>
        )}
        <GateChecks checks={verdict.checks} />
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <MetricCard
          label="Before Costs"
          value={signedR(report.gross_pnl_r)}
          sublabel={MARKET_LABELS[costs.market] ?? costs.market}
          tone="neutral"
        />
        <MetricCard
          label="Costs"
          value={`-${report.total_cost_r.toFixed(1)}R`}
          sublabel={`Fee ${pct(costs.entry_fee_pct, 3)} · slippage ${pct(costs.exit_slippage_pct, 3)}${
            costs.funding_pct_8h > 0 ? ` · funding ${pct(costs.funding_pct_8h, 3)}/8h` : ''
          }`}
          tone="bad"
        />
        <MetricCard
          label="After Costs"
          value={signedR(report.total_pnl_r)}
          sublabel="All figures on this page"
          tone={report.total_pnl_r > 0 ? 'good' : 'bad'}
        />
        <MetricCard
          label="Monte Carlo Drawdown"
          value={pct(robustness.monte_carlo.p95_drawdown)}
          sublabel={`95% of ${robustness.monte_carlo.runs} random redraws stay below this · ${pct(
            robustness.monte_carlo.loss_probability
          )} end in a loss`}
          tone="warning"
        />
      </div>

      <div className="p-5 rounded-xl border border-border-default bg-bg-surface overflow-x-auto">
        <h3 className="text-sm font-bold text-text-primary">Stability over time</h3>
        <p className="text-xs text-text-secondary mt-1 mb-3">
          Out-of-sample is the last 30% of the period. Rules stay fixed in every window; nothing is re-fitted.
        </p>
        <table className="w-full text-xs text-text-primary">
          <thead>
            <tr className="text-[10px] uppercase text-text-secondary text-left">
              <th className="pb-1.5 pr-3 font-bold">Part</th>
              <th className="pb-1.5 pr-3 font-bold">Period</th>
              <th className="pb-1.5 pr-3 font-bold text-right">Trades</th>
              <th className="pb-1.5 pr-3 font-bold text-right">Win rate</th>
              <th className="pb-1.5 pr-3 font-bold text-right">Profit factor</th>
              <th className="pb-1.5 font-bold text-right">Result</th>
            </tr>
          </thead>
          <tbody>
            <PeriodRow label="In-sample" stats={robustness.in_sample} />
            <PeriodRow label="Out-of-sample" stats={robustness.out_of_sample} />
            {robustness.walk_forward.map((w, i) => (
              <PeriodRow key={w.start} label={`Window ${i + 1}`} stats={w} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
