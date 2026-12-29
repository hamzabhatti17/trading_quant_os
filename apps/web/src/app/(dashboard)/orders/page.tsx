'use client';

import type { ExchangeOverview, ExchangeTrade } from '@quant-os/shared-types';
import { AlertTriangle, ArrowLeftRight, CheckCircle2, Loader2, Octagon } from 'lucide-react';
import React, { useState } from 'react';

import { CodeInput, MAIN, money, Panel, PLAIN, price, ReasonDialog, when } from '@/components/risk/parts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { exchangeApi, useExchange, useExchangeAction, useTwoFactor } from '@/hooks/use-exchange';
import { useRole } from '@/hooks/use-role';
import { cn } from '@/lib/utils';

const r = (n: number | null) => (n === null ? '—' : `${n < 0 ? '−' : '+'}${Math.abs(n).toFixed(2)}R`);

function TwoStepLogin() {
  const { data } = useTwoFactor();
  const [secret, setSecret] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const done = { onSuccess: () => { setSecret(null); setCode(''); } };
  const setup = useExchangeAction<void, { secret: string; uri: string }>(exchangeApi.setup2fa);
  const enable = useExchangeAction(exchangeApi.enable2fa, 'Two-step login is on');
  const disable = useExchangeAction(exchangeApi.disable2fa, 'Two-step login is off');

  if (!data) return null;
  if (!data.available) {
    return <p className="text-sm text-text-secondary">Not available until <code>SECRETS_KEY</code> is set on the server.</p>;
  }
  if (data.enabled) {
    return (
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); disable.mutate(code, done); }}>
        <p className="flex items-center gap-2 text-sm text-text-primary">
          <CheckCircle2 className="h-4 w-4 text-accent-green" /> On for your login
        </p>
        <CodeInput value={code} onChange={setCode} />
        <Button type="submit" size="sm" className={PLAIN} disabled={code.length !== 6 || disable.isPending}>Turn off</Button>
      </form>
    );
  }
  if (!secret) {
    return (
      <div className="space-y-3 text-sm text-text-secondary">
        <p>Your login then also needs a code from an authenticator app. Connecting the testnet and turning orders on require it.</p>
        <Button size="sm" className={MAIN} disabled={setup.isPending} onClick={() => setup.mutate(undefined, { onSuccess: setSecret })}>
          Set up
        </Button>
      </div>
    );
  }
  return (
    <form className="space-y-3 text-sm text-text-secondary" onSubmit={(e) => { e.preventDefault(); enable.mutate(code, done); }}>
      <p>
        In your authenticator app choose &quot;enter a setup key&quot; and type this key, or on a phone{' '}
        <a className="text-accent-blue underline" href={secret.uri}>open it in the app</a>. Keep a copy: without it you cannot log in.
      </p>
      <p className="select-all break-all rounded-md bg-bg-elevated p-3 font-mono text-text-primary">
        {secret.secret.match(/.{4}/g)?.join(' ')}
      </p>
      <CodeInput value={code} onChange={setCode} />
      <Button type="submit" size="sm" className={MAIN} disabled={code.length !== 6 || enable.isPending}>Turn on</Button>
    </form>
  );
}

function Connect() {
  const [key, setKey] = useState('');
  const [secret, setSecret] = useState('');
  const [code, setCode] = useState('');
  const connect = useExchangeAction(exchangeApi.connect, 'Binance testnet connected');
  return (
    <form
      className="space-y-3 text-sm text-text-secondary"
      onSubmit={(e) => {
        e.preventDefault();
        connect.mutate({ key: key.trim(), secret: secret.trim(), code });
      }}
    >
      <p>
        Create a key at <a className="text-accent-blue underline" href="https://demo.binance.com" target="_blank" rel="noreferrer">demo.binance.com</a>{' '}
        under API Management. Never enter a key of your real account here. Both parts are stored encrypted and are not shown again.
      </p>
      <label className="block text-xs">API key
        <Input className="mt-1" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />
      </label>
      <label className="block text-xs">API secret
        <Input className="mt-1" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
      </label>
      <CodeInput value={code} onChange={setCode} />
      <Button type="submit" size="sm" className={MAIN} disabled={!key || !secret || code.length !== 6 || connect.isPending}>Connect</Button>
    </form>
  );
}

function Settings({ data }: { data: ExchangeOverview }) {
  const saved = data.strategies.filter((s) => s.selected).map((s) => s.id);
  const [draft, setDraft] = useState<{ enabled: boolean; ids: string[] } | null>(null);
  const [code, setCode] = useState('');
  const save = useExchangeAction(exchangeApi.settings, 'Saved');
  const disconnect = useExchangeAction<void>(exchangeApi.disconnect, 'Disconnected, keys deleted');
  const now = draft ?? { enabled: data.enabled, ids: saved };
  const open = data.trades.some((t) => t.state === 'open' || t.state === 'sent');

  return (
    <form
      className="space-y-4 text-sm text-text-primary"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ enabled: now.enabled, strategy_ids: now.ids, code }, { onSuccess: () => { setDraft(null); setCode(''); } });
      }}
    >
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={now.enabled} onChange={(e) => setDraft({ ...now, enabled: e.target.checked })} />
        Repeat new paper trades on the testnet
      </label>
      <fieldset className="space-y-2">
        <legend className="mb-2 text-xs text-text-secondary">From these strategies</legend>
        {data.strategies.length === 0 && <p className="text-xs text-text-secondary">No crypto strategy is on paper trading.</p>}
        {data.strategies.map((s) => (
          <label key={s.id} className="flex items-center gap-2">
            <input
              type="checkbox" checked={now.ids.includes(s.id)}
              onChange={(e) => setDraft({ ...now, ids: e.target.checked ? [...now.ids, s.id] : now.ids.filter((id) => id !== s.id) })}
            />
            {s.name}
          </label>
        ))}
      </fieldset>
      {draft && now.enabled && <CodeInput value={code} onChange={setCode} />}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" size="sm" className={MAIN} disabled={!draft || (now.enabled && code.length !== 6) || save.isPending}>Save</Button>
        <Button type="button" size="sm" className={PLAIN} disabled={open || disconnect.isPending} onClick={() => disconnect.mutate()}>
          Disconnect and delete keys
        </Button>
      </div>
    </form>
  );
}

const STATE: Record<ExchangeTrade['state'], string> = { sent: 'Sent', open: 'Open', closed: 'Closed', rejected: 'Not opened' };

function Trades({ trades }: { trades: ExchangeTrade[] }) {
  if (trades.length === 0) return <p className="text-sm text-text-secondary">No testnet orders yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[980px] text-left text-xs tabular-nums">
        <thead className="text-text-secondary">
          <tr>{['Sent', 'Trade', 'State', 'Size', 'Entry', 'Slippage', 'Filled in', 'Stop', 'Target', 'Exit', 'Result', 'Paper'].map((h) => (
            <th key={h} className="pb-2 pr-4 font-medium">{h}</th>
          ))}</tr>
        </thead>
        <tbody className="text-text-primary">
          {trades.map((t) => (
            <tr key={t.id} className="border-t border-border-default/50 align-top">
              <td className="py-2 pr-4">{when(t.sent_at)}</td>
              <td className="py-2 pr-4"><p className="font-medium">{t.pair} {t.direction}</p><p className="text-text-secondary">{t.strategy_name}</p></td>
              <td className="max-w-56 py-2 pr-4">
                <p>{STATE[t.state]}</p>
                {t.note && <p className="text-text-secondary">{t.note}</p>}
                {t.state === 'open' && !t.stop_on_exchange && (
                  <p className="flex items-center gap-1 text-accent-orange"><AlertTriangle className="h-3 w-3" /> Stop not confirmed</p>
                )}
              </td>
              <td className="py-2 pr-4">{t.qty ?? '—'}</td>
              <td className="py-2 pr-4">{price(t.entry_price ?? t.planned_entry)}</td>
              <td className="py-2 pr-4">{r(t.slippage_r)}</td>
              <td className="py-2 pr-4">{t.fill_ms === null ? '—' : `${(t.fill_ms / 1000).toFixed(1)} s`}</td>
              <td className="py-2 pr-4">{price(t.sl_price)}</td>
              <td className="py-2 pr-4">{price(t.tp_price)}</td>
              <td className="py-2 pr-4">{t.exit_price === null ? '—' : <>{price(t.exit_price)}<p className="text-text-secondary">{t.exit_reason}</p></>}</td>
              <td className="py-2 pr-4">{t.pnl === null ? '—' : <>{r(t.exchange_r)}<p className="text-text-secondary">{money(t.pnl, true)}</p></>}</td>
              <td className="py-2">{r(t.paper_r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function status(data: ExchangeOverview): { text: string; detail: string; tone: 'good' | 'bad' | 'off' } {
  if (!data.connected) return { text: 'Not connected', detail: 'Connect a Binance testnet account to repeat paper trades there with play money.', tone: 'off' };
  if (data.problem) return { text: 'The testnet cannot be reached', detail: `${data.problem}. Stops already on the exchange keep working.`, tone: 'bad' };
  if (data.frozen_reason) return { text: 'No new orders: something does not match', detail: data.frozen_reason, tone: 'bad' };
  const funds = data.balance === null ? '' : ` · ${money(data.balance)} play money, ${money(data.available ?? 0)} free`;
  const detail = `Key ending ${data.key_hint}${funds}`;
  if (data.enabled && !data.strategies.some((s) => s.selected)) return { text: 'Orders are on, but no strategy is chosen', detail, tone: 'off' };
  return data.enabled ? { text: 'New paper trades are repeated on the testnet', detail, tone: 'good' } : { text: 'Connected, orders are off', detail, tone: 'off' };
}

export default function OrdersPage() {
  const { data, error } = useExchange();
  const { data: twoFactor } = useTwoFactor();
  const { isAdmin, isEditor } = useRole();
  const [dialog, setDialog] = useState<'close' | 'unfreeze' | null>(null);
  const [left, setLeft] = useState<string[] | null>(null);
  const closeAll = useExchangeAction<string, { left: string[] }>(exchangeApi.closeAll);
  const unfreeze = useExchangeAction(exchangeApi.unfreeze, 'New orders are allowed again');

  if (!data) {
    return error
      ? <p className="text-sm text-accent-orange">Could not load the testnet orders: {error.message}</p>
      : <Loader2 className="h-5 w-5 animate-spin text-accent-blue" aria-label="Loading" />;
  }
  const now = status(data);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight text-text-primary">
          <ArrowLeftRight className="h-6 w-6 shrink-0 text-accent-blue" /> Testnet orders
        </h1>
        <p className="mt-1 text-sm text-text-secondary">Binance futures testnet, play money only. Quant OS cannot place real-money orders.</p>
      </div>

      <section className={cn('flex flex-wrap items-center justify-between gap-4 rounded-xl border p-5',
        now.tone === 'bad' ? 'border-accent-orange bg-accent-orange/10' : 'border-border-default bg-bg-surface')}>
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-semibold text-text-primary">
            {now.tone === 'bad' && <AlertTriangle className="h-5 w-5 shrink-0 text-accent-orange" />}
            {now.tone === 'good' && <CheckCircle2 className="h-5 w-5 shrink-0 text-accent-green" />}
            {now.text}
          </p>
          <p className="mt-1 text-sm text-text-secondary">{now.detail}</p>
        </div>
        <div className="flex flex-wrap gap-3">
          {isAdmin && data.frozen_reason && <Button className={PLAIN} onClick={() => setDialog('unfreeze')}>Allow orders again</Button>}
          {isEditor && data.connected && (
            <Button className="bg-accent-orange text-bg-base hover:bg-accent-orange/90" onClick={() => setDialog('close')}>
              <Octagon /> Close everything
            </Button>
          )}
        </div>
      </section>

      {left && (
        <p role="status" className="flex items-start gap-2 text-sm text-text-primary">
          {left.length === 0
            ? <><CheckCircle2 className="h-4 w-4 shrink-0 text-accent-green" /> Every position is closed. The kill switch is on; an admin can resume on the Risk page.</>
            : <><AlertTriangle className="h-4 w-4 shrink-0 text-accent-orange" /> Not everything is closed: {left.join(', ')}. Try again or close it at demo.binance.com.</>}
        </p>
      )}

      <Panel title="Orders"><Trades trades={data.trades} /></Panel>

      <div className="grid gap-6 xl:grid-cols-2">
        {isAdmin && (
          <Panel title={data.connected ? 'What is sent' : 'Connect the testnet'}>
            {data.connected
              ? <Settings data={data} />
              : !data.configured
                ? <p className="text-sm text-text-secondary">Not available until <code>SECRETS_KEY</code> is set on the server.</p>
                : twoFactor?.enabled
                  ? <Connect />
                  : <p className="text-sm text-text-secondary">Turn on two-step login first.</p>}
          </Panel>
        )}
        <Panel title="Two-step login"><TwoStepLogin /></Panel>
      </div>

      {dialog === 'close' && (
        <ReasonDialog
          title="Close everything on the testnet" word="CLOSE" button="Close everything" pending={closeAll.isPending} onClose={() => setDialog(null)}
          text="Turns the kill switch on, closes every position on the testnet account at market and cancels its orders."
          onSubmit={(reason) => closeAll.mutate(reason, { onSuccess: (x) => { setLeft(x.left); setDialog(null); } })}
        />
      )}
      {dialog === 'unfreeze' && (
        <ReasonDialog
          title="Allow testnet orders again" askCode button="Allow orders" pending={unfreeze.isPending} onClose={() => setDialog(null)}
          text="Do this after the account on the exchange matches the list here."
          onSubmit={(reason, code) => unfreeze.mutate({ reason, code }, { onSuccess: () => setDialog(null) })}
        />
      )}
    </div>
  );
}
