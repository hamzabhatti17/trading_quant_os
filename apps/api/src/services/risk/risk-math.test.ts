import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  accountState, chanceOfAtMost, ClosedTrade, decide, DEFAULT_LIMITS, driftOf, equityCurve,
  exposureOf, GateInput, haltReason, lossesInRow, openR, OpenTrade, weekStart,
} from './risk-math';

const NOW = new Date('2026-12-30T12:00:00Z'); // a Wednesday
const trade = (r: number, at: string, risk_pct = 1): ClosedTrade => ({ strategy_id: 's', r, risk_pct, closed_at: new Date(at) });
const open = (over: Partial<OpenTrade> = {}): OpenTrade =>
  ({ pair: 'BTCUSDT', asset_class: 'crypto', direction: 'long', risk_pct: 1, r: 0, exposure: 0.3, ...over });
const flat = accountState([], [], NOW, null);

const input = (over: Partial<GateInput> = {}): GateInput => ({
  candidate: { pair: 'SOLUSDT', asset_class: 'crypto', direction: 'long', entry_price: 100, sl_price: 96 },
  limits: DEFAULT_LIMITS,
  halt: { halted: false, reason: null },
  strategy: { paused: false, reason: null },
  account: flat,
  open: [],
  market: { price: { value: 100, late_seconds: -30 }, spread: { pct: 0.01 }, mark: null, news: { safe: true, verdict: '' } },
  ...over,
});
const failed = (over: Partial<GateInput>): string[] => {
  const d = decide(input(over));
  const keys = d.checks.filter((c) => !c.passed).map((c) => c.key);
  assert.equal(d.allowed, keys.length === 0);
  return keys;
};
const market = (over: Partial<GateInput['market']>) => ({ market: { ...input().market, ...over } });

describe('futures mark price', () => {
  it('passes a small gap and pairs without futures data', () => {
    assert.deepEqual(failed(market({ mark: { price: 100.9 } })), []);
    assert.deepEqual(failed(market({ mark: null })), []);
  });

  it('blocks a flash wick and a stopped futures feed', () => {
    assert.deepEqual(failed(market({ mark: { price: 102 } })), ['mark_gap']);
    assert.deepEqual(failed(market({ mark: { price: null } })), ['mark_gap']);
  });
});

describe('universe', () => {
  it('lets every crypto pair of the system through', () => {
    for (const pair of ['BTCUSDT', 'DOGEUSDT', 'PAXGUSDT']) {
      assert.deepEqual(failed({ candidate: { ...input().candidate, pair } }), []);
    }
  });

  it('refuses forex, gold, stocks and unknown coins', () => {
    for (const [pair, asset_class] of [['EURUSD', 'forex'], ['XAUUSD', 'gold'], ['SPY', 'stock'], ['PEPEUSDT', 'crypto']] as const) {
      assert.deepEqual(failed({ candidate: { ...input().candidate, pair, asset_class } }), ['universe']);
    }
  });
});

describe('account state', () => {
  it('starts the week on Monday, also when today is Sunday', () => {
    assert.equal(weekStart(NOW).toISOString(), '2026-12-28T00:00:00.000Z');
    assert.equal(weekStart(new Date('2027-01-03T23:59:00Z')).toISOString(), '2026-12-28T00:00:00.000Z');
  });

  it('counts closed and open trades by the risk each one took', () => {
    const s = accountState(
      [trade(-1, '2026-12-27T10:00:00Z', 2), trade(-1, '2026-12-29T10:00:00Z'), trade(-1, '2026-12-30T01:00:00Z', 0.5)],
      [open({ r: -0.5 })], NOW, null);
    assert.equal(s.daily_pct, -1);
    assert.equal(s.weekly_pct, -2);
    assert.equal(s.realised_pct, -3.5);
    assert.equal(s.drawdown_pct, 4);
  });

  it('measures the drawdown from the highest equity', () => {
    const s = accountState([trade(25, '2026-01-01T00:00:00Z'), trade(-25, '2026-02-01T00:00:00Z')], [], NOW, null);
    assert.equal(s.drawdown_pct, 20);
    assert.equal(haltReason(s, DEFAULT_LIMITS)?.startsWith('Drawdown 20.0%'), true);
  });

  it('starts the week and the drawdown again after resuming, but not the day', () => {
    const lost = [trade(-7, '2026-12-30T09:00:00Z')];
    assert.match(haltReason(accountState(lost, [], NOW, null), DEFAULT_LIMITS)!, /Loss this week/);
    const s = accountState(lost, [], NOW, new Date('2026-12-30T11:00:00Z'));
    assert.deepEqual([s.drawdown_pct, s.weekly_pct, s.daily_pct], [0, 0, -7]);
    assert.equal(haltReason(s, DEFAULT_LIMITS), null);
    const again = accountState([...lost, trade(-2, '2026-12-30T11:30:00Z')], [], NOW, new Date('2026-12-30T11:00:00Z'));
    assert.equal(again.weekly_pct, -2);
    assert.ok(Math.abs(again.drawdown_pct - (2 / 93) * 100) < 1e-9);
  });

  it('draws the equity curve in money', () => {
    const c = equityCurve([trade(-1, '2026-02-01T00:00:00Z'), trade(2, '2026-01-01T00:00:00Z')], 10_000);
    assert.deepEqual(c.map((p) => p.equity), [10_200, 10_100]);
  });

  it('counts losses in a row since the last win or since the strategy was resumed', () => {
    const list = [trade(1, '2026-01-01'), trade(-1, '2026-01-02'), trade(-1, '2026-01-03'), trade(-1, '2026-01-04')];
    assert.equal(lossesInRow(list, null), 3);
    assert.equal(lossesInRow(list, new Date('2026-01-03')), 2);
  });
});

describe('position size', () => {
  it('risks the same share whatever the stop distance', () => {
    assert.equal(exposureOf(100, 96, 1), 0.25);
    assert.equal(exposureOf(100, 100, 1), Infinity);
  });
  it('gives the open result for longs and shorts', () => {
    assert.equal(openR('long', 100, 96, 102), 0.5);
    assert.equal(openR('short', 100, 104, 102), -0.5);
  });
});

describe('pre-trade gate', () => {
  it('lets a clean trade through', () => assert.deepEqual(failed({}), []));
  it('stops everything when the kill switch is on', () => assert.deepEqual(failed({ halt: { halted: true, reason: 'test' } }), ['kill_switch']));
  it('stops a paused strategy', () => assert.deepEqual(failed({ strategy: { paused: true, reason: null } }), ['strategy']));
  it('stops at each loss limit', () => {
    assert.deepEqual(failed({ account: { ...flat, daily_pct: -3 } }), ['daily_loss']);
    assert.deepEqual(failed({ account: { ...flat, daily_pct: -2.99 } }), []);
    assert.deepEqual(failed({ account: { ...flat, weekly_pct: -6 } }), ['weekly_loss']);
    assert.deepEqual(failed({ account: { ...flat, drawdown_pct: 20 } }), ['drawdown']);
  });
  it('allows one trade per pair', () => assert.deepEqual(failed({ open: [open({ pair: 'SOLUSDT' })] }), ['duplicate']));
  it('limits trades that move together', () => {
    const btcEth = [open(), open({ pair: 'ETHUSDT' })];
    assert.deepEqual(failed({ open: btcEth }), ['same_direction']);
    assert.deepEqual(failed({ open: [open(), open({ pair: 'ETHUSDT', direction: 'short' })] }), []);
    assert.deepEqual(failed({ open: [...btcEth, open({ pair: 'XAUUSD', asset_class: 'gold' })] }), ['open_positions', 'same_direction']);
  });
  it('limits the total size', () => assert.deepEqual(failed({ open: [open({ exposure: 2.8 })] }), ['exposure']));
  it('refuses an old or missing price', () => {
    assert.deepEqual(failed(market({ price: { value: 100, late_seconds: 121 } })), ['price_age']);
    assert.deepEqual(failed(market({ price: null })), ['price_age', 'entry_drift']);
  });
  it('refuses an entry the price has left', () => {
    assert.deepEqual(failed(market({ price: { value: 101, late_seconds: 0 } })), []);
    assert.deepEqual(failed(market({ price: { value: 98.9, late_seconds: 0 } })), ['entry_drift']);
  });
  it('refuses a wide spread and an out-of-date book, not a pair without one', () => {
    assert.deepEqual(failed(market({ spread: { pct: 0.06 } })), ['spread']);
    assert.deepEqual(failed(market({ spread: { pct: null } })), ['spread']);
    assert.deepEqual(failed(market({ spread: null })), []);
  });
  it('waits out high-impact news unless that is turned off', () => {
    const news = market({ news: { safe: false, verdict: 'CPI' } });
    assert.deepEqual(failed(news), ['news']);
    assert.deepEqual(failed({ ...news, limits: { ...DEFAULT_LIMITS, news_blackout: false } }), []);
  });
});

describe('drift', () => {
  it('matches the binomial distribution', () => {
    assert.ok(Math.abs(chanceOfAtMost(1, 3, 0.5) - 0.5) < 1e-12);
    assert.ok(Math.abs(chanceOfAtMost(3, 3, 0.4) - 1) < 1e-12);
  });
  it('warns only when bad luck is an unlikely explanation', () => {
    assert.equal(driftOf(0, 9, 0.394), 'waiting');
    assert.equal(driftOf(1, 10, 0.394), 'ok');
    assert.equal(driftOf(0, 10, 0.394), 'warning');
  });
});
