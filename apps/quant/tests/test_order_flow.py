"""
Tests for the order book, its recorder and the order flow rules.
No network and no database.

Run from the repo root with:
    python -m unittest apps.quant.tests.test_order_flow
"""

from __future__ import annotations

import asyncio
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

import numpy as np
import pandas as pd

from apps.quant.data import order_flow_stream as ofs
from apps.quant.data.order_book import OrderBook, nice_step
from apps.quant.data.order_flow_stream import OrderFlowStream, PairRecorder
from apps.quant.engines import backtester
from apps.quant.engines.backtester import _first_usable_time, _parse_rules
from apps.quant.strategies.live_eval import evaluate_latest_bar
from apps.quant.strategies.rule_evaluator import BOOK_KEY, evaluate_rules

T0 = 1_800_000_000          # on a whole minute


def snapshot(last_id: int = 100, reach: float = 2.0) -> dict:
    """Mid 100, spread 0.02, one coin on every 0.01 from 99.99 / 100.01 outwards."""
    n = int(reach * 100)
    return {
        "lastUpdateId": last_id,
        "bids": [[f"{100 - i / 100:.2f}", "1"] for i in range(1, n + 1)],
        "asks": [[f"{100 + i / 100:.2f}", "1"] for i in range(1, n + 1)],
    }


def depth(first: int, last: int, second: int = T0, bids=(), asks=()) -> dict:
    return {"e": "depthUpdate", "E": second * 1000 + 500, "s": "BTCUSDT",
            "U": first, "u": last, "b": list(bids), "a": list(asks)}


def trade(second: int, size: str, seller_aggressive: bool) -> dict:
    return {"e": "aggTrade", "E": second * 1000 + 400, "T": second * 1000 + 390, "s": "BTCUSDT",
            "q": size, "p": "100", "m": seller_aggressive}


def loaded_book() -> OrderBook:
    b = OrderBook()
    b.load(snapshot())
    return b


class OrderBookTest(unittest.TestCase):
    def test_summary(self):
        s = loaded_book().summary()
        self.assertAlmostEqual(s.mid, 100)
        self.assertAlmostEqual(s.spread_pct, 0.0002)
        self.assertAlmostEqual(s.bid_depth, 10)          # 99.99 … 99.90
        self.assertAlmostEqual(s.ask_depth, 10)
        self.assertAlmostEqual(s.bid_depth_1pct, 100)
        self.assertIsNone(s.bid_wall_price)              # every zone is alike

    def test_updates_change_and_remove_levels(self):
        b = loaded_book()
        self.assertTrue(b.apply(depth(101, 103, bids=[["99.99", "0"], ["99.98", "7"]])))
        self.assertEqual(b.best, (99.98, 100.01))
        self.assertEqual(b.bids[99.98], 7)

    def test_old_update_is_skipped_and_lost_update_is_noticed(self):
        b = loaded_book()
        self.assertTrue(b.apply(depth(90, 100, bids=[["99.99", "0"]])))
        self.assertEqual(b.best[0], 99.99)
        self.assertTrue(b.apply(depth(95, 105)))         # the first one may overlap the snapshot
        self.assertFalse(b.apply(depth(107, 108)))       # 106 never came

    def test_crossed_book_is_broken(self):
        self.assertFalse(loaded_book().apply(depth(101, 101, bids=[["100.05", "1"]])))

    def test_wall(self):
        b = loaded_book()
        b.apply(depth(101, 101, asks=[["100.50", "80"]]))
        s = b.summary()
        self.assertAlmostEqual(s.ask_wall_price, 100.50)
        self.assertGreaterEqual(s.ask_wall_size, 80)
        self.assertIsNone(s.bid_wall_price)

    def test_shallow_snapshot_leaves_wide_depth_unknown(self):
        b = OrderBook()
        b.load(snapshot(reach=0.5))
        s = b.summary()
        self.assertIsNone(s.bid_depth_1pct)
        self.assertAlmostEqual(s.bid_depth, 10)

    def test_view_groups_away_from_the_spread(self):
        v = loaded_book().view(0.05, 3)
        self.assertEqual([p for p, _ in v["bids"]], [99.95, 99.90, 99.85])
        self.assertEqual([p for p, _ in v["asks"]], [100.05, 100.10, 100.15])
        self.assertEqual([q for _, q in v["bids"]], [5, 5, 5])
        self.assertAlmostEqual(v["depth_bids"][-1][1], 100)
        totals = [t for _, t in v["depth_asks"]]
        self.assertEqual(totals, sorted(totals))

    def test_steps(self):
        self.assertEqual([nice_step(x) for x in (0.9, 1, 1.1, 18, 60, 0.012)], [1, 1, 2, 20, 100, 0.02])
        self.assertEqual(loaded_book().steps(), [0.01, 0.02, 0.1, 0.2])
        self.assertEqual(loaded_book().usual_step(), 0.01)


class RecorderTest(unittest.TestCase):
    def ready(self) -> PairRecorder:
        r = PairRecorder("BTCUSDT")
        r.on_depth(depth(99, 101, T0 - 1))
        self.assertTrue(r.load_book(snapshot()))
        return r

    def test_rows_by_exchange_second(self):
        r = self.ready()
        r.on_depth(depth(102, 102, T0))
        r.on_trade(trade(T0, "2", False))
        r.on_trade(trade(T0, "0.5", True))
        self.assertEqual(r.take_rows(), [])              # not finished yet
        r.on_depth(depth(103, 103, T0 + 1))
        r.on_depth(depth(104, 104, T0 + 2))
        (row,) = r.take_rows()
        self.assertEqual(row["time"].timestamp(), T0)
        self.assertEqual((row["buy_volume"], row["sell_volume"], row["trades"]), (2, 0.5, 2))
        self.assertAlmostEqual(row["mid"], 100)
        self.assertEqual(r.take_rows(), [])

    def test_late_trade_still_counts(self):
        r = self.ready()
        r.on_depth(depth(102, 102, T0))
        r.on_depth(depth(103, 103, T0 + 1))
        r.on_trade(trade(T0, "3", False) | {"E": (T0 + 1) * 1000})
        r.on_depth(depth(104, 104, T0 + 2))
        self.assertEqual(r.take_rows()[0]["buy_volume"], 3)

    def test_first_partial_second_is_not_recorded(self):
        r = PairRecorder("BTCUSDT")
        r.on_trade(trade(T0, "9", False))
        r.on_trade(trade(T0 + 1, "1", False))
        r.on_trade(trade(T0 + 3, "1", False))
        self.assertEqual([x["buy_volume"] for x in r.take_rows()], [1])

    def test_unknown_book_is_empty_not_invented(self):
        r = self.ready()
        r.on_depth(depth(102, 102, T0))
        for s in range(1, 8):
            r.on_trade(trade(T0 + s, "1", False))
        mids = [x["mid"] for x in r.take_rows()]
        self.assertEqual([m is not None for m in mids], [True, True, True, False, False, False])

    def test_outage_leaves_a_hole(self):
        r = self.ready()
        r.on_depth(depth(102, 102, T0))
        r.on_depth(depth(103, 103, T0 + 100))
        r.on_depth(depth(104, 104, T0 + 103))
        self.assertEqual([x["time"].timestamp() - T0 for x in r.take_rows()], [101])

    def test_lost_update_drops_the_book_and_reload_joins_up(self):
        r = self.ready()
        self.assertFalse(r.on_depth(depth(105, 105, T0)))
        self.assertIsNone(r.book)
        r.on_depth(depth(106, 106, T0 + 1))
        self.assertFalse(r.load_book(snapshot(last_id=100)))     # snapshot older than the updates
        self.assertTrue(r.load_book(snapshot(last_id=105)))


class PairsTest(unittest.TestCase):
    def test_all_is_every_tradable_binance_pair(self):
        pairs = ofs.recorded_pairs("all")
        self.assertIn("DOGEUSDT", pairs)
        self.assertIn("PAXGUSDT", pairs)
        self.assertGreater(len(pairs), 3)

    def test_list_keeps_only_tradable_pairs(self):
        self.assertEqual(ofs.recorded_pairs(" BTCUSDT, EURUSD,XAUUSD ,ETHUSDT,NOPE"), ["BTCUSDT", "ETHUSDT"])

    def test_waiting_rows_grow_with_the_pairs(self):
        with mock.patch.dict("os.environ", {"ORDER_FLOW_PAIRS": "BTCUSDT,ETHUSDT,DOGEUSDT"}):
            self.assertEqual(OrderFlowStream()._rows.maxlen, ofs.MAX_WAITING_SECONDS * 3)


class SavingTest(unittest.TestCase):
    def stream(self) -> OrderFlowStream:
        s = OrderFlowStream()
        s.pairs = ["BTCUSDT"]
        return s

    def row(self, second: int) -> dict:
        return {"pair": "BTCUSDT", "time": datetime.fromtimestamp(T0 + second, tz=timezone.utc)}

    def test_failed_save_keeps_rows_and_minutes_are_rolled(self):
        s = self.stream()
        s._rows.extend(self.row(i) for i in range(60))
        save, roll = mock.AsyncMock(side_effect=RuntimeError("down")), mock.AsyncMock()
        with mock.patch.multiple(ofs.store, save_seconds=save, roll_minutes=roll):
            with self.assertRaises(RuntimeError):
                asyncio.run(s._save())
            self.assertEqual(len(s._rows), 60)
            save.side_effect = None
            asyncio.run(s._save())
            self.assertEqual(len(s._rows), 0)
            until = datetime.fromtimestamp(T0 + 60, tz=timezone.utc)
            self.assertEqual(roll.call_args.args[1:], (until - timedelta(days=1), until))

            s._rows.append(self.row(60))
            asyncio.run(s._save())
            self.assertEqual(roll.call_count, 1)                 # no new full minute
            s._rows.append(self.row(119))
            asyncio.run(s._save())
            self.assertEqual(roll.call_args.args[2], until + timedelta(minutes=1))
            self.assertLessEqual(roll.call_args.args[1], until - timedelta(minutes=1))

    def test_row_added_while_saving_is_kept(self):
        s = self.stream()
        s._rows.append(self.row(0))

        async def save(_rows):
            s._rows.append(self.row(1))

        with mock.patch.multiple(ofs.store, save_seconds=save, roll_minutes=mock.AsyncMock()):
            asyncio.run(s._save())
        self.assertEqual([r["time"].second for r in s._rows], [1])


# ── Rules ─────────────────────────────────────────────────────────────────────

BARS = 80


def candles() -> pd.DataFrame:
    index = pd.date_range("2026-01-01", periods=BARS, freq="15min", tz="UTC", name="time")
    close = 100 + np.arange(BARS) * 0.1
    return pd.DataFrame({
        "open": close - 0.05, "high": close + 0.2, "low": close - 0.2, "close": close,
        "volume": 10.0, "taker_buy_volume": 5.0,
    }, index=index)


def flat_book(df: pd.DataFrame) -> pd.DataFrame:
    index = pd.date_range(df.index[0], df.index[-1] + pd.Timedelta(minutes=14), freq="1min", name="time")
    return pd.DataFrame({"spread_pct": 0.001, "bid_depth": 1.0, "ask_depth": 1.0,
                         "bid_depth_1pct": 1.0, "ask_depth_1pct": 1.0}, index=index)


def rules(**extra):
    return _parse_rules({
        "timeframes": {"signal_tf": "15m", "htf": "15m", "mtf": "15m", "ltf": "15m"},
        "entry": {"direction": "long"}, "tp": {"rr_target": 3}, **extra,
    })


def delta(direction: str, min_ratio: float, lookback: int = 1) -> dict:
    return {"type": "volume_delta", "direction": direction, "min_ratio": min_ratio,
            "lookback": lookback, "timeframe": "15m"}


def fired(df_map: dict, r) -> list[int]:
    return [c.candle_index for c in evaluate_rules(df_map, r, "BTCUSDT", 1.0)]


class RulesTest(unittest.TestCase):
    def test_volume_delta(self):
        df = candles()
        df.iloc[60, df.columns.get_loc("taker_buy_volume")] = 8.0       # +0.6
        df.iloc[65, df.columns.get_loc("taker_buy_volume")] = 1.0       # -0.8
        self.assertEqual(fired({"15m": df}, rules(ltf_conditions=[delta("long", 0.5)])), [60])
        self.assertEqual(fired({"15m": df}, rules(mtf_conditions=[delta("short", 0.5)])), [65])
        self.assertEqual(fired({"15m": df}, rules(ltf_conditions=[delta("long", 0.3, 2)])), [60, 61])

    def test_volume_delta_without_data_blocks(self):
        r = rules(ltf_conditions=[delta("long", 0)])
        df = candles()
        self.assertTrue(fired({"15m": df}, r))
        self.assertEqual(fired({"15m": df.drop(columns="taker_buy_volume")}, r), [])
        with self.assertRaisesRegex(ValueError, "without buy volume"):
            _first_usable_time({"15m": df.assign(taker_buy_volume=np.nan)}, r)
        late = df.copy()
        late.iloc[:55, late.columns.get_loc("taker_buy_volume")] = np.nan
        self.assertEqual(_first_usable_time({"15m": late}, r), late.index[56])

    def test_book_uses_the_minutes_before_the_close_and_nothing_later(self):
        df = candles()
        r = rules(ltf_conditions=[{"type": "book_imbalance", "direction": "long", "min_ratio": 0.75}])
        closed = df.index[60] + pd.Timedelta(minutes=15)

        book = flat_book(df)
        book.loc[closed - pd.Timedelta(minutes=5):closed - pd.Timedelta(minutes=1), "bid_depth"] = 9.0
        self.assertEqual(fired({"15m": df, BOOK_KEY: book}, r), [60])

        book = flat_book(df)
        book.loc[closed:closed + pd.Timedelta(minutes=4), "bid_depth"] = 9.0     # only after the close
        self.assertEqual(fired({"15m": df, BOOK_KEY: book}, r), [])

    def test_max_spread_both_ways_of_writing_it(self):
        df = candles()
        book = flat_book(df)
        closed = df.index[60] + pd.Timedelta(minutes=15)
        book.loc[closed - pd.Timedelta(minutes=5):closed - pd.Timedelta(minutes=1), "spread_pct"] = 0.0001
        for extra in ({"max_spread_pct": 0.0002},
                      {"ltf_conditions": [{"type": "max_spread", "max_pct": 0.0002}]}):
            self.assertEqual(fired({"15m": df, BOOK_KEY: book}, rules(**extra)), [60])
            self.assertEqual(fired({"15m": df}, rules(**extra)), [])             # no book, no trade

    def test_too_few_recorded_minutes_block(self):
        df = candles()
        r = rules(max_spread_pct=0.01)
        closed = df.index[60] + pd.Timedelta(minutes=15)
        window = flat_book(df).loc[closed - pd.Timedelta(minutes=5):closed - pd.Timedelta(minutes=1)]
        self.assertEqual(fired({"15m": df, BOOK_KEY: window.iloc[:3]}, r), [60])
        self.assertEqual(fired({"15m": df, BOOK_KEY: window.iloc[:2]}, r), [])

    def test_live_and_backtest_agree(self):
        df = candles()
        book = flat_book(df)
        r = rules(max_spread_pct=0.01, ltf_conditions=[delta("long", 0)])
        live = {"15m": df.iloc[:71], BOOK_KEY: book.loc[:df.index[70] + pd.Timedelta(minutes=14)]}
        cand = evaluate_latest_bar(live, r, "BTCUSDT", 1.0)
        self.assertIsNotNone(cand)
        tested = [c for c in evaluate_rules({"15m": df, BOOK_KEY: book}, r, "BTCUSDT", 1.0) if c.candle_index == 70]
        self.assertEqual((cand.entry_price, cand.sl_price), (tested[0].entry_price, tested[0].sl_price))

    def test_backtest_without_a_recorded_book_says_so(self):
        df = candles()
        snap = backtester.StrategySnapshot("id", "n", rules(max_spread_pct=0.001).model_dump(mode="json"),
                                           1.0, 60, 0.4, 1.2, 0.2)
        for since, text in ((datetime(2026, 12, 28, tzinfo=timezone.utc), "only since 2026-12-28"),
                            (None, "not recorded")):
            with mock.patch.multiple(backtester, get_ohlcv=mock.AsyncMock(return_value=df),
                                     load_minutes=mock.AsyncMock(return_value=flat_book(df).iloc[:0]),
                                     recording_started=mock.AsyncMock(return_value=since)):
                with self.assertRaisesRegex(ValueError, text):
                    asyncio.run(backtester.run_backtest(snap, "BTCUSDT", "2026-01-01", "2026-01-02"))


if __name__ == "__main__":
    unittest.main()
