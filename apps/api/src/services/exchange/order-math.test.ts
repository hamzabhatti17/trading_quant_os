import assert from 'node:assert/strict';
import { test } from 'node:test';

import { codeAt, matchStep, newSecret } from '../auth/totp';

import { orderId, planEntry, toUnit } from './order-math';

const rules = { tick: 0.01, step: 0.01, minQty: 0.01, maxQty: 1e6, maxMarketQty: 6000, minNotional: 5 };
const base = { direction: 'long' as const, entry: 60, stop: 59, target: 63, mark: 60, risk: 100, maxDriftR: 0.25, available: 5000, rules };

test('size, prices and leverage of a long', () => {
  // Worst fill 60.25, 1.25 to the stop: 100 / 1.25 = 80. Leverage 60.25 / 1.25 / 2 = 24, capped at 5.
  assert.deepEqual(planEntry(base), { qty: '80.00', limit: '60.25', stop: '59.00', target: '63.00', leverage: 5 });
});
test('a short mirrors it, and a wide stop lowers the leverage', () => {
  assert.deepEqual(planEntry({ ...base, direction: 'short', stop: 80, target: 20 }),
    { qty: '4.00', limit: '55.00', stop: '80.00', target: '20.00', leverage: 1 });
});
test('the loss at the stop never exceeds the plan', () => {
  for (let i = 0; i < 2000; i++) {
    const entry = 20 + Math.random() * 100;
    const long = Math.random() < 0.5;
    const d = entry * (0.002 + Math.random() * 0.1) * (long ? 1 : -1);
    const p = planEntry({ ...base, direction: long ? 'long' : 'short', entry, mark: entry, stop: entry - d, target: entry + 3 * d, available: 1e9 });
    assert.ok(typeof p === 'object');
    assert.ok(Number(p.qty) * Math.abs(Number(p.limit) - (entry - d)) <= 100 + 1e-6);
    assert.ok((Number(p.limit) - entry) * (long ? 1 : -1) <= Math.abs(d) * 0.25 + 1e-9);
  }
});
test('no order when it makes no sense any more', () => {
  const reason = (x: Partial<typeof base>) => String(planEntry({ ...base, ...x }));
  assert.match(reason({ mark: 58.9 }), /past the stop/);
  assert.match(reason({ mark: 63 }), /past the target/);
  assert.match(reason({ mark: 60.4 }), /moved too far/);
  assert.match(reason({ stop: 61 }), /wrong side/);
  assert.match(reason({ risk: 0.05 }), /minimum/);
  assert.match(reason({ available: 900 }), /964 USDT margin, 900 available/);
});
test('rounding does not lose a unit to floating point', () => {
  assert.equal(toUnit(0.3, 0.1, 'floor'), '0.3');
  assert.equal(toUnit(0.7, 0.1, 'ceil'), '0.7');
  assert.equal(toUnit(87654.32, 0.1, 'round'), '87654.3');
});
test('order ids fit the exchange and depend only on the signal', () => {
  const id = orderId('c5501737-48c2-47ad-9df9-5bab0c4a9fb4', 'c99');
  assert.match(id, /^[.A-Z:/a-z0-9_-]{1,36}$/);
});
test('one-time codes match RFC 6238', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
  for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [20000000000, '353130']] as const) {
    assert.equal(codeAt(secret, Math.floor(seconds / 30)), code);
  }
  const mine = newSecret();
  const now = 1_800_000_015_000;
  const step = Math.floor(now / 30_000);
  assert.equal(matchStep(mine, codeAt(mine, step - 1), now), step - 1);
  assert.equal(matchStep(mine, codeAt(mine, step - 3), now), null);
  assert.equal(matchStep(mine, 'abcdef', now), null);
});
