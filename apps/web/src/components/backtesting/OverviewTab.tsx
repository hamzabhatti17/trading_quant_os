'use client';

import React, { useMemo } from 'react';
import { BacktestReport } from './backtest.types';
import { MetricCard } from './MetricCard';
import { MonthlyHeatmap } from './MonthlyHeatmap';
import { BreakdownTable } from './BreakdownTable';
import { EquityCurveLineChart } from './EquityCurveLineChart';
import { RobustnessPanel } from './RobustnessPanel';
import { formatRR } from '@quant-os/shared-utils';
import { Activity, TrendingUp, Sun } from 'lucide-react';

interface OverviewTabProps {
  report: BacktestReport;
  trades: { exit_time: string | null }[];
}

function formatPct(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) return '—';
  return `${(value * 100).toFixed(decimals)}%`;
}

function formatNumber(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return '—';
  return value.toFixed(decimals);
}

function formatCapital(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return `$${Math.round(value).toLocaleString('en-US')}`;
}

export function OverviewTab({ report, trades }: OverviewTabProps) {
  // Convert equity_curve (list of capital snapshots) into timestamped points.
  // We don't have a per-trade timestamp on the equity curve itself, so we
  // map the equity points to the exit_time of each closed trade (sorted).
  const equityData = useMemo(() => {
    const closedTimes = trades
      .map((t) => (t.exit_time ? new Date(t.exit_time).getTime() / 1000 : null))
      .filter((t): t is number => t !== null)
      .sort((a, b) => a - b);

    if (closedTimes.length === 0 && report.equity_curve.length > 0) {
      // Fallback: distribute evenly across start_date → end_date
      const start = new Date(report.start_date).getTime() / 1000;
      const end = new Date(report.end_date).getTime() / 1000;
      const span = Math.max(1, end - start);
      const step = report.equity_curve.length > 1 ? span / (report.equity_curve.length - 1) : 0;
      return report.equity_curve.map((v, i) => ({
        time: Math.floor(start + i * step),
        value: v,
      }));
    }

    // equity_curve starts with the initial capital, then one point per closed trade
    return report.equity_curve.map((v, i) => ({
      time: Math.floor(closedTimes[i - 1] ?? new Date(report.start_date).getTime() / 1000),
      value: v,
    }));
  }, [trades, report.equity_curve, report.start_date, report.end_date]);

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      <RobustnessPanel report={report} />

      {/* ROW 1 — 6 CORE METRICS */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <MetricCard
          label="Win Rate"
          value={formatPct(report.win_rate)}
          sublabel={`${report.win_count}W / ${report.loss_count}L`}
          tone={report.win_rate >= 0.55 ? 'good' : report.win_rate >= 0.45 ? 'warning' : 'bad'}
        />
        <MetricCard
          label="Profit Factor"
          value={formatNumber(report.profit_factor)}
          sublabel="Gross W / Gross L"
          tone={report.profit_factor >= 1.5 ? 'good' : report.profit_factor >= 1.0 ? 'warning' : 'bad'}
        />
        <MetricCard
          label="Total Trades"
          value={report.total_trades.toString()}
          sublabel={`${report.expired_count} closed at expiry`}
          tone="info"
        />
        <MetricCard
          label="Max Drawdown"
          value={formatPct(report.max_drawdown)}
          sublabel={`${formatNumber(report.max_drawdown_r)}R`}
          tone="bad"
        />
        <MetricCard
          label="Avg Planned RR"
          value={formatRR(report.avg_planned_rr)}
          sublabel={`Capture: ${formatPct(report.r_capture_rate)}`}
          tone="info"
        />
        <MetricCard
          label="R-Capture Rate"
          value={formatPct(report.r_capture_rate)}
          sublabel={`${formatNumber(report.avg_actual_rr)}R actual`}
          tone={report.r_capture_rate >= 0.7 ? 'good' : report.r_capture_rate >= 0.5 ? 'warning' : 'bad'}
        />
      </div>

      {/* ROW 2 — R-FACTOR DEEP DIVE */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <MetricCard
          label="Avg Planned RR"
          value={formatRR(report.avg_planned_rr)}
          sublabel="Target RR"
          tone="info"
        />
        <MetricCard
          label="Avg Actual RR"
          value={`${formatNumber(report.avg_actual_rr)}R`}
          sublabel="Realised"
          tone="neutral"
        />
        <MetricCard
          label="R-Capture %"
          value={formatPct(report.r_capture_rate)}
          sublabel="Actual / Planned"
          tone={report.r_capture_rate >= 0.7 ? 'good' : 'warning'}
        />
        <MetricCard
          label="Missed R / Trade"
          value={`${formatNumber(report.missed_r_per_trade)}R`}
          sublabel="Avg unrealised"
          tone="bad"
        />
        <MetricCard
          label="Max Favorable R"
          value={`${formatNumber(report.avg_max_favorable_r)}R`}
          sublabel="Avg best excursion"
          tone="good"
        />
      </div>

      {/* ROW 3 — BREAKDOWNS */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <BreakdownTable
          title="Session Breakdown"
          icon={<Sun className="w-3.5 h-3.5 text-accent-blue" />}
          data={report.session_stats}
        />
        <BreakdownTable
          title="Market Regime"
          icon={<Activity className="w-3.5 h-3.5 text-accent-blue" />}
          data={report.regime_stats}
        />
        <BreakdownTable
          title="HTF Bias"
          icon={<TrendingUp className="w-3.5 h-3.5 text-accent-blue" />}
          data={report.htf_bias_stats}
        />
      </div>

      {/* ROW 4 — EQUITY CURVE */}
      <EquityCurveLineChart data={equityData} initialCapital={report.initial_capital} />

      {/* ROW 5 — MONTHLY HEATMAP */}
      <MonthlyHeatmap monthlyPnl={report.monthly_pnl} />

      {/* ROW 6 — SECONDARY METRICS */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
        <MetricCard
          label="Final Capital"
          value={formatCapital(report.final_capital)}
          sublabel={`Return: ${formatPct(report.total_pnl_pct)}`}
          tone={report.total_pnl_pct >= 0 ? 'good' : 'bad'}
        />
        <MetricCard
          label="Sharpe"
          value={formatNumber(report.sharpe_ratio)}
          sublabel="Annualised"
          tone="info"
        />
        <MetricCard
          label="Calmar"
          value={formatNumber(report.calmar_ratio)}
          sublabel="Return / |DD|"
          tone="info"
        />
        <MetricCard
          label="Total R"
          value={`${formatNumber(report.total_pnl_r)}R`}
          sublabel="Sum of all R"
          tone={report.total_pnl_r >= 0 ? 'good' : 'bad'}
        />
        <MetricCard
          label="Max Adverse R"
          value={`${formatNumber(report.avg_max_adverse_r)}R`}
          sublabel="Avg worst dip"
          tone="warning"
        />
        <MetricCard
          label="Period"
          value={`${report.start_date} → ${report.end_date}`}
          sublabel={`${report.pair} · ${report.timeframe}`}
          tone="neutral"
        />
      </div>
    </div>
  );
}
