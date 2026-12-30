import os
import unittest
from datetime import datetime, timezone
from unittest import mock

for name, value in (("DATABASE_URL", "postgresql://x@localhost/x"), ("REDIS_URL", "redis://localhost"), ("INTERNAL_API_KEY", "x")):
    os.environ.setdefault(name, value)

from apps.quant.portfolio import paper  # noqa: E402
from apps.quant.portfolio.paper import FEE, Book, rebalance  # noqa: E402


def book(mid, spread=0.0, step=0.0) -> Book:
    return Book(mid, ((mid - spread, 1e9),), ((mid + spread, 1e9),), step)


class Rebalance(unittest.TestCase):
    def test_first_day(self):
        result = rebalance(10_000, {}, {"A": 0.5, "B": -0.3}, {"A": book(100, 0.1), "B": book(10)}, {})
        self.assertEqual({c: p["qty"] for c, p in result["positions"].items()}, {"A": 50, "B": -300})
        # A: 50 x 0.1 slippage and 0.05% of 50 x 100.1. B: only the fee.
        costs = 5 + 50 * 100.1 * FEE + 3000 * FEE
        self.assertAlmostEqual(result["costs"], costs)
        self.assertAlmostEqual(result["equity"], 10_000 - costs)
        self.assertAlmostEqual(result["turnover"], 8_000)

    def test_profit_and_funding_since_the_last_run(self):
        held = {"A": {"qty": 50, "price": 100, "pnl": 7}, "B": {"qty": -300, "price": 10, "pnl": 0}}
        result = rebalance(10_000, held, {"A": 5500 / 10_803, "B": -2700 / 10_803}, {"A": book(110), "B": book(9)}, {"A": -2, "B": 5})
        self.assertAlmostEqual(result["price_pnl"], 500 + 300)
        self.assertEqual((result["funding_pnl"], result["costs"], result["trades"]), (3, 0, []))
        self.assertAlmostEqual(result["equity"], 10_803)
        self.assertAlmostEqual(result["positions"]["A"]["pnl"], 7 + 500 - 2)
        self.assertEqual(result["positions"]["A"]["price"], 110)

    def test_equity_is_the_sum_of_its_parts_over_many_days(self):
        import random
        rng, equity, positions, parts, prices = random.Random(1), 10_000.0, {}, 0.0, {c: 100.0 for c in "ABCDE"}
        for _ in range(200):
            prices = {c: p * rng.uniform(0.9, 1.1) for c, p in prices.items()}
            weights = {c: rng.uniform(-0.3, 0.3) for c in prices}
            result = rebalance(equity, positions, weights, {c: book(p, p * 1e-4, 0.01) for c, p in prices.items()}, {c: rng.uniform(-1, 1) for c in positions})
            parts += result["price_pnl"] + result["funding_pnl"] - result["costs"]
            equity, positions = result["equity"], result["positions"]
            self.assertAlmostEqual(equity, 10_000 + parts, places=6)

    def test_small_orders_steps_and_closing(self):
        held = {"A": {"qty": 1, "price": 100, "pnl": 0}, "C": {"qty": 0.3, "price": 100, "pnl": 0}}
        books = {"A": book(100, step=0.1), "B": book(100, step=0.1), "C": book(100, step=0.1), "D": book(100, step=0.1)}
        result = rebalance(10_000, held, {"A": 0.0144, "B": 0.004, "D": 0.01234}, books, {})
        self.assertEqual({c: p["qty"] for c, p in result["positions"].items()}, {"A": 1, "D": 1.2})
        self.assertEqual([t["coin"] for t in result["trades"]], ["C", "D"])

    def test_kill_switch_only_makes_positions_smaller(self):
        held = {"A": {"qty": 10, "price": 100, "pnl": 0}, "B": {"qty": -10, "price": 100, "pnl": 0}, "C": {"qty": 10, "price": 100, "pnl": 0}}
        books = {c: book(100) for c in "ABCD"}
        result = rebalance(10_000, held, {"A": 0.2, "B": -0.05, "C": -0.1, "D": 0.1}, books, {}, halted=True)
        self.assertEqual({c: p["qty"] for c, p in result["positions"].items()}, {"A": 10, "B": -5})

    def test_turning_around_starts_a_new_result(self):
        result = rebalance(10_000, {"A": {"qty": 10, "price": 90, "pnl": 50}}, {"A": -0.1}, {"A": book(100)}, {})
        self.assertLess(result["positions"]["A"]["pnl"], 0)

    def test_fill_walks_the_book(self):
        deep = Book(100, ((99, 1), (98, 1)), ((101, 1), (102, 1)))
        self.assertEqual((deep.fill(2), deep.fill(-2), deep.fill(4)), (101.5, 98.5, (101 + 102 * 3) / 4))
        self.assertEqual(Book(50).fill(-3), 50)  # no longer trades: the last price


class WhenToRun(unittest.IsolatedAsyncioTestCase):
    async def due(self, now: datetime, last_day) -> bool:
        """Whether a run gets as far as asking the exchange."""
        class Asked(Exception):
            pass
        last = {"day": last_day, "at": now, "equity": 1.0, "positions": {}} if last_day else None
        with mock.patch.object(paper, "datetime", mock.Mock(now=lambda tz: now)), \
                mock.patch.object(paper, "_load", mock.AsyncMock(return_value=(last, False))), \
                mock.patch.object(paper.Exchange, "coins", mock.AsyncMock(side_effect=Asked)):
            try:
                return await paper.run_if_due()
            except Asked:
                return True

    async def test_once_a_day_after_one(self):
        def at(day, hour):
            return datetime(2027, 1, day, hour, 1, tzinfo=timezone.utc)
        self.assertFalse(await self.due(at(5, 0), at(4, 1).date()))
        self.assertTrue(await self.due(at(5, 1), at(4, 1).date()))
        self.assertFalse(await self.due(at(5, 1), at(5, 1).date()))
        self.assertTrue(await self.due(at(5, 20), at(2, 1).date()))
        self.assertTrue(await self.due(at(5, 9), None))


if __name__ == "__main__":
    unittest.main()
