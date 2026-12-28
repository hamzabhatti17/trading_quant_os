"""
Tests for the key_level rule. No network and no database.

Run from the repo root with:
    python -m unittest apps.quant.tests.test_key_levels
"""

from __future__ import annotations

import json
import unittest
from pathlib import Path

import numpy as np
import pandas as pd
from pydantic import ValidationError

from apps.quant.strategies.live_eval import evaluate_latest_bar
from apps.quant.strategies.rule_evaluator import BOOK_KEY, EVAL_BARS, evaluate_rules
from apps.quant.strategies.rules_schema import StrategyRulesJSON

AGG = {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
FLAT = (100.0, 101.0, 99.0, 100.0)


def frame(rows: list[tuple], freq: str, start: str = "2026-01-01") -> pd.DataFrame:
    index = pd.date_range(start, periods=len(rows), freq=freq, tz="UTC")
    df = pd.DataFrame(rows, columns=["open", "high", "low", "close"], index=index, dtype=float)
    df["volume"] = 1.0
    return df


def rules(event: str, direction: str, tf: str = "1d", signal: str = "15m", extra=(), **level) -> StrategyRulesJSON:
    return StrategyRulesJSON.model_validate({
        "timeframes": {"signal_tf": signal, "ltf": signal, "mtf": tf, "htf": tf},
        "entry": {"direction": direction},
        "tp": {"rr_target": 2},
        "ltf_conditions": [
            {"type": "key_level", "event": event, "direction": direction, "timeframe": tf, **level}, *extra,
        ],
    })


def fired(df_map: dict, r: StrategyRulesJSON) -> list[pd.Timestamp]:
    return [pd.Timestamp(c.signal_time) for c in evaluate_rules(df_map, r, "BTCUSDT", 1.0)]


def random_walk(n: int = 1600, seed: int = 3) -> dict[str, pd.DataFrame]:
    rng = np.random.default_rng(seed)
    close = 100 * np.exp(np.cumsum(rng.normal(0, 0.004, n)))
    open_ = np.r_[100, close[:-1]]
    high = np.maximum(open_, close) * (1 + rng.exponential(0.002, n))
    low = np.minimum(open_, close) * (1 - rng.exponential(0.002, n))
    m15 = frame(list(zip(open_, high, low, close)), "15min")
    return {"15m": m15, "4h": m15.resample("4h").agg(AGG), "1d": m15.resample("1D").agg(AGG)}


def expected(df_map: dict, tf: str, lookback: int, within: int, event: str, direction: str) -> list[pd.Timestamp]:
    """The rule written a second time, as plain loops over calendar time."""
    df, big = df_map["15m"], df_map[tf]
    length = pd.Timedelta(tf)
    s = 1 if direction == "long" else -1
    use_high = (event != "sweep") == (s == 1)

    def level(t):
        closed = big[big.index + length <= t].tail(lookback)
        if len(closed) < lookback:
            return None
        return closed["high"].max() if use_high else closed["low"].min()

    lv = [level(t) for t in df.index]
    o, c = df["open"].tolist(), df["close"].tolist()
    wick = (df["low"] if s == 1 else df["high"]).tolist()

    def beyond(a, b):
        return (a - b) * s > 0

    crossed = [
        k > 0 and lv[k] is not None and beyond(c[k], lv[k]) and not beyond(c[k - 1], lv[k]) for k in range(len(df))
    ]
    out = []
    for i in range(50, len(df) - 1):
        if lv[i] is None:
            continue
        back = beyond(c[i], lv[i])
        if event == "break":
            ok = crossed[i]
        elif event == "sweep":
            ok = back and beyond(lv[i], wick[i])
        else:
            ok = back and not beyond(wick[i], lv[i]) and beyond(c[i], o[i]) and any(crossed[max(1, i - within):i])
        if ok:
            out.append(df.index[i])
    return out


class KeyLevelTest(unittest.TestCase):
    def test_matches_a_second_implementation(self):
        data = random_walk()
        for tf, lookback in (("1d", 1), ("1d", 3), ("4h", 6)):
            for event in ("break", "retest", "sweep"):
                for direction in ("long", "short"):
                    with self.subTest(tf=tf, lookback=lookback, event=event, direction=direction):
                        want = expected(data, tf, lookback, 16, event, direction)
                        self.assertGreater(len(want), 2)
                        self.assertEqual(fired(data, rules(event, direction, tf, lookback=lookback)), want)

    def test_previous_day_does_not_contain_the_signal_candle(self):
        # Day 1 trades 99-101. The last candle of day 2 breaks 101; day 2's own
        # high closes together with it and must not be the level.
        rows = [FLAT] * (4 * 24 * 2 - 1) + [(100, 103, 100, 102)] + [FLAT] * 2
        m15 = frame(rows, "15min")
        data = {"15m": m15, "1d": m15.resample("1D").agg(AGG)}
        self.assertEqual(fired(data, rules("break", "long")), [m15.index[4 * 24 * 2 - 1]])

    def test_later_candles_change_nothing(self):
        data = random_walk()
        cut = data["15m"].index[1100]
        changed = data["15m"].copy()
        changed.loc[changed.index > cut, ["open", "high", "low", "close"]] *= 1.5
        after = {"15m": changed, "4h": changed.resample("4h").agg(AGG), "1d": changed.resample("1D").agg(AGG)}
        for event in ("break", "retest", "sweep"):
            r = rules(event, "long", "4h", lookback=6)
            before = [t for t in fired(data, r) if t <= cut]
            self.assertTrue(before)
            self.assertEqual([t for t in fired(after, r) if t <= cut], before)

    def test_live_scan_finds_the_same_signals(self):
        data = random_walk()
        for event in ("break", "retest", "sweep"):
            r = rules(event, "long", "4h", lookback=6)
            signals = set(fired(data, r))
            bars = [t for t in data["15m"].index[1000:1500]]
            wanted = [t for t in bars if t in signals]
            quiet = [t for t in bars if t not in signals][:15]
            self.assertTrue(wanted)
            for t in wanted + quiet:
                closed = t + pd.Timedelta("15min")
                live = {
                    tf: df[df.index + pd.Timedelta(tf.replace("m", "min")) <= closed].tail(EVAL_BARS)
                    for tf, df in data.items()
                }
                self.assertEqual(evaluate_latest_bar(live, r, "BTCUSDT", 1.0) is not None, t in signals, (event, t))

    def test_missing_level_candles_mean_no_signal(self):
        data = random_walk(800)
        self.assertEqual(fired({"15m": data["15m"]}, rules("break", "long")), [])
        self.assertEqual(fired(data, rules("break", "long", lookback=200)), [])

    def test_level_below_the_signal_timeframe_is_refused(self):
        with self.assertRaises(ValidationError):
            rules("break", "long", tf="5m", signal="1h")

    def test_examples_are_valid(self):
        folder = Path(__file__).parents[1] / "strategies" / "examples"
        files = sorted(folder.glob("level_*.json"))
        self.assertEqual(len(files), 2)
        for f in files:
            StrategyRulesJSON.model_validate(json.loads(f.read_text(encoding="utf-8")))

    def test_combines_with_the_order_book(self):
        rows = [FLAT] * (4 * 24 * 2 - 1) + [(100, 103, 100, 102)] + [FLAT] * 2
        m15 = frame(rows, "15min")
        r = rules("break", "long", extra=[
            {"type": "book_imbalance", "direction": "long", "min_ratio": 0.2, "minutes": 5},
            {"type": "max_spread", "max_pct": 0.0002, "minutes": 5},
        ])
        minutes = pd.date_range(m15.index[0], m15.index[-1], freq="1min")
        for bids, count in ((3.0, 1), (1.0, 0)):
            book = pd.DataFrame({
                "spread_pct": 0.0001, "bid_depth": bids, "ask_depth": 1.0, "bid_depth_1pct": 1.0, "ask_depth_1pct": 1.0,
            }, index=minutes)
            data = {"15m": m15, "1d": m15.resample("1D").agg(AGG), BOOK_KEY: book}
            self.assertEqual(len(fired(data, r)), count)
        del data[BOOK_KEY]
        self.assertEqual(fired(data, r), [])


if __name__ == "__main__":
    unittest.main()
