'use client';

import type { PortfolioCheckState } from '@quant-os/shared-types';
import { AlertTriangle, CheckCircle2, Clock, Loader2, Sigma, XCircle } from 'lucide-react';
import dynamic from 'next/dynamic';
import React from 'react';

import { money, Panel, price, when } from '@/components/risk/parts';
import { usePortfolio } from '@/hooks/use-portfolio';
import { cn } from '@/lib/utils';

const EquityCharts = dynamic(() => import('@/components/risk/EquityCharts'), { ssr: false });

const tone = (n: number) => (n >= 0.005 ? 'text-accent-green' : n <= -0.005 ? 'text-accent-orange' : 'text-text-primary');
const coinName = (symbol: string) => symbol.replace(/USDT$/, '');

const STATES: Record<PortfolioCheckState, { icon: React.ComponentType<{ className?: string }>; color: string; label: string }> = {
  waiting: { icon: Clock, color: 'text-text-secondary', label: 'Too early' },
  ok: { icon: CheckCircle2, color: 'text-accent-green', label: 'OK' },
  failed: { icon: XCircle, color: 'text-accent-orange', label: 'Failed' },
};

function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] text-left text-xs tabular-nums">
        <thead className="text-text-secondary">
          <tr>{head.map((h) => <th key={h} className="pb-2 pr-4 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody className="text-text-primary">{children}</tbody>
      </table>
    </div>
  );
}

export default function QuantPage() {
  const { data, error } = usePortfolio();
  if (!data) {
    return error
      ? <p className="text-sm text-accent-orange">Could not load the portfolio: {error.message}</p>
      : <Loader2 className="h-5 w-5 animate-spin text-accent-blue" aria-label="Loading" />;
  }
  const profit = data.equity - data.capital;
  const waiting = Date.parse(data.next_run_at) <= Date.now();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight text-text-primary">
          <Sigma className="h-6 w-6 text-accent-blue" /> Quant
        </h1>
        <p className="mt-2 max-w-3xl text-sm text-text-secondary">
          Paper trading with {money(data.capital)} of play money: long and short in the 20 most traded coins, chosen by trend
          and funding rate. Positions change once a day after 01:00 UTC. No real orders are sent.
        </p>
      </div>

      {data.halted && (
        <p className="flex items-center gap-2 rounded-xl border border-accent-orange bg-accent-orange/10 p-4 text-sm text-text-primary">
          <AlertTriangle className="h-4 w-4 shrink-0 text-accent-orange" /> The kill switch is on: positions only get smaller.
        </p>
      )}

      <Panel title="Result so far">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4 xl:grid-cols-7">
          {([
            ['Equity', money(data.equity), ''],
            ['Profit', money(profit, true), tone(profit)],
            ['From prices', money(data.price_pnl, true), tone(data.price_pnl)],
            ['From funding', money(data.funding_pnl, true), tone(data.funding_pnl)],
            ['Fees and slippage', money(-data.costs), ''],
            ['Drawdown', `${data.drawdown_pct.toFixed(1)}%`, ''],
            ['Total position size', `${data.exposure.toFixed(2)}x`, ''],
          ] as const).map(([label, value, cls]) => (
            <div key={label}>
              <dt className="text-xs text-text-secondary">{label}</dt>
              <dd className={cn('mt-1 text-lg font-semibold tabular-nums text-text-primary', cls)}>{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-xs text-text-secondary">
          {data.last_run_at ? `Last trades ${when(data.last_run_at)}. ` : ''}
          {waiting ? 'The next trades are due now.' : `Next trades ${when(data.next_run_at)}.`}
          {data.last_run_at && !data.live && ' Current prices are not available, so values are from the last trades.'}
        </p>
      </Panel>

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title={`Does it match the backtest? Day ${Math.min(data.days, data.days_needed)} of ${data.days_needed}`}>
          <ul className="divide-y divide-border-default/50">
            {data.checks.map((c) => {
              const { icon: Icon, color, label } = STATES[c.state];
              return (
                <li key={c.label} className="flex items-start justify-between gap-4 py-2.5 text-sm">
                  <div>
                    <p className="text-text-primary">{c.label}: <span className="tabular-nums">{c.value}</span></p>
                    <p className="mt-0.5 text-xs text-text-secondary">Needs {c.needs}</p>
                  </div>
                  <span className="flex shrink-0 items-center gap-1.5 text-xs text-text-primary">
                    <Icon className={cn('h-4 w-4', color)} /> {label}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-text-secondary">
            A month shows whether the costs and the daily run are right. It is too short to prove the strategy makes money.
          </p>
        </Panel>
        <Panel title="Equity">
          {data.curve.length > 1
            ? <EquityCharts curve={data.curve} caption="Equity after each day" />
            : <p className="text-sm text-text-secondary">The chart starts with the first trades.</p>}
        </Panel>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title={`Positions (${data.positions.length})`}>
          {data.positions.length === 0 ? <p className="text-sm text-text-secondary">No positions yet.</p> : (
            <Table head={['Coin', 'Side', 'Value', 'Price', 'Result']}>
              {data.positions.map((p) => (
                <tr key={p.coin} className="border-t border-border-default/50">
                  <td className="py-2 pr-4 font-medium">{coinName(p.coin)}</td>
                  <td className="pr-4">{p.qty > 0 ? 'Long' : 'Short'}</td>
                  <td className="pr-4">{money(Math.abs(p.notional))}</td>
                  <td className="pr-4">{price(p.price)}</td>
                  <td className={tone(p.pnl)}>{money(p.pnl, true)}</td>
                </tr>
              ))}
            </Table>
          )}
        </Panel>
        <Panel title="Last trades">
          {data.trades.length === 0 ? <p className="text-sm text-text-secondary">No trades on the last day.</p> : (
            <Table head={['Coin', 'Order', 'Value', 'Filled at', 'Cost']}>
              {data.trades.map((t) => (
                <tr key={t.coin} className="border-t border-border-default/50">
                  <td className="py-2 pr-4 font-medium">{coinName(t.coin)}</td>
                  <td className="pr-4">{t.qty > 0 ? 'Buy' : 'Sell'}</td>
                  <td className="pr-4">{money(Math.abs(t.qty) * t.fill)}</td>
                  <td className="pr-4">{price(t.fill)}</td>
                  <td>{money(t.cost)} ({((t.cost / (Math.abs(t.qty) * t.mid)) * 100).toFixed(2)}%)</td>
                </tr>
              ))}
            </Table>
          )}
        </Panel>
      </div>
    </div>
  );
}
