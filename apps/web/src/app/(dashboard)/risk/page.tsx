'use client';

import type { AuditKind, RiskBook, RiskLimits, RiskOverview } from '@quant-os/shared-types';
import { AlertTriangle, CheckCircle2, Loader2, Octagon, Send, ShieldCheck } from 'lucide-react';
import dynamic from 'next/dynamic';
import React, { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { riskApi, useAudit, useRisk, useRiskAction } from '@/hooks/use-risk';
import { useRole } from '@/hooks/use-role';
import { cn } from '@/lib/utils';

const EquityCharts = dynamic(() => import('@/components/risk/EquityCharts'), { ssr: false });

const MAIN = 'bg-accent-blue font-semibold text-bg-base hover:bg-accent-blue/90';
const PLAIN = 'border border-border-default bg-bg-elevated text-text-primary hover:bg-border-default';

const money = (n: number, sign = false) =>
  `${n < 0 ? '−' : sign && n > 0 ? '+' : ''}$${Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const price = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 6 });
const when = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;
const tone = (n: number) => (n > 0 ? 'text-accent-green' : n < 0 ? 'text-accent-orange' : 'text-text-primary');

function Panel({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border-default bg-bg-surface p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-text-primary">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** How much of a limit is used. */
function Usage({ label, value, limit, text }: { label: string; value: number; limit: number; text: string }) {
  const used = Math.min(Math.max(value / limit, 0), 1);
  const state = used >= 1 ? 'Limit reached' : used >= 0.7 ? 'Close to the limit' : null;
  return (
    <div>
      <div className="mb-1.5 flex justify-between gap-2 text-xs">
        <span className="text-text-secondary">{label}</span>
        <span className="tabular-nums text-text-primary">{text}</span>
      </div>
      <div className="h-1.5 rounded-full bg-bg-elevated">
        <div
          className={cn('h-full rounded-full', used >= 1 ? 'bg-accent-orange' : used >= 0.7 ? 'bg-accent-yellow' : 'bg-accent-blue')}
          style={{ width: `${used * 100}%` }}
        />
      </div>
      {state && (
        <p className="mt-1 flex items-center gap-1 text-[11px] text-text-primary">
          <AlertTriangle className="h-3 w-3" /> {state}
        </p>
      )}
    </div>
  );
}

/** Asks for a reason, and for a typed word when trading would start again. */
function ReasonDialog({ title, text, word, button, onClose, onSubmit, pending }: {
  title: string; text: string; word?: string; button: string; pending: boolean;
  onClose: () => void; onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="border-border-default bg-bg-surface text-text-primary sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="text-text-secondary">{text}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(reason.trim());
          }}
        >
          <label className="block text-xs text-text-secondary">
            Reason
            <Input autoFocus className="mt-1" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </label>
          {word && (
            <label className="block text-xs text-text-secondary">
              Type {word} to confirm
              <Input className="mt-1" value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
            </label>
          )}
          <Button type="submit" className={MAIN} disabled={pending || reason.trim().length < 3 || (!!word && typed !== word)}>
            {button}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const FIELDS: Array<{ key: Exclude<keyof RiskLimits, 'news_blackout'>; label: string; unit: string; help: string }> = [
  { key: 'capital', label: 'Capital', unit: '$', help: 'Position sizes and profit are worked out from this' },
  { key: 'risk_per_trade_pct', label: 'Risk per trade', unit: '%', help: 'Lost when the stop is hit' },
  { key: 'max_daily_loss_pct', label: 'Daily loss', unit: '%', help: 'No new trades until 00:00 UTC' },
  { key: 'max_weekly_loss_pct', label: 'Weekly loss', unit: '%', help: 'Turns the kill switch on' },
  { key: 'max_drawdown_pct', label: 'Drawdown', unit: '%', help: 'Turns the kill switch on' },
  { key: 'max_open_positions', label: 'Open trades', unit: '', help: 'At the same time' },
  { key: 'max_same_direction', label: 'Same direction', unit: '', help: 'Coins move together, so longs add up' },
  { key: 'max_exposure', label: 'Total position size', unit: 'x', help: 'Multiple of the capital' },
  { key: 'max_losses_in_row', label: 'Losses in a row', unit: '', help: 'Pauses the strategy' },
  { key: 'max_price_age_seconds', label: 'Price delay', unit: 's', help: 'Older prices block new trades' },
  { key: 'max_entry_drift_r', label: 'Price moved from entry', unit: 'R', help: 'Fraction of the stop distance' },
  { key: 'max_spread_pct', label: 'Spread', unit: '%', help: 'Checked where the order book is recorded' },
];

function LimitsForm({ limits, canEdit }: { limits: RiskLimits; canEdit: boolean }) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [news, setNews] = useState<boolean | null>(null);
  const save = useRiskAction(riskApi.setLimits, 'Limits saved');
  const changed = Object.keys(draft).length > 0 || news !== null;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const next = { ...limits, news_blackout: news ?? limits.news_blackout };
        for (const [key, value] of Object.entries(draft)) Object.assign(next, { [key]: Number(value) });
        save.mutate(next, {
          onSuccess: () => {
            setDraft({});
            setNews(null);
          },
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FIELDS.map((f) => (
          <label key={f.key} className="block text-xs text-text-secondary">
            {f.label}{f.unit && ` (${f.unit})`}
            <Input
              type="number" step="any" min="0" required disabled={!canEdit} className="mt-1 tabular-nums"
              value={draft[f.key] ?? String(limits[f.key])}
              onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
            />
            <span className="mt-1 block text-[11px]">{f.help}</span>
          </label>
        ))}
      </div>
      <label className="mt-4 flex items-center gap-2 text-xs text-text-primary">
        <input
          type="checkbox" disabled={!canEdit} checked={news ?? limits.news_blackout}
          onChange={(e) => setNews(e.target.checked)}
        />
        No new trades around high-impact news
      </label>
      {canEdit && <Button type="submit" className={cn('mt-4', MAIN)} disabled={!changed || save.isPending}>Save limits</Button>}
    </form>
  );
}

function Telegram({ state }: { state: RiskOverview['telegram'] }) {
  const [url, setUrl] = useState<string | null>(null);
  const link = useRiskAction<void, { url: string }>(riskApi.telegramLink);
  const confirm = useRiskAction<void, { chat_name: string }>(riskApi.telegramConfirm, 'Telegram alerts are on');
  const test = useRiskAction<void>(riskApi.telegramTest, 'Test message sent');
  const off = useRiskAction<void>(riskApi.telegramOff, 'Telegram alerts are off');

  if (!state.configured) {
    return (
      <p className="text-sm text-text-secondary">
        Not set up. Create a bot with @BotFather in Telegram and put its token in the server&apos;s <code>.env</code> as{' '}
        <code>TELEGRAM_BOT_TOKEN</code>, then restart the API and the engine.
      </p>
    );
  }
  if (state.linked) {
    return (
      <div className="flex flex-wrap items-center gap-3 text-sm text-text-primary">
        <span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-accent-green" /> Alerts go to {state.chat_name}</span>
        <Button size="sm" className={PLAIN} disabled={test.isPending} onClick={() => test.mutate()}>Send a test</Button>
        <Button size="sm" className={PLAIN} disabled={off.isPending} onClick={() => off.mutate()}>Turn off</Button>
      </div>
    );
  }
  return (
    <div className="space-y-3 text-sm text-text-secondary">
      {url ? (
        <>
          <p>1. Open the bot and press Start. 2. Come back and finish. The link works for 10 minutes.</p>
          <div className="flex flex-wrap gap-3">
            <Button asChild size="sm" className={PLAIN}><a href={url} target="_blank" rel="noreferrer">Open the bot</a></Button>
            <Button size="sm" className={MAIN} disabled={confirm.isPending} onClick={() => confirm.mutate(undefined, { onSuccess: () => setUrl(null) })}>
              I pressed Start
            </Button>
          </div>
        </>
      ) : (
        <Button size="sm" className={MAIN} disabled={link.isPending} onClick={() => link.mutate(undefined, { onSuccess: (r) => setUrl(r.url) })}>
          <Send /> Connect Telegram
        </Button>
      )}
    </div>
  );
}

const KINDS: Array<{ key: AuditKind | 'all'; label: string }> = [
  { key: 'all', label: 'Everything' },
  { key: 'signal', label: 'Signals' },
  { key: 'decision', label: 'Blocked trades' },
  { key: 'setting', label: 'Settings' },
  { key: 'kill_switch', label: 'Kill switch' },
  { key: 'strategy', label: 'Strategies' },
  { key: 'alert', label: 'Alerts' },
];

function AuditLog() {
  const [kind, setKind] = useState<AuditKind | 'all'>('all');
  const { data, error } = useAudit(kind, true);
  return (
    <Panel
      title="Audit log"
      action={
        <select
          aria-label="Show" value={kind} onChange={(e) => setKind(e.target.value as AuditKind | 'all')}
          className="rounded-md border border-border-default bg-bg-elevated px-2 py-1 text-xs text-text-primary"
        >
          {KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
        </select>
      }
    >
      {error && <p className="text-sm text-accent-orange">{error.message}</p>}
      {data?.length === 0 && <p className="text-sm text-text-secondary">Nothing recorded yet.</p>}
      <ul className="max-h-96 divide-y divide-border-default/50 overflow-y-auto">
        {data?.map((e) => (
          <li key={e.id} className="py-2 text-xs">
            <p className="break-words text-text-primary">{e.message}</p>
            <p className="mt-0.5 text-text-secondary">{when(e.at)} · {e.actor}</p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export default function RiskPage() {
  const [book, setBook] = useState<RiskBook>('paper');
  const [dialog, setDialog] = useState<'halt' | 'resume' | { id: string; name: string; paused: boolean } | null>(null);
  const { isAdmin, isEditor } = useRole();
  const { data, error } = useRisk(book);
  const close = { onSuccess: () => setDialog(null) };
  const halt = useRiskAction(riskApi.halt, 'Kill switch is on');
  const resume = useRiskAction(riskApi.resume, 'Trading may resume');
  const pause = useRiskAction(riskApi.pause);

  if (!data) {
    return error
      ? <p className="text-sm text-accent-orange">Could not load the risk data: {error.message}</p>
      : <Loader2 className="h-5 w-5 animate-spin text-accent-blue" aria-label="Loading" />;
  }
  const { limits } = data;
  const dayOver = -data.daily_pct >= limits.max_daily_loss_pct;
  const blocked = data.halt.halted || dayOver;
  const sameWay = Math.max(...(['long', 'short'] as const).map((d) => data.positions.filter((p) => p.direction === d).length));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight text-text-primary">
          <ShieldCheck className="h-6 w-6 text-accent-blue" /> Risk
        </h1>
        <div className="flex rounded-md border border-border-default p-0.5" role="group" aria-label="Account">
          {(['paper', 'live'] as const).map((b) => (
            <button
              key={b} type="button" aria-pressed={book === b} onClick={() => setBook(b)}
              className={cn('rounded px-3 py-1.5 text-xs font-medium', book === b ? 'bg-bg-elevated text-text-primary' : 'text-text-secondary')}
            >
              {b === 'paper' ? 'Paper trades' : 'Live signals'}
            </button>
          ))}
        </div>
      </div>

      <section className={cn('flex flex-wrap items-center justify-between gap-4 rounded-xl border p-5',
        blocked ? 'border-accent-orange bg-accent-orange/10' : 'border-border-default bg-bg-surface')}>
        <div>
          <p className="flex items-center gap-2 font-semibold text-text-primary">
            {blocked ? <Octagon className="h-5 w-5 text-accent-orange" /> : <CheckCircle2 className="h-5 w-5 text-accent-green" />}
            {data.halt.halted
              ? 'Kill switch is on: no new trades'
              : dayOver
                ? `Daily loss limit reached: no new ${book === 'paper' ? 'paper trades' : 'live signals'} until 00:00 UTC`
                : 'New trades are allowed'}
          </p>
          <p className="mt-1 text-sm text-text-secondary">
            {data.halt.halted
              ? `${data.halt.reason} · ${data.halt.by}, ${data.halt.at ? when(data.halt.at) : ''}`
              : 'The kill switch stops all new trades, paper and live. Open paper trades keep their stop and target.'}
          </p>
        </div>
        {data.halt.halted
          ? isAdmin && <Button className={PLAIN} onClick={() => setDialog('resume')}>Resume trading</Button>
          : isEditor && (
            <Button className="bg-accent-orange text-bg-base hover:bg-accent-orange/90" onClick={() => setDialog('halt')}>
              <Octagon /> Stop all new trades
            </Button>
          )}
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        <Panel title="Limits in use">
          <div className="space-y-4">
            <Usage label="Loss today" value={-data.daily_pct} limit={limits.max_daily_loss_pct}
              text={`${Math.max(0, -data.daily_pct).toFixed(1)}% of ${limits.max_daily_loss_pct}%`} />
            <Usage label="Loss this week" value={-data.weekly_pct} limit={limits.max_weekly_loss_pct}
              text={`${Math.max(0, -data.weekly_pct).toFixed(1)}% of ${limits.max_weekly_loss_pct}%`} />
            <Usage label="Drawdown" value={data.drawdown_pct} limit={limits.max_drawdown_pct}
              text={`${data.drawdown_pct.toFixed(1)}% of ${limits.max_drawdown_pct}%`} />
            <Usage label="Open trades" value={data.positions.length} limit={limits.max_open_positions}
              text={`${data.positions.length} of ${limits.max_open_positions}`} />
            <Usage label="In the same direction" value={sameWay} limit={limits.max_same_direction}
              text={`${sameWay} of ${limits.max_same_direction}`} />
            <Usage label="Total position size" value={data.exposure} limit={limits.max_exposure}
              text={`${data.exposure.toFixed(2)}x of ${limits.max_exposure}x`} />
          </div>
        </Panel>
        <div className="xl:col-span-2">
          <Panel title="Profit and loss">
            <dl className="mb-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
              {([
                ['Equity', money(data.equity), ''],
                ['Closed trades', money(data.realised_pnl, true), tone(data.realised_pnl)],
                ['Open trades', money(data.open_pnl, true), tone(data.open_pnl)],
                ['Number closed', String(data.closed_trades), ''],
              ] as const).map(([label, value, cls]) => (
                <div key={label}>
                  <dt className="text-xs text-text-secondary">{label}</dt>
                  <dd className={cn('mt-1 text-lg font-semibold tabular-nums text-text-primary', cls)}>{value}</dd>
                </div>
              ))}
            </dl>
            {data.curve.length > 0
              ? <EquityCharts curve={data.curve} />
              : <p className="text-sm text-text-secondary">The equity curve starts with the first closed trade.</p>}
          </Panel>
        </div>
      </div>

      <Panel title="Open positions">
        {data.positions.length === 0 ? (
          <p className="text-sm text-text-secondary">No open trades.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs tabular-nums">
              <thead className="text-text-secondary">
                <tr>{['Pair', 'Strategy', 'Entry', 'Price', 'Stop', 'Target', 'Size', 'Result', 'Opened'].map((h) => (
                  <th key={h} className="pb-2 pr-4 font-medium">{h}</th>
                ))}</tr>
              </thead>
              <tbody className="text-text-primary">
                {data.positions.map((p) => (
                  <tr key={p.signal_id} className="border-t border-border-default/50">
                    <td className="py-2 pr-4 font-medium">{p.pair} {p.direction}</td>
                    <td className="pr-4">{p.strategy_name}</td>
                    <td className="pr-4">{price(p.entry_price)}</td>
                    <td className="pr-4">{p.price === null ? 'no price' : price(p.price)}</td>
                    <td className="pr-4">{price(p.sl_price)}</td>
                    <td className="pr-4">{price(p.tp_price)}</td>
                    <td className="pr-4">{money(p.notional)}</td>
                    <td className={cn('pr-4', tone(p.r ?? 0))}>
                      {p.r === null || p.pnl === null ? '—' : `${p.r >= 0 ? '+' : '−'}${Math.abs(p.r).toFixed(2)}R (${money(p.pnl, true)})`}
                    </td>
                    <td>{when(p.opened_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title="Strategies on paper or live">
        {data.strategies.length === 0 && <p className="text-sm text-text-secondary">No strategy is running.</p>}
        <ul className="divide-y divide-border-default/50">
          {data.strategies.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <div>
                <p className="font-medium text-text-primary">{s.name}</p>
                <p className="mt-0.5 text-xs text-text-secondary">
                  {s.closed_trades === 0
                    ? 'No closed paper trades yet'
                    : `${s.closed_trades} paper trades, ${(s.win_rate * 100).toFixed(0)}% wins (${s.backtest_win_rate > 0 ? `backtest ${(s.backtest_win_rate * 100).toFixed(0)}%` : 'no backtest'}), ${s.net_r >= 0 ? '+' : '−'}${Math.abs(s.net_r).toFixed(1)}R, ${s.losses_in_row} losses in a row`}
                </p>
                {s.drift === 'warning' && (
                  <p className="mt-1 flex items-center gap-1 text-xs text-accent-yellow">
                    <AlertTriangle className="h-3.5 w-3.5" /> Doing clearly worse than its backtest
                  </p>
                )}
                {s.paused && <p className="mt-1 text-xs text-accent-orange">Paused: {s.paused_reason}</p>}
              </div>
              {(s.paused ? isAdmin : isEditor) && (
                <Button size="sm" className={PLAIN} onClick={() => setDialog({ id: s.id, name: s.name, paused: s.paused })}>
                  {s.paused ? 'Resume' : 'Pause'}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="Limits"><LimitsForm limits={limits} canEdit={isAdmin} /></Panel>
      {isAdmin && <Panel title="Telegram alerts"><Telegram state={data.telegram} /></Panel>}
      {isEditor && <AuditLog />}

      {dialog === 'halt' && (
        <ReasonDialog title="Stop all new trades" button="Stop trading" pending={halt.isPending} onClose={() => setDialog(null)}
          text="No strategy can open a trade until an admin resumes trading." onSubmit={(r) => halt.mutate(r, close)} />
      )}
      {dialog === 'resume' && (
        <ReasonDialog title="Resume trading" word="RESUME" button="Resume trading" pending={resume.isPending} onClose={() => setDialog(null)}
          text="The weekly loss and the drawdown are counted from now on. The daily limit stays." onSubmit={(r) => resume.mutate(r, close)} />
      )}
      {dialog !== null && typeof dialog === 'object' && (
        <ReasonDialog
          title={`${dialog.paused ? 'Resume' : 'Pause'} ${dialog.name}`} button={dialog.paused ? 'Resume' : 'Pause'}
          text={dialog.paused ? 'It may open trades again. Its losses in a row start from zero.' : 'It opens no new trades. An open paper trade keeps its stop and target.'}
          pending={pause.isPending} onClose={() => setDialog(null)}
          onSubmit={(reason) => pause.mutate({ id: dialog.id, paused: !dialog.paused, reason }, close)}
        />
      )}
    </div>
  );
}
