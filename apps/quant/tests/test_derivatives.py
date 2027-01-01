"""
Tests for the futures recorder (mark price, funding, open interest, liquidations).
No network and no database.

Run from the repo root with:
    python -m unittest apps.quant.tests.test_derivatives
"""

from __future__ import annotations

import asyncio
import unittest
from datetime import datetime, timezone
from unittest import mock

from apps.quant.data import derivatives_stream as ds
from apps.quant.data.derivatives_stream import DerivativesStream, PairMinutes

T0 = 1_798_000_000_000 // 60_000 * 60_000   # start of a minute, in ms


def mark(ms: int, price: float = 100.0, rate: str = "0.0001") -> dict:
    return {"e": "markPriceUpdate", "E": ms, "s": "BTCUSDT", "p": str(price), "i": str(price - 0.1),
            "P": str(price), "r": rate, "T": T0 + 8 * 3_600_000}


def forced(ms: int, side: str, qty: float, price: float) -> dict:
    return {"e": "forceOrder", "E": ms + 5, "o": {
        "s": "BTCUSDT", "S": side, "o": "LIMIT", "f": "IOC", "q": str(qty), "p": str(price * 0.99),
        "ap": str(price), "X": "FILLED", "l": str(qty), "z": str(qty), "T": ms}}


class PairMinutesTest(unittest.TestCase):
    def test_one_row_per_minute_with_the_last_values(self):
        book = PairMinutes("BTCUSDT")
        for second in range(60):
            book.on_mark(mark(T0 + second * 1000, price=100 + second))
        book.on_mark(mark(T0 + 60_000, price=200))
        rows = book.take(T0 + 60_000 + ds.SETTLE_MS)
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(row["time"], datetime.fromtimestamp(T0 / 1000, tz=timezone.utc))
        self.assertEqual(row["mark_price"], 159)
        self.assertEqual(row["mark_seconds"], 60)
        self.assertAlmostEqual(row["funding_rate"], 0.0001)

    def test_minute_waits_for_late_events(self):
        book = PairMinutes("BTCUSDT")
        book.on_mark(mark(T0 + 1000))
        self.assertEqual(book.take(T0 + 60_000 + ds.SETTLE_MS - 1), [])
        self.assertEqual(len(book.take(T0 + 60_000 + ds.SETTLE_MS)), 1)

    def test_broken_connection_writes_the_part_seen(self):
        book = PairMinutes("BTCUSDT")
        for second in range(10):
            book.on_mark(mark(T0 + second * 1000))
        rows = book.take(T0 + 10_000, everything=True)
        self.assertEqual([r["mark_seconds"] for r in rows], [10])

    def test_liquidation_sides(self):
        book = PairMinutes("BTCUSDT")
        long_row = book.on_liquidation(forced(T0 + 1000, "SELL", 2, 100)["o"])
        short_row = book.on_liquidation(forced(T0 + 2000, "BUY", 1, 101)["o"])
        self.assertEqual((long_row["side"], long_row["usd"]), ("long", 200))
        self.assertEqual((short_row["side"], short_row["usd"]), ("short", 101))
        row = book.take(T0 + 120_000)[0]
        self.assertEqual((row["liq_long_usd"], row["liq_short_usd"], row["liq_count"]), (200, 101, 2))
        self.assertIsNone(row["mark_price"])          # no mark price seen: nothing made up
        self.assertEqual(row["mark_seconds"], 0)

    def test_open_interest_goes_into_its_minute(self):
        book = PairMinutes("BTCUSDT")
        book.on_open_interest(1234.5, T0 + 30_000)
        self.assertEqual(book.take(T0 + 120_000)[0]["open_interest"], 1234.5)

    def test_freshness(self):
        book = PairMinutes("BTCUSDT")
        self.assertFalse(book.fresh(T0))
        book.on_mark(mark(T0))
        self.assertTrue(book.fresh(T0 + ds.MARK_STALE_SECONDS * 1000))
        self.assertFalse(book.fresh(T0 + ds.MARK_STALE_SECONDS * 1000 + 1))


class StreamTest(unittest.TestCase):
    def stream(self) -> DerivativesStream:
        s = DerivativesStream()
        s.pairs = ["BTCUSDT"]
        s.books = {"BTCUSDT": PairMinutes("BTCUSDT")}
        return s

    def test_messages_of_other_coins_are_ignored(self):
        s = self.stream()
        s.receive({"stream": "x", "data": {**mark(T0), "s": "PEPEUSDT"}})
        s.receive({"data": {**forced(T0, "SELL", 1, 1), "o": {**forced(T0, "SELL", 1, 1)["o"], "s": "PEPEUSDT"}}})
        self.assertIsNone(s.books["BTCUSDT"].last_mark_ms)
        self.assertEqual(len(s._liquidations), 0)

    def test_failed_save_keeps_everything(self):
        s = self.stream()
        s.receive({"data": mark(T0)})
        s.receive({"data": forced(T0 + 500, "SELL", 1, 100)})
        s._minutes.extend(s.books["BTCUSDT"].take(T0 + 120_000))
        failing = mock.AsyncMock(side_effect=RuntimeError("down"))
        with mock.patch.multiple(ds.store, save_liquidations=mock.AsyncMock(), save_minutes=failing):
            with self.assertRaises(RuntimeError):
                asyncio.run(s._save())
        self.assertEqual(len(s._minutes), 1)
        saved_minutes, saved_liqs = mock.AsyncMock(), mock.AsyncMock()
        with mock.patch.multiple(ds.store, save_liquidations=saved_liqs, save_minutes=saved_minutes):
            asyncio.run(s._save())
        self.assertEqual(len(s._minutes), 0)
        self.assertEqual(len(saved_minutes.call_args.args[0]), 1)

    def test_pairs_without_a_perpetual_are_left_out(self):
        s = DerivativesStream()
        s.wanted = ["BTCUSDT", "PAXGUSDT", "DOTUSDT"]
        info = {"symbols": [
            {"symbol": "BTCUSDT", "contractType": "PERPETUAL", "status": "TRADING"},
            {"symbol": "DOTUSDT", "contractType": "PERPETUAL", "status": "SETTLING"},
        ]}
        with mock.patch.object(s, "_get", mock.AsyncMock(return_value=info)):
            asyncio.run(s._find_pairs(mock.Mock()))
        self.assertEqual(s.pairs, ["BTCUSDT"])
        self.assertEqual(s.not_listed, ["PAXGUSDT", "DOTUSDT"])

    def test_funding_history_is_read_in_pages(self):
        s = self.stream()
        page = [{"fundingTime": T0 + i * 28_800_000, "fundingRate": "0.0001", "markPrice": "100"} for i in range(1000)]
        get = mock.AsyncMock(side_effect=[page, page[:3]])
        save = mock.AsyncMock()
        with mock.patch.object(s, "_get", get), mock.patch.multiple(
            ds.store, last_funding=mock.AsyncMock(return_value=None), save_funding=save
        ):
            asyncio.run(s._sync_funding(mock.Mock(), "BTCUSDT"))
        self.assertEqual(get.await_args_list[0].kwargs["startTime"], ds.FUNDING_START_MS)
        self.assertEqual(get.await_args_list[1].kwargs["startTime"], page[-1]["fundingTime"] + 1)
        self.assertEqual(sum(len(c.args[0]) for c in save.await_args_list), 1003)


if __name__ == "__main__":
    unittest.main()
