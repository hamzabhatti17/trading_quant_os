import { useEffect, useRef, useState } from 'react';

import type { CandleData } from '@/components/charts/trading-chart';

/**
 * Live candles for a Binance pair, straight from Binance's public market-data
 * endpoints (no key, no load on our API):
 *
 *   tail  — the most recent closed candles, so the chart is complete up to now
 *           even if our database is a few candles behind
 *   live  — the candle that is forming right now, updated about once a second
 *
 * History still comes from our own database (useChartData); the chart page
 * merges the two by candle time, so a candle can never be drawn twice.
 */

export type LiveStatus = 'off' | 'connecting' | 'live' | 'reconnecting';

export interface LiveCandle extends CandleData {
  /** Close time of the forming candle, ms since epoch. */
  closesAt: number;
}

const REST_HOSTS = ['https://api.binance.com', 'https://data-api.binance.vision'];
const WS_HOSTS = ['wss://stream.binance.com:9443', 'wss://data-stream.binance.vision'];
const TAIL_LIMIT = 1000;
const RECONNECT_MS = [1000, 2000, 4000, 8000, 15000];

// open time, o, h, l, c, volume, close time, quote volume, trades, taker buy volume, …
type Kline = [number, string, string, string, string, string, number, string, number, string, ...unknown[]];

const toCandle = (
  openMs: number, o: string, h: string, l: string, c: string, v: string, takerBuy: string
): CandleData => ({
  time: new Date(openMs).toISOString(),
  open: Number(o),
  high: Number(h),
  low: Number(l),
  close: Number(c),
  volume: Number(v),
  delta: 2 * Number(takerBuy) - Number(v),
});

async function fetchTail(symbol: string, timeframe: string, signal: AbortSignal): Promise<Kline[]> {
  let lastError: unknown;
  for (const host of REST_HOSTS) {
    try {
      const res = await fetch(
        `${host}/api/v3/klines?symbol=${symbol}&interval=${timeframe}&limit=${TAIL_LIMIT}`,
        { signal }
      );
      if (!res.ok) throw new Error(`Binance responded ${res.status}`);
      return (await res.json()) as Kline[];
    } catch (err) {
      if (signal.aborted) throw err;
      lastError = err;
    }
  }
  throw lastError;
}

export function useLiveCandles(symbol: string, timeframe: string, enabled: boolean) {
  const [tail, setTail] = useState<CandleData[]>([]);
  const [live, setLive] = useState<LiveCandle | null>(null);
  const [status, setStatus] = useState<LiveStatus>('off');
  // Which symbol/timeframe the current tail + live values belong to.
  const [key, setKey] = useState('');
  const tailRef = useRef<Map<number, CandleData>>(new Map());

  useEffect(() => {
    const myKey = `${symbol}:${timeframe}`;
    tailRef.current = new Map();
    setTail([]);
    setLive(null);
    setKey(myKey);
    if (!enabled) {
      setStatus('off');
      return;
    }

    let closed = false;
    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    const abort = new AbortController();
    setStatus('connecting');

    const publishTail = () => {
      const sorted = [...tailRef.current.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c);
      setTail(sorted);
    };

    // Recent closed candles (also run after every reconnect, to cover the outage).
    const loadTail = async () => {
      try {
        const rows = await fetchTail(symbol, timeframe, abort.signal);
        if (closed) return;
        const now = Date.now();
        for (const r of rows) {
          if (r[6] < now) tailRef.current.set(r[0], toCandle(r[0], r[1], r[2], r[3], r[4], r[5], r[9]));
        }
        publishTail();
      } catch {
        // The stream alone still draws the forming candle.
      }
    };

    const connect = () => {
      if (closed) return;
      const host = WS_HOSTS[attempt % WS_HOSTS.length]!;
      ws = new WebSocket(`${host}/ws/${symbol.toLowerCase()}@kline_${timeframe}`);

      ws.onopen = () => {
        if (closed) return;
        attempt = 0;
        setStatus('live');
        void loadTail();
      };

      ws.onmessage = (event) => {
        if (closed) return;
        try {
          const k = JSON.parse(event.data as string).k;
          if (!k) return;
          const candle = toCandle(k.t, k.o, k.h, k.l, k.c, k.v, k.V);
          if (k.x) {
            // Closed: it joins the history; the next message starts a new candle.
            tailRef.current.set(k.t, candle);
            publishTail();
          }
          setLive({ ...candle, closesAt: k.T + 1 });
        } catch {
          // ignore a malformed frame
        }
      };

      ws.onclose = () => {
        if (closed) return;
        setStatus('reconnecting');
        const delay = RECONNECT_MS[Math.min(attempt, RECONNECT_MS.length - 1)]!;
        attempt += 1;
        timer = setTimeout(connect, delay);
      };
      ws.onerror = () => ws?.close();
    };

    connect();

    return () => {
      closed = true;
      abort.abort();
      if (timer) clearTimeout(timer);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [symbol, timeframe, enabled]);

  // Never hand back values from the previous symbol/timeframe during a switch.
  const current = key === `${symbol}:${timeframe}`;
  return {
    tail: current ? tail : [],
    live: current ? live : null,
    status: enabled ? status : ('off' as LiveStatus),
  };
}
