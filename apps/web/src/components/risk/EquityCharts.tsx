'use client';

import type { EquityPoint } from '@quant-os/shared-types';
import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

const GRID = '#30363D';
const INK = '#8B949E';
const BLUE = '#58A6FF';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
const money = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
const percent = (n: number) => `${n.toFixed(1)}%`;

function Tip({ active, payload }: { active?: boolean; payload?: ReadonlyArray<{ payload: EquityPoint }> }) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <div className="rounded-md border border-border-default bg-bg-elevated px-3 py-2 text-xs text-text-primary">
      <p className="text-text-secondary">{new Date(p.at).toISOString().slice(0, 16).replace('T', ' ')} UTC</p>
      <p>Equity {money(p.equity)}</p>
      <p>Drawdown {percent(p.drawdown_pct)}</p>
    </div>
  );
}

const axis = { stroke: GRID, tick: { fill: INK, fontSize: 11 }, tickLine: false };
const margin = { top: 8, right: 8, left: 0, bottom: 0 };

/** Equity and the fall from its peak, one above the other on the same times. */
export default function EquityCharts({ curve, caption = 'Equity after each closed trade' }: { curve: EquityPoint[]; caption?: string }) {
  return (
    <div className="space-y-5">
      <figure>
        <figcaption className="text-xs font-medium text-text-secondary mb-2">{caption}</figcaption>
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={curve} margin={margin} syncId="risk">
            <CartesianGrid stroke={GRID} strokeOpacity={0.5} vertical={false} />
            <XAxis dataKey="at" tickFormatter={day} minTickGap={48} {...axis} />
            <YAxis tickFormatter={money} domain={['auto', 'auto']} width={64} {...axis} />
            <Tooltip content={<Tip />} cursor={{ stroke: INK }} />
            <Line dataKey="equity" stroke={BLUE} strokeWidth={2} dot={curve.length < 3} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </figure>
      <figure>
        <figcaption className="text-xs font-medium text-text-secondary mb-2">Drawdown from the highest equity</figcaption>
        <ResponsiveContainer width="100%" height={130}>
          <AreaChart data={curve} margin={margin} syncId="risk">
            <CartesianGrid stroke={GRID} strokeOpacity={0.5} vertical={false} />
            <XAxis dataKey="at" tickFormatter={day} minTickGap={48} {...axis} />
            <YAxis reversed tickFormatter={percent} domain={[0, 'auto']} width={64} {...axis} />
            <Tooltip content={<Tip />} cursor={{ stroke: INK }} />
            <Area dataKey="drawdown_pct" stroke={BLUE} strokeWidth={2} fill={BLUE} fillOpacity={0.15} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </figure>
      <details className="text-xs">
        <summary className="cursor-pointer text-text-secondary">Show as a table</summary>
        <table className="mt-2 w-full tabular-nums">
          <thead className="text-left text-text-secondary">
            <tr><th className="py-1 font-medium">Date</th><th className="font-medium">Equity</th><th className="font-medium">Drawdown</th></tr>
          </thead>
          <tbody>
            {[...curve].reverse().slice(0, 100).map((p, i) => (
              <tr key={i} className="border-t border-border-default/50 text-text-primary">
                <td className="py-1">{day(p.at)}</td><td>{money(p.equity)}</td><td>{percent(p.drawdown_pct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
