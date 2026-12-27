import { logger } from '../../utils/logger';

/**
 * Live news for the trading system, from free public sources (no API key):
 *
 *   - Economic calendar: the Forex Factory weekly feed (scheduled releases
 *     with their impact rating — CPI, FOMC, NFP ...).
 *   - Crypto headlines: RSS from the large crypto news sites.
 *
 * Everything is cached in memory and refreshed in the background, so callers
 * (signal creation, the AI review, the dashboard) never wait on a slow feed.
 * When a source is down the last good copy keeps being served.
 */

export type NewsImpactLevel = 'high' | 'medium' | 'low' | 'none';

export interface CalendarEvent {
  title: string;
  currency: string;
  /** ISO timestamp (UTC) of the release. */
  time: string;
  impact: 'high' | 'medium' | 'low' | 'holiday';
  forecast: string | null;
  previous: string | null;
}

export interface Headline {
  title: string;
  url: string;
  source: string;
  /** ISO timestamp (UTC). */
  published_at: string;
}

export interface NewsAssessment {
  pair: string;
  at: string;
  level: NewsImpactLevel;
  /** false when a high-impact release is on top of the trade. */
  safe: boolean;
  /** One plain sentence: what the news situation means for this trade. */
  verdict: string;
  /** Scheduled releases that drove the level (closest first). */
  events: CalendarEvent[];
  /** Recent headlines about this instrument. */
  headlines: Headline[];
}

const CALENDAR_URLS = [
  'https://nfs.faireconomy.media/ff_calendar_thisweek.json',
  'https://nfs.faireconomy.media/ff_calendar_nextweek.json',
];

const HEADLINE_FEEDS: { source: string; url: string }[] = [
  { source: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
  { source: 'Decrypt', url: 'https://decrypt.co/feed' },
  { source: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
];

// The calendar host rate-limits hard; headlines change by the minute.
const CALENDAR_TTL_MS = 60 * 60 * 1000;
const HEADLINES_TTL_MS = 3 * 60 * 1000;
const FETCH_TIMEOUT_MS = 12_000;
const MIN = 60_000;

/** Names a headline may use for each coin. */
const COIN_NAMES: Record<string, string[]> = {
  BTC: ['bitcoin', 'btc'],
  ETH: ['ethereum', 'ether', 'eth'],
  SOL: ['solana', 'sol'],
  BNB: ['bnb', 'binance'],
  XRP: ['xrp', 'ripple'],
  ADA: ['cardano', 'ada'],
  DOGE: ['dogecoin', 'doge'],
  AVAX: ['avalanche', 'avax'],
  LINK: ['chainlink', 'link'],
  DOT: ['polkadot', 'dot'],
  PAXG: ['paxg', 'pax gold', 'gold'],
};

/** Words that mark a headline as a possible market mover. */
const RISK_WORDS = [
  'hack', 'exploit', 'breach', 'lawsuit', 'sec ', 'ban', 'crash', 'plunge', 'liquidat',
  'bankrupt', 'insolv', 'delist', 'etf', 'fed ', 'fomc', 'rate cut', 'rate hike',
  'inflation', 'cpi', 'tariff', 'sanction', 'outage', 'halt', 'depeg',
];

const QUOTES = ['USDT', 'USDC', 'USD'];

function baseAsset(pair: string): string | null {
  const p = pair.toUpperCase();
  for (const q of QUOTES) {
    if (p.endsWith(q) && p.length > q.length) return p.slice(0, -q.length);
  }
  return null;
}

/** Currencies whose scheduled releases move this pair. */
export function currenciesFor(pair: string): string[] {
  const p = pair.toUpperCase();
  const base = baseAsset(p);
  if (base && COIN_NAMES[base]) return ['USD']; // crypto is priced in dollars
  if (p.startsWith('XAU') || p.startsWith('XAG')) return ['USD'];
  if (/^[A-Z]{6}$/.test(p)) return [p.slice(0, 3), p.slice(3)]; // forex
  return ['USD']; // stocks / anything else quoted in dollars
}

function decodeEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .trim();
}

function tag(xml: string, name: string): string | null {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  return m?.[1] ? decodeEntities(m[1]) : null;
}

export function parseRss(xml: string, source: string): Headline[] {
  const out: Headline[] = [];
  for (const m of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    const item = m[0];
    const title = tag(item, 'title');
    const url = tag(item, 'link') ?? tag(item, 'guid');
    const date = tag(item, 'pubDate');
    const ts = date ? Date.parse(date) : NaN;
    if (!title || !url || Number.isNaN(ts)) continue;
    out.push({ title, url, source, published_at: new Date(ts).toISOString() });
  }
  return out;
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; news-reader)', Accept: '*/*' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${url} responded ${res.status}`);
  return res.text();
}

interface Cache<T> {
  data: T;
  fetchedAt: number;
  refreshing: Promise<void> | null;
}

export class NewsService {
  private calendar: Cache<CalendarEvent[]> = { data: [], fetchedAt: 0, refreshing: null };
  private headlines: Cache<Headline[]> = { data: [], fetchedAt: 0, refreshing: null };

  // ── Sources ───────────────────────────────────────────────────────────────

  private async loadCalendar(): Promise<void> {
    const events: CalendarEvent[] = [];
    let ok = false;
    for (const url of CALENDAR_URLS) {
      try {
        const rows = JSON.parse(await fetchText(url)) as Array<Record<string, string>>;
        ok = true;
        for (const r of rows) {
          const ts = Date.parse(r.date ?? '');
          if (!r.title || !r.country || Number.isNaN(ts)) continue;
          const impact = (r.impact ?? '').toLowerCase();
          events.push({
            title: r.title,
            currency: r.country.toUpperCase(),
            time: new Date(ts).toISOString(),
            impact:
              impact === 'high' || impact === 'medium' || impact === 'low' ? impact : 'holiday',
            forecast: r.forecast || null,
            previous: r.previous || null,
          });
        }
      } catch (err) {
        // Next week's file does not exist until it is published.
        logger.debug({ err, url }, 'News: calendar feed not available');
      }
    }
    if (!ok) throw new Error('no calendar feed reachable');
    events.sort((a, b) => a.time.localeCompare(b.time));
    this.calendar.data = events;
  }

  private async loadHeadlines(): Promise<void> {
    const results = await Promise.allSettled(
      HEADLINE_FEEDS.map(async (f) => parseRss(await fetchText(f.url), f.source))
    );
    const seen = new Set<string>();
    const all: Headline[] = [];
    let ok = false;
    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      ok = true;
      for (const h of r.value) {
        if (seen.has(h.url)) continue;
        seen.add(h.url);
        all.push(h);
      }
    }
    if (!ok) throw new Error('no headline feed reachable');
    all.sort((a, b) => b.published_at.localeCompare(a.published_at));
    this.headlines.data = all.slice(0, 120);
  }

  /** Serve the cache; refresh it when stale. Only a call with nothing cached waits. */
  private async ensure<T extends unknown[]>(
    cache: Cache<T>,
    ttl: number,
    load: () => Promise<void>,
    what: string
  ): Promise<void> {
    if (!cache.refreshing && Date.now() - cache.fetchedAt >= ttl) {
      // Stamp first so a failing source is not hammered on every call.
      cache.fetchedAt = Date.now();
      cache.refreshing = load()
        .catch((err) => {
          logger.warn({ err }, `News: ${what} refresh failed, serving the last copy`);
          // Retry two minutes after a failure instead of a full TTL.
          cache.fetchedAt = Date.now() - ttl + 2 * MIN;
        })
        .finally(() => {
          cache.refreshing = null;
        });
    }
    if (cache.data.length === 0 && cache.refreshing) await cache.refreshing;
  }

  async getCalendar(): Promise<CalendarEvent[]> {
    await this.ensure(this.calendar, CALENDAR_TTL_MS, () => this.loadCalendar(), 'calendar');
    return this.calendar.data;
  }

  async getHeadlines(): Promise<Headline[]> {
    await this.ensure(this.headlines, HEADLINES_TTL_MS, () => this.loadHeadlines(), 'headlines');
    return this.headlines.data;
  }

  // ── Assessment ────────────────────────────────────────────────────────────

  /** News risk for opening a trade on `pair` at `at`. */
  async assess(pair: string, at: Date = new Date()): Promise<NewsAssessment> {
    const [calendar, headlines] = await Promise.all([this.getCalendar(), this.getHeadlines()]);
    // No calendar means "unknown", never "safe": callers leave the trade unrated.
    if (calendar.length === 0) throw new Error('economic calendar unavailable');
    return assessNews(pair, at, calendar, headlines);
  }
}

function minutesText(mins: number): string {
  const a = Math.abs(Math.round(mins));
  const text = a >= 90 ? `${(a / 60).toFixed(1)}h` : `${a} min`;
  return mins >= 0 ? `in ${text}` : `${text} ago`;
}

/** Pure scoring, separate from fetching so it can be tested with fixed data. */
export function assessNews(
  pair: string,
  at: Date,
  calendar: CalendarEvent[],
  headlines: Headline[]
): NewsAssessment {
  const t = at.getTime();
  const currencies = new Set(currenciesFor(pair));
  const relevant = calendar
    .filter((e) => currencies.has(e.currency) && (e.impact === 'high' || e.impact === 'medium'))
    .map((e) => ({ e, mins: (Date.parse(e.time) - t) / MIN }))
    .filter((x) => x.mins >= -60 && x.mins <= 240)
    .sort((a, b) => Math.abs(a.mins) - Math.abs(b.mins));

  // Release windows: the spike happens around the print and fades within the hour.
  const highNow = relevant.find((x) => x.e.impact === 'high' && x.mins >= -30 && x.mins <= 60);
  const highSoon = relevant.find((x) => x.e.impact === 'high' && x.mins > 60 && x.mins <= 240);
  const mediumNow = relevant.find((x) => x.e.impact === 'medium' && x.mins >= -15 && x.mins <= 30);

  // Headlines about this instrument in the last few hours.
  const base = baseAsset(pair);
  const names = base ? COIN_NAMES[base] ?? [] : [];
  const recent = headlines.filter((h) => {
    const age = (t - Date.parse(h.published_at)) / MIN;
    return age >= 0 && age <= 360;
  });
  const mentions = (h: Headline) => {
    const title = ` ${h.title.toLowerCase()} `;
    return names.some((n) => new RegExp(`[^a-z]${n}[^a-z]`).test(title));
  };
  const isRisky = (h: Headline) => {
    const title = ` ${h.title.toLowerCase()} `;
    return RISK_WORDS.some((w) => title.includes(w));
  };
  const about = recent.filter(mentions);
  const riskyAbout = about.filter(
    (h) => isRisky(h) && (t - Date.parse(h.published_at)) / MIN <= 120
  );

  let level: NewsImpactLevel = 'none';
  let verdict = 'Safe: no scheduled high-impact news near this trade and no market-moving headlines.';

  if (highNow) {
    level = 'high';
    verdict = `Not safe: high-impact ${highNow.e.currency} release "${highNow.e.title}" ${minutesText(highNow.mins)}. Expect a spike and wide spreads; wait until it has passed.`;
  } else if (highSoon) {
    level = 'medium';
    verdict = `Caution: high-impact ${highSoon.e.currency} release "${highSoon.e.title}" ${minutesText(highSoon.mins)}. The trade may still be open when it prints.`;
  } else if (mediumNow) {
    level = 'medium';
    verdict = `Caution: medium-impact ${mediumNow.e.currency} release "${mediumNow.e.title}" ${minutesText(mediumNow.mins)}.`;
  } else if (riskyAbout.length > 0) {
    level = 'medium';
    verdict = `Caution: fresh headline on this market — "${riskyAbout[0]!.title}" (${riskyAbout[0]!.source}).`;
  } else if (about.length > 0 || relevant.length > 0) {
    level = 'low';
    verdict =
      relevant.length > 0
        ? `Safe for now: nearest relevant release is "${relevant[0]!.e.title}" ${minutesText(relevant[0]!.mins)}.`
        : 'Safe: only routine headlines on this market, no scheduled high-impact release nearby.';
  }

  return {
    pair,
    at: at.toISOString(),
    level,
    safe: level !== 'high',
    verdict,
    events: relevant.slice(0, 5).map((x) => x.e),
    headlines: (riskyAbout.length > 0 ? riskyAbout : about).slice(0, 5),
  };
}

/** One shared instance: the cache is the whole point. */
export const newsService = new NewsService();
