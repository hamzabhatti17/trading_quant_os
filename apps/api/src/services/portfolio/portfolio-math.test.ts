import assert from 'node:assert/strict';
import { test } from 'node:test';

import { curveOf, judge, nextRun, type Run } from './portfolio-math';

const DAY = 86_400_000;
const START = Date.parse('2027-01-01T01:01:00Z');
const run = (n: number, equity = 10_000, costs = 1, turnover = 2_000): Run => {
  const at = new Date(START + n * DAY);
  return { day: at.toISOString().slice(0, 10), at, equity, costs, turnover };
};
const states = (runs: Run[], drawdown = 0): string => judge(runs, drawdown).map((c) => c.state).join(' ');
const month = Array.from({ length: 31 }, (_, i) => run(i));

test('nothing is judged before 30 days, except a drawdown over the limit', () => {
  assert.equal(states([]), 'waiting waiting waiting waiting waiting');
  assert.equal(judge([], 0)[4]!.value, '0');
  assert.equal(judge([run(0, 9_999)], 0)[1]!.value, '0.0%');
  assert.equal(states(month.slice(0, 30)), 'waiting waiting waiting waiting waiting');
  assert.equal(states(month.slice(0, 5), 21), 'waiting waiting waiting failed waiting');
  assert.equal(states(month), 'ok ok ok ok ok');
});

test('each condition fails on its own', () => {
  // Low end after 30 days: 14.4% * 30/365 - 2 * 10.8% * sqrt(30/365) = -5.01%.
  assert.equal(states([...month.slice(0, 30), run(30, 9_505)]), 'ok ok ok ok ok');
  assert.equal(states([...month.slice(0, 30), run(30, 9_490)]), 'ok failed ok ok ok');
  assert.equal(states(month.map((r) => ({ ...r, costs: 2.1 }))), 'ok ok failed ok ok');
  assert.equal(states(month.filter((_, i) => ![3, 4].includes(i))), 'ok ok ok ok ok');
  assert.equal(states(month.filter((_, i) => ![3, 4, 9].includes(i))), 'ok ok ok ok failed');
});

test('drawdown counts from the starting capital', () => {
  const at = new Date(START);
  assert.deepEqual(curveOf([{ at, equity: 9_000 }, { at, equity: 12_000 }, { at, equity: 9_000 }]).map((p) => Math.round(p.drawdown_pct)), [10, 0, 25]);
});

test('next run', () => {
  const now = new Date('2027-01-05T12:00:00Z');
  assert.equal(nextRun('2027-01-05', now).toISOString(), '2027-01-06T01:00:00.000Z');
  assert.equal(nextRun('2027-01-04', now).getTime(), now.getTime());
  assert.equal(nextRun('2027-01-04', new Date('2027-01-05T00:30:00Z')).toISOString(), '2027-01-05T01:00:00.000Z');
});
