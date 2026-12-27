'use client';

import { useEffect, useState } from 'react';
import { CalendarClock, ExternalLink, Newspaper, ShieldAlert, ShieldCheck } from 'lucide-react';

import { Skeleton } from '@/components/ui/skeleton';
import { useNews, type CalendarEvent, type NewsImpactLevel } from '@/hooks/use-news';
import { cn } from '@/lib/utils';

const PAIRS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'PAXGUSDT', 'XAUUSD', 'EURUSD'];

const LEVEL_STYLE: Record<NewsImpactLevel, { label: string; className: string }> = {
  high: { label: 'High risk', className: 'border-rose-500/40 bg-rose-500/10 text-rose-400' },
  medium: { label: 'Caution', className: 'border-amber-500/40 bg-amber-500/10 text-amber-400' },
  low: { label: 'Low', className: 'border-sky-500/40 bg-sky-500/10 text-sky-400' },
  none: { label: 'Clear', className: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400' },
};

function relativeTime(iso: string, now: number): string {
  const mins = Math.round((Date.parse(iso) - now) / 60_000);
  const a = Math.abs(mins);
  const text = a < 60 ? `${a}m` : a < 1440 ? `${Math.floor(a / 60)}h ${a % 60}m` : `${Math.floor(a / 1440)}d ${Math.floor((a % 1440) / 60)}h`;
  return mins >= 0 ? `in ${text}` : `${text} ago`;
}

function formatUtc(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function ImpactDot({ impact }: { impact: CalendarEvent['impact'] }) {
  return (
    <span
      title={`${impact} impact`}
      className={cn(
        'inline-block h-2 w-2 rounded-full flex-shrink-0',
        impact === 'high' ? 'bg-rose-500' : 'bg-amber-400'
      )}
    />
  );
}

export default function NewsPage() {
  const [pair, setPair] = useState('BTCUSDT');
  const [onlyHigh, setOnlyHigh] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const news = useNews(pair);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const a = news.data?.assessment;
  const level = LEVEL_STYLE[a?.level ?? 'none'];
  const calendar = (news.data?.calendar ?? []).filter((e) => !onlyHigh || e.impact === 'high');

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-text-primary">News</h1>
          <p className="text-xs text-text-secondary">
            Economic calendar (Forex Factory) and crypto headlines. The same check runs on every signal
            and feeds the AI confidence review.
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          {PAIRS.map((p) => (
            <button
              key={p}
              onClick={() => setPair(p)}
              className={cn(
                'px-2.5 py-1 rounded-md text-[11px] font-mono font-bold border transition-colors',
                p === pair
                  ? 'bg-accent-blue text-white border-accent-blue'
                  : 'bg-bg-elevated text-text-secondary border-border-default hover:text-text-primary'
              )}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      {/* Verdict for the selected pair */}
      <div className="rounded-xl border border-border-default bg-bg-surface p-4">
        {news.isLoading ? (
          <Skeleton className="h-12 w-full bg-bg-elevated" />
        ) : news.isError || !a ? (
          <p className="text-sm text-rose-400">News feeds are not reachable right now.</p>
        ) : (
          <div className="flex items-start gap-3">
            {a.safe ? (
              <ShieldCheck className="w-6 h-6 text-emerald-400 flex-shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert className="w-6 h-6 text-rose-400 flex-shrink-0 mt-0.5" />
            )}
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-text-primary">
                  {a.safe ? `Safe to trade ${pair}` : `Not safe to trade ${pair} right now`}
                </span>
                <span className={cn('px-2 py-0.5 rounded border text-[10px] font-bold uppercase tracking-wider', level.className)}>
                  {level.label}
                </span>
              </div>
              <p className="text-xs text-text-secondary">{a.verdict}</p>
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Calendar */}
        <div className="rounded-xl border border-border-default bg-bg-surface overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-border-default">
            <h2 className="flex items-center gap-2 text-sm font-bold text-text-primary">
              <CalendarClock className="w-4 h-4 text-accent-blue" />
              Economic calendar
            </h2>
            <label className="flex items-center gap-1.5 text-[11px] text-text-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={onlyHigh}
                onChange={(e) => setOnlyHigh(e.target.checked)}
                className="h-3.5 w-3.5 rounded"
              />
              High impact only
            </label>
          </div>
          <div className="max-h-[560px] overflow-y-auto">
            {news.isLoading ? (
              <div className="p-4 space-y-2">
                <Skeleton className="h-8 w-full bg-bg-elevated" />
                <Skeleton className="h-8 w-full bg-bg-elevated" />
              </div>
            ) : calendar.length === 0 ? (
              <p className="p-6 text-center text-xs text-text-secondary">
                No more high or medium impact releases this week.
              </p>
            ) : (
              calendar.map((e) => (
                <div
                  key={`${e.time}-${e.currency}-${e.title}`}
                  className="flex items-center gap-3 px-4 py-2.5 border-b border-border-default/50 last:border-b-0 text-xs"
                >
                  <ImpactDot impact={e.impact} />
                  <span className="w-9 font-mono font-bold text-text-primary">{e.currency}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-text-primary">{e.title}</div>
                    <div className="text-[10px] text-text-secondary">
                      {formatUtc(e.time)} UTC
                      {e.forecast && <> · forecast {e.forecast}</>}
                      {e.previous && <> · previous {e.previous}</>}
                    </div>
                  </div>
                  <span className="font-mono text-[11px] text-text-secondary whitespace-nowrap">
                    {relativeTime(e.time, now)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Headlines */}
        <div className="rounded-xl border border-border-default bg-bg-surface overflow-hidden">
          <div className="px-4 py-3 border-b border-border-default">
            <h2 className="flex items-center gap-2 text-sm font-bold text-text-primary">
              <Newspaper className="w-4 h-4 text-accent-blue" />
              Crypto headlines
            </h2>
          </div>
          <div className="max-h-[560px] overflow-y-auto">
            {news.isLoading ? (
              <div className="p-4 space-y-2">
                <Skeleton className="h-8 w-full bg-bg-elevated" />
                <Skeleton className="h-8 w-full bg-bg-elevated" />
              </div>
            ) : (news.data?.headlines ?? []).length === 0 ? (
              <p className="p-6 text-center text-xs text-text-secondary">No headlines available.</p>
            ) : (
              (news.data?.headlines ?? []).map((h) => (
                <a
                  key={h.url}
                  href={h.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-start gap-3 px-4 py-2.5 border-b border-border-default/50 last:border-b-0 text-xs hover:bg-bg-elevated transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-text-primary">{h.title}</div>
                    <div className="text-[10px] text-text-secondary">
                      {h.source} · {relativeTime(h.published_at, now)}
                    </div>
                  </div>
                  <ExternalLink className="w-3 h-3 text-text-secondary flex-shrink-0 mt-0.5" />
                </a>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
