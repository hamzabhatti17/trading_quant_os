import { assessNews, newsService, CalendarEvent, Headline } from './src/services/news/news.service';
import { applyNewsVerdict } from './src/services/ai/ai.service';

const at = new Date('2026-12-16T13:00:00Z');
const ev = (title: string, mins: number, impact: CalendarEvent['impact'], currency = 'USD'): CalendarEvent => ({
  title, currency, impact, forecast: null, previous: null, time: new Date(at.getTime() + mins * 60_000).toISOString(),
});
const hl = (title: string, minsAgo: number): Headline => ({
  title, url: 'https://x/' + title.length, source: 'Test', published_at: new Date(at.getTime() - minsAgo * 60_000).toISOString(),
});
const check = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : `got=${JSON.stringify(got)} want=${JSON.stringify(want)}`);
  if (!ok) process.exitCode = 1;
};

(async () => {
  check('CPI in 20 min -> high, unsafe', [assessNews('BTCUSDT', at, [ev('CPI m/m', 20, 'high')], []).level, assessNews('BTCUSDT', at, [ev('CPI m/m', 20, 'high')], []).safe], ['high', false]);
  check('FOMC in 3h -> medium', assessNews('BTCUSDT', at, [ev('FOMC Statement', 180, 'high')], []).level, 'medium');
  check('high EUR event ignored for BTC', assessNews('BTCUSDT', at, [ev('ECB Rate', 10, 'high', 'EUR')], []).level, 'none');
  check('high EUR event counts for EURUSD', assessNews('EURUSD', at, [ev('ECB Rate', 10, 'high', 'EUR')], []).level, 'high');
  check('high event 2h ago -> none', assessNews('BTCUSDT', at, [ev('NFP', -120, 'high')], []).level, 'none');
  check('bitcoin hack headline -> medium', assessNews('BTCUSDT', at, [], [hl('Major exchange hack drains Bitcoin wallets', 30)]).level, 'medium');
  check('routine bitcoin headline -> low', assessNews('BTCUSDT', at, [], [hl('Bitcoin miners expand in Texas', 30)]).level, 'low');
  check('ethereum headline ignored for BTC', assessNews('BTCUSDT', at, [], [hl('Ethereum exploit hits bridge', 30)]).level, 'none');
  check('"together" does not match ETH', assessNews('ETHUSDT', at, [], [hl('Funds come together after exploit', 30)]).level, 'none');

  const base = { confidence: 80, summary: 'Good setup.', risk_factors: [], supporting_factors: [], recommendation: 'take' as const, reasoning: '' };
  const unsafe = applyNewsVerdict(base, assessNews('BTCUSDT', at, [ev('CPI m/m', 20, 'high')], []));
  check('unsafe news caps confidence and waits', [unsafe.confidence, unsafe.recommendation, unsafe.summary.startsWith('News check: Not safe')], [35, 'wait', true]);
  const safe = applyNewsVerdict(base, assessNews('BTCUSDT', at, [], []));
  check('safe news keeps confidence', [safe.confidence, safe.recommendation, safe.summary.startsWith('News check: Safe')], [80, 'take', true]);

  // Live sources
  const [cal, heads, live] = await Promise.all([newsService.getCalendar(), newsService.getHeadlines(), newsService.assess('BTCUSDT')]);
  console.log('live calendar events:', cal.length, '| high-impact USD:', cal.filter((e) => e.impact === 'high' && e.currency === 'USD').length);
  console.log('live headlines:', heads.length, '| sources:', [...new Set(heads.map((h) => h.source))].join(', '), '| newest:', heads[0]?.published_at, heads[0]?.title.slice(0, 60));
  console.log('live BTCUSDT verdict:', live.level, '-', live.verdict);
  check('live feeds returned data', cal.length > 0 && heads.length > 0, true);
})();
