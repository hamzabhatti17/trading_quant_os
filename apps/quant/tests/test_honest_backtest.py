"""
Backtest rules: costs, stop-first, expiry, one trade at a time, robustness and
the promotion verdict, plus the paper trader closing trades the same way.

Run from the repo root:  python -m unittest apps.quant.tests.test_honest_backtest
"""

import asyncio
import json
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import numpy as np
import pandas as pd

from apps.quant.engines import backtester
from apps.quant.engines.costs import resolve_costs
from apps.quant.engines.forward import base_trader, mt5_trader
from apps.quant.engines.robustness import Thresholds, judge, max_drawdown, monte_carlo, profit_factor
from apps.quant.engines.trade_simulator import SimulatedTrade, simulate_trades
from apps.quant.strategies.live_eval import evaluate_latest_bar
from apps.quant.strategies.rule_evaluator import SignalCandidate, evaluate_rules, ignored_rules
from apps.quant.strategies.rules_schema import StrategyRulesJSON

T0 = datetime(2025, 1, 1, tzinfo=timezone.utc)
HOUR = timedelta(hours=1)


def frame(rows, start=T0, step=HOUR):
    """rows: (open, high, low, close)"""
    index = pd.DatetimeIndex([start + step * i for i in range(len(rows))])
    df = pd.DataFrame(rows, columns=["open", "high", "low", "close"], index=index, dtype=float)
    df["volume"] = 1.0
    return df


def signal(i, direction="long", entry=100.0, sl=90.0, tp=130.0):
    return SignalCandidate(
        pair="BTCUSDT", signal_time=T0 + HOUR * i, direction=direction, entry_price=entry, sl_price=sl,
        tp_price=tp, planned_rr=3.0, session="london", market_regime="ranging", htf_bias="neutral", candle_index=i,
    )


def rules(direction="long", **extra):
    return StrategyRulesJSON.model_validate({"entry": {"direction": direction}, **extra})


FREE = resolve_costs(
    rules(costs={"market": "spot", "entry_fee_pct": 0, "exit_fee_pct": 0, "slippage_pct": 0}), "BTCUSDT"
)
FLAT = (100, 101, 99, 100)


class SimulatorTest(unittest.TestCase):
    def run_one(self, rows, cand=None, expiry=48, costs=FREE):
        trades = simulate_trades([cand or signal(0)], frame(rows), expiry, costs, 1.0)
        self.assertEqual(len(trades), 1)
        return trades[0]

    def test_stop_counts_first_when_both_are_hit(self):
        t = self.run_one([FLAT, (100, 135, 85, 120)])
        self.assertEqual((t.outcome, t.pnl_r), ("loss", -1.0))
        t = self.run_one([FLAT, (100, 115, 65, 80)], signal(0, "short", 100, 110, 70))
        self.assertEqual((t.outcome, t.pnl_r), ("loss", -1.0))

    def test_target(self):
        t = self.run_one([FLAT, FLAT, (100, 131, 99, 128)])
        self.assertEqual((t.outcome, t.pnl_r, t.candles_in_trade), ("win", 3.0, 2))
        t = self.run_one([FLAT, (100, 101, 69, 75)], signal(0, "short", 100, 110, 70))
        self.assertEqual((t.outcome, t.pnl_r), ("win", 3.0))

    def test_gap_beyond_the_stop_exits_at_the_open(self):
        t = self.run_one([FLAT, (80, 82, 78, 81)])
        self.assertEqual((t.exit_price, t.pnl_r), (80.0, -2.0))

    def test_expired_trade_keeps_its_real_result(self):
        t = self.run_one([FLAT, FLAT, (100, 106, 99, 105), (105, 140, 104, 139)], expiry=2)
        self.assertEqual((t.outcome, t.exit_price, t.pnl_r), ("expired", 105.0, 0.5))

    def test_one_trade_at_a_time(self):
        rows = [FLAT, FLAT, FLAT, (100, 131, 99, 130), FLAT, FLAT]
        trades = simulate_trades([signal(i) for i in range(5)], frame(rows), 48, FREE, 1.0)
        # Signals 1 and 2 fire while trade 0 is open; 3 fires on the candle that closed it.
        self.assertEqual([t.entry_time for t in trades], [T0 + HOUR, T0 + 4 * HOUR])

    def test_costs(self):
        costs = resolve_costs(rules(costs={"market": "futures_taker"}), "BTCUSDT")
        rows = [FLAT] * 9 + [(100, 131, 99, 130)]
        t = self.run_one(rows, costs=costs)
        # 9 hours of funding; the target is a limit order, so no exit slippage
        expected = (100 * 0.0007 + 130 * 0.0005 + 100 * 0.0001 * 9 / 8) / 10
        self.assertAlmostEqual(t.cost_r, expected, places=4)
        self.assertAlmostEqual(t.pnl_r, 3.0 - expected, places=4)

    def test_maker_entry_needs_a_fill(self):
        costs = resolve_costs(rules(costs={"market": "futures_maker"}), "BTCUSDT")
        ran_away = frame([FLAT, (101, 131, 100, 130), FLAT])
        self.assertEqual(simulate_trades([signal(0)], ran_away, 48, costs, 1.0), [])
        # Filled, but the high may have come before the fill: the target waits for the next candle.
        t = self.run_one([FLAT, (101, 131, 99, 120), (120, 125, 119, 122)], costs=costs, expiry=2)
        self.assertEqual(t.outcome, "expired")


class CostsTest(unittest.TestCase):
    def test_default_market(self):
        self.assertEqual(resolve_costs(rules("long"), "BTCUSDT").market, "spot")
        self.assertEqual(resolve_costs(rules("both"), "BTCUSDT").market, "futures_taker")
        self.assertEqual(resolve_costs(rules("both"), "XAUUSD").market, "cfd")

    def test_impossible_markets(self):
        with self.assertRaises(ValueError):
            resolve_costs(rules("both", costs={"market": "spot"}), "BTCUSDT")
        with self.assertRaises(ValueError):
            resolve_costs(rules("long"), "XAUUSD", market="spot")

    def test_overrides_stay_with_their_market(self):
        r = rules("long", costs={"entry_fee_pct": 0.0})
        self.assertEqual(resolve_costs(r, "BTCUSDT").entry_fee_pct, 0.0)
        self.assertEqual(resolve_costs(r, "BTCUSDT", market="futures_taker").entry_fee_pct, 0.0005)


def make_trades(results, days):
    step = timedelta(days=days) / len(results)
    return [
        SimulatedTrade(
            pair="BTCUSDT", direction="long", entry_price=1, sl_price=1, tp_price=1, planned_rr=3, actual_rr=r,
            entry_time=T0 + step * i, exit_time=T0 + step * i, exit_price=1, outcome="win" if r > 0 else "loss",
            pnl_r=r, gross_r=r, cost_r=0, max_favorable_r=0, max_adverse_r=0, session="", market_regime="",
            htf_bias="", candles_in_trade=1,
        )
        for i, r in enumerate(results)
    ]


class VerdictTest(unittest.TestCase):
    END = T0 + timedelta(days=700)
    LIMITS = Thresholds(min_winrate=0.4, min_profit_factor=1.4, max_drawdown=0.25)

    def failed(self, results, ignored=(), now=None):
        verdict = judge(make_trades(results, 700), T0, self.END, now or self.END, self.LIMITS, list(ignored))
        failed = {c["key"] for c in verdict["checks"] if not c["passed"]}
        self.assertEqual(verdict["passed"], not failed)
        return failed

    def test_steady_strategy_passes(self):
        self.assertEqual(self.failed([2, -1] * 100), set())

    def test_decay_in_the_last_part_fails(self):
        self.assertIn("oos_profit_factor", self.failed([2, -1] * 70 + [1, -1] * 30))

    def test_other_failures(self):
        self.assertIn("trades", self.failed([2, -1] * 20))
        self.assertIn("rules", self.failed([2, -1] * 100, ignored=["x"]))
        self.assertIn("recent", self.failed([2, -1] * 100, now=self.END + timedelta(days=30)))
        self.assertTrue({"win_rate", "profit_factor"} <= self.failed([1, -1, -1] * 70))

    def test_no_trades(self):
        self.assertIn("trades", {c["key"] for c in judge([], T0, self.END, self.END, self.LIMITS, [])["checks"]
                                 if not c["passed"]})

    def test_numbers(self):
        self.assertEqual(profit_factor(np.array([2.0, -1.0])), 2.0)
        self.assertEqual(profit_factor(np.array([2.0])), 99.99)
        self.assertAlmostEqual(max_drawdown(np.array([1.0, -1.0, -1.0, 5.0]), 0.1), 1 - 0.9 * 0.9)
        trades = make_trades([2, -1] * 50, 100)
        self.assertEqual(monte_carlo(trades, 0.01), monte_carlo(trades, 0.01))


def random_walk(n, step, seed):
    rng = np.random.default_rng(seed)
    close = 1000 + np.cumsum(rng.normal(0.2, 4, n))
    opened = np.r_[close[0], close[:-1]]
    rows = np.c_[opened, np.maximum(opened, close) + 2, np.minimum(opened, close) - 2, close]
    return frame(rows.tolist(), step=step)


SMC_RULES = {
    "timeframes": {"htf": "4h", "mtf": "1h", "ltf": "1h", "signal_tf": "1h"},
    "entry": {"direction": "both"},
    "sl": {"method": "atr_multiple", "atr_multiple": 1.5},
    "tp": {"rr_target": 2.0},
    "htf_conditions": [{"type": "ema", "period": 20, "relation": "price_above", "timeframe": "4h"}],
    "ltf_conditions": [{"type": "premium_discount", "zone": "discount", "lookback": 20, "timeframe": "1h"}],
}


class EvaluatorTest(unittest.TestCase):
    def setUp(self):
        self.h1 = random_walk(700, HOUR, 3)
        agg = {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
        self.h4 = self.h1.resample("4h").agg(agg)
        self.rules = StrategyRulesJSON.model_validate(SMC_RULES)

    def test_live_scan_and_backtest_agree(self):
        """Live loads 300 closed candles per timeframe; the backtester has them all."""
        full = {}
        for c in evaluate_rules({"1h": self.h1, "4h": self.h4}, self.rules, "BTCUSDT", 1.5):
            full.setdefault(c.candle_index, c)  # long and short on one candle: both sides trade the first
        compared = 0
        for i in range(600, 690):
            closed = self.h1.index[i] + HOUR
            h4 = self.h4[self.h4.index + 4 * HOUR <= closed]
            live = evaluate_latest_bar(
                {"1h": self.h1.iloc[i - 299:i + 1], "4h": h4.iloc[-300:]}, self.rules, "BTCUSDT", 1.5
            )
            ref = full.get(i)
            self.assertEqual(live is None, ref is None, i)
            if live:
                self.assertEqual((live.sl_price, live.tp_price, live.htf_bias), (ref.sl_price, ref.tp_price, ref.htf_bias))
                compared += 1
        self.assertGreater(compared, 5)

    def test_smc_condition_filters(self):
        frames = {"1h": self.h1, "4h": self.h4}
        loose = StrategyRulesJSON.model_validate({**SMC_RULES, "ltf_conditions": []})
        strict = len(evaluate_rules(frames, self.rules, "BTCUSDT", 1.5))
        self.assertTrue(0 < strict < len(evaluate_rules(frames, loose, "BTCUSDT", 1.5)))

    def test_start_only_warms_up(self):
        start = self.h1.index[500].to_pydatetime()
        found = evaluate_rules({"1h": self.h1, "4h": self.h4}, self.rules, "BTCUSDT", 1.5, start=start)
        self.assertTrue(found and all(c.signal_time >= start for c in found))

    def test_ignored_rules_are_reported(self):
        r = rules(ltf_conditions=[{"type": "atr", "operator": ">"}], tp={"use_structure": True})
        self.assertEqual(len(ignored_rules(r)), 2)

    def test_backtest_end_to_end_is_json_safe(self):
        s = backtester.StrategySnapshot("s", "S", SMC_RULES, 1.5, 1440, 0.4, 1.4, 0.2)
        report = backtester.compute_backtest(
            s, "BTCUSDT", {"1h": self.h1, "4h": self.h4}, T0, T0 + 700 * HOUR, T0 + 700 * HOUR
        )
        self.assertGreater(report.total_trades, 0)
        self.assertEqual(report.expiry_candles, 24)
        self.assertTrue(report.official)
        body = {k: v for k, v in report.__dict__.items() if k != "trades"}
        json.dumps(body, allow_nan=False)
        compare = backtester.compute_backtest(
            s, "BTCUSDT", {"1h": self.h1, "4h": self.h4}, T0, T0 + 700 * HOUR, T0 + 700 * HOUR, market="futures_maker"
        )
        self.assertFalse(compare.official)

    def test_invalid_rules_are_named(self):
        s = backtester.StrategySnapshot("s", "S", {"timeframes": ["1H"]}, 1.5, 1440, 0.4, 1.4, 0.2)
        with self.assertRaisesRegex(ValueError, "rules are not valid.*timeframes.*entry"):
            backtester.compute_backtest(s, "BTCUSDT", {"1h": self.h1}, T0, T0 + HOUR, T0 + HOUR)


class PaperTraderTest(unittest.TestCase):
    STRATEGY = {
        "id": "s1", "name": "S", "supported_pairs": ["BTCUSDT"], "min_rr_to_generate": 1.5,
        "signal_expiry_minutes": 60, "rules_json": SMC_RULES,
    }

    def open_and_feed(self, candle, restored=False):
        async def run():
            trader = mt5_trader.StreamPaperTrader(["BTCUSDT"], [self.STRATEGY])
            now = datetime.now(timezone.utc)
            five = pd.Timestamp(now).floor("5min").to_pydatetime()
            if restored:
                row = {
                    "id": "sig", "pair": "BTCUSDT", "strategy_id": "s1", "entry_price": "100", "sl_price": "90",
                    "tp_price": "130", "planned_rr": "3", "expiry_minutes": 60, "executed_at": now.isoformat(),
                    "triggered_at": now.isoformat(),
                }
                with patch.object(mt5_trader, "get_open_paper_signals", AsyncMock(return_value=[row])):
                    await trader._restore_open_trades()
                self.assertEqual(trader._last_seen[("BTCUSDT", "5m")], five - timedelta(minutes=5))
            else:
                await trader._post_and_open(self.STRATEGY, "BTCUSDT", signal(0))
                trader._entry_after["BTCUSDT"] = five
            o, h, l, c = candle["ohlc"]
            await trader._on_candle(
                "BTCUSDT", "5m",
                {"time": five + candle.get("after", timedelta(0)), "open": o, "high": h, "low": l, "close": c, "volume": 1},
                is_newest=False,
            )
            return await trader.state.has_open_trade("BTCUSDT")

        with patch.object(base_trader, "post_signal", AsyncMock(return_value={"id": "sig"})) as post, \
             patch.object(base_trader, "record_outcome", AsyncMock()) as record:
            still_open = asyncio.run(run())
        return still_open, post, record

    def test_signal_carries_what_the_api_needs(self):
        still_open, post, record = self.open_and_feed({"ohlc": FLAT})
        body = post.call_args.args[0]
        self.assertEqual((body["direction"], body["status"], body["type"]), ("long", "Executed", "paper"))
        self.assertTrue(still_open)
        record.assert_not_called()

    def test_stop_first_with_costs(self):
        still_open, _, record = self.open_and_feed({"ohlc": (100, 135, 85, 120)})
        result = record.call_args.args[1]
        self.assertFalse(still_open)
        self.assertEqual((result["outcome"], result["close_price"]), ("loss", 90.0))
        self.assertLess(result["actual_rr"], -1.0)

    def test_expiry_records_the_real_result(self):
        _, _, record = self.open_and_feed({"ohlc": (100, 111, 99, 110), "after": HOUR})
        result = record.call_args.args[1]
        self.assertEqual((result["outcome"], result["close_price"]), ("win", 110.0))
        self.assertTrue(0.9 < result["actual_rr"] < 1.0)

    def test_open_trade_survives_a_restart(self):
        still_open, _, record = self.open_and_feed({"ohlc": (100, 131, 99, 130)}, restored=True)
        self.assertFalse(still_open)
        self.assertEqual(record.call_args.args[1]["outcome"], "win")


if __name__ == "__main__":
    unittest.main()
