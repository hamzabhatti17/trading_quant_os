'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';

import { useOrderBook, type BookLevel, type OrderBookView } from '@/hooks/use-order-book';
import { cn } from '@/lib/utils';

const ROWS = 10;

const decimalsOf = (step: number) => (String(step).split('.')[1] ?? '').length;
const formatPrice = (price: number, decimals: number) =>
  price.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const formatSize = (size: number) =>
  size >= 1000
    ? size.toLocaleString(undefined, { notation: 'compact', maximumFractionDigits: 1 })
    : size.toLocaleString(undefined, { maximumFractionDigits: size >= 10 ? 1 : 3 });

/** The live order book beside the chart: ladder, depth curve and who is trading. */
export function OrderBookPanel({ symbol, onClose }: { symbol: string; onClose: () => void }) {
  const [step, setStep] = useState<number | null>(null);
  useEffect(() => setStep(null), [symbol]);

  const { data, error } = useOrderBook(symbol, step, ROWS);
  const coin = symbol.replace(/USDT$/, '');

  return (
    <aside
      data-testid="order-book"
      aria-label={`${symbol} order book`}
      className="absolute inset-y-0 right-0 z-30 w-72 flex-shrink-0 overflow-y-auto border-l border-border-default bg-bg-surface text-[11px] lg:static"
    >
      <div className="flex h-10 items-center justify-between border-b border-border-default px-3">
        <span className="font-bold text-text-primary">Order Book</span>
        <div className="flex items-center gap-2">
          {data && (
            <select
              aria-label="Price grouping"
              value={data.step}
              onChange={(e) => setStep(Number(e.target.value))}
              className="rounded border border-border-default bg-bg-elevated px-1.5 py-0.5 font-mono text-text-primary"
            >
              {data.steps.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}
          <button onClick={onClose} aria-label="Close order book" className="text-text-secondary hover:text-text-primary">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {!data ? (
        <p className="p-4 text-text-secondary">
          {error?.statusCode === 404
            ? `The order book of ${symbol} is not recorded.`
            : error
              ? 'The order book is loading or not reachable. Trying again…'
              : 'Loading…'}
        </p>
      ) : (
        <div className={cn(error && 'opacity-50')}>
          {error && <p className="px-3 pt-2 font-bold text-accent-yellow">Not updating. These are old values.</p>}
          <Ladder book={data} coin={coin} />
          <div className="border-t border-border-default">
            <Balance
              label={`Bought / sold, last ${data.flow.seconds} seconds`}
              buy={data.flow.buy}
              sell={data.flow.sell}
              coin={coin}
            />
          </div>
          <Walls book={data} coin={coin} />
          <DepthChart book={data} coin={coin} />
        </div>
      )}
    </aside>
  );
}

function Ladder({ book, coin }: { book: OrderBookView; coin: string }) {
  const largest = Math.max(...book.bids.map((l) => l[1]), ...book.asks.map((l) => l[1]), 1e-9);
  const decimals = decimalsOf(book.step);
  const row = ([price, size]: BookLevel, isBid: boolean) => (
    <div key={price} className="relative flex justify-between px-3 py-[3px] font-mono">
      <div
        className={cn('absolute inset-y-0 right-0', isBid ? 'bg-accent-green/15' : 'bg-accent-orange/15')}
        style={{ width: `${(size / largest) * 100}%` }}
      />
      <span className={cn('relative', isBid ? 'text-accent-green' : 'text-accent-orange')}>
        {formatPrice(price, decimals)}
      </span>
      <span className="relative text-text-primary">{formatSize(size)}</span>
    </div>
  );
  return (
    <div className="py-1">
      <div className="flex justify-between px-3 py-1 text-text-secondary">
        <span>Price (USDT)</span>
        <span>Size ({coin})</span>
      </div>
      {[...book.asks].reverse().map((l) => row(l, false))}
      <div className="my-1 flex items-baseline justify-between border-y border-border-default px-3 py-1.5">
        <span className="font-mono text-sm font-bold text-text-primary">
          {book.mid.toLocaleString(undefined, { maximumFractionDigits: 4 })}
        </span>
        <span className="text-text-secondary">
          spread {(book.best_ask - book.best_bid).toLocaleString(undefined, { maximumFractionDigits: 5 })}
        </span>
      </div>
      {book.bids.map((l) => row(l, true))}
    </div>
  );
}

/** Two amounts as one bar: bought or bid on the left, sold or offered on the right. */
function Balance({ label, buy, sell, coin }: { label: string; buy: number; sell: number; coin: string }) {
  const total = buy + sell;
  const share = total > 0 ? (buy / total) * 100 : 50;
  return (
    <div className="px-3 py-2">
      <div className="mb-1 text-text-secondary">{label}</div>
      <div className="flex h-1.5 gap-0.5 overflow-hidden rounded">
        <div className="bg-accent-green" style={{ width: `${share}%` }} />
        <div className="flex-1 bg-accent-orange" />
      </div>
      <div className="mt-1 flex justify-between font-mono">
        <span className="text-accent-green">{formatSize(buy)} {coin}</span>
        <span className="text-accent-orange">{formatSize(sell)} {coin}</span>
      </div>
    </div>
  );
}

function Walls({ book, coin }: { book: OrderBookView; coin: string }) {
  const wall = (price: number | null, size: number | null) =>
    price === null || size === null
      ? 'none'
      : `${price.toLocaleString(undefined, { maximumFractionDigits: 4 })} · ${formatSize(size)} ${coin}`;
  return (
    <dl className="space-y-1 border-t border-border-default px-3 py-2">
      <div className="flex justify-between">
        <dt className="text-text-secondary">Sell wall</dt>
        <dd className="font-mono text-accent-orange">{wall(book.ask_wall_price, book.ask_wall_size)}</dd>
      </div>
      <div className="flex justify-between">
        <dt className="text-text-secondary">Buy wall</dt>
        <dd className="font-mono text-accent-green">{wall(book.bid_wall_price, book.bid_wall_size)}</dd>
      </div>
    </dl>
  );
}

const WIDTH = 264;
const HEIGHT = 90;

/** Cumulative size of the resting orders up to 1 % on each side of the price. */
function DepthChart({ book, coin }: { book: OrderBookView; coin: string }) {
  const { bid_depth_1pct: bidTotal, ask_depth_1pct: askTotal, mid } = book;
  if (bidTotal === null || askTotal === null) return null;
  const top = Math.max(bidTotal, askTotal, 1e-9);
  const x = (price: number) => Math.min(Math.max(((price / mid - 0.99) / 0.02) * WIDTH, 0), WIDTH);
  const y = (size: number) => HEIGHT - (size / top) * (HEIGHT - 4);
  // Each group's total is reached at its far price: draw it as steps.
  const area = (levels: BookLevel[]) => {
    let path = `M ${WIDTH / 2} ${HEIGHT}`;
    for (const [price, total] of levels) path += ` V ${y(total)} H ${x(price)}`;
    return `${path} V ${HEIGHT} Z`;
  };
  return (
    <div className="border-t border-border-default pb-3">
      <Balance label="Waiting orders within 1% of the price" buy={bidTotal} sell={askTotal} coin={coin} />
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="mx-3 block"
        style={{ width: WIDTH }}
        role="img"
        aria-label={`Depth: ${formatSize(bidTotal)} ${coin} bid and ${formatSize(askTotal)} ${coin} offered within 1%`}
      >
        <path d={area(book.depth_bids)} className="fill-accent-green/20 stroke-accent-green" strokeWidth="1" />
        <path d={area(book.depth_asks)} className="fill-accent-orange/20 stroke-accent-orange" strokeWidth="1" />
      </svg>
      <div className="mx-3 mt-1 flex justify-between font-mono text-text-secondary">
        <span>-1%</span>
        <span>price</span>
        <span>+1%</span>
      </div>
    </div>
  );
}
