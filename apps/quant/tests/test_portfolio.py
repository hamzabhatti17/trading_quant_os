import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
import pandas as pd

from apps.quant.portfolio import data
from apps.quant.portfolio.data import Market
from apps.quant.portfolio.engine import simulate
from apps.quant.portfolio.evaluate import max_drawdown, probabilistic_sharpe, sharpe
from apps.quant.portfolio.signals import (
    MAX_GROSS, both_weights, funding_weights, trend_weights, universe,
)


def make(prices, funding=None, volume=None) -> Market:
    prices = np.asarray(prices, dtype=float)
    index = pd.date_range("2024-01-01", periods=len(prices))
    names = [f"C{i}USDT" for i in range(prices.shape[1])]
    frame = lambda v: pd.DataFrame(np.broadcast_to(v, prices.shape).copy(), index, names, dtype=float)
    close = frame(prices)
    return Market(close, frame(1.0 if volume is None else volume), close.copy(), frame(0.0 if funding is None else funding))


def noise(days=500, coins=30, seed=1, drift=0.0) -> Market:
    rng = np.random.default_rng(seed)
    prices = 100 * np.exp(np.cumsum(rng.normal(drift, 0.04, (days, coins)), axis=0))
    return make(prices, rng.normal(0.0001, 0.0005, (days, coins)), rng.uniform(1, 9, (days, coins)))


def same(market: Market, value) -> pd.DataFrame:
    return pd.DataFrame(np.broadcast_to(value, market.close.shape).copy(), market.close.index, market.close.columns, dtype=float)


class Data(unittest.TestCase):
    def test_only_coins(self):
        listed = {"symbols": [{"symbol": "BTCUSDT", "underlyingType": "COIN"}, {"symbol": "SNDKUSDT", "underlyingType": "EQUITY"}]}
        with mock.patch.object(data, "_get", return_value=json.dumps(listed).encode()):
            self.assertIn("SNDKUSDT", data.not_coins())
            self.assertNotIn("BTCUSDT", data.not_coins())

    def test_saved_data_comes_back_the_same(self):
        market = noise(days=20, coins=3)
        with tempfile.TemporaryDirectory() as folder:
            market.save(Path(folder) / "m.npz")
            pd.testing.assert_frame_equal(Market.load(Path(folder) / "m.npz").funding, market.funding, check_freq=False, check_index_type=False)


class Engine(unittest.TestCase):
    def test_profit_costs_and_funding_by_hand(self):
        market = make([[100, 100], [110, 90], [110, 90]], funding=[[9, 9], [0.01, 0.02], [0, 0]])
        result = simulate(market, same(market, [0.5, -0.5]), "2024-01-01", cost=0.001)
        # Price +5% and +5%, the long pays 0.5%, the short receives 1%, 1x bought and sold costs 0.1%.
        self.assertAlmostEqual(result.returns.iloc[0], 0.05 + 0.05 - 0.005 + 0.01 - 0.001)
        self.assertEqual(result.returns.index[0], pd.Timestamp("2024-01-02"))
        # Drifted to 0.55 / 1.104 and -0.45 / 1.104, brought back to 0.5 each.
        traded = abs(0.5 - 0.55 / 1.104) + abs(-0.5 + 0.45 / 1.104)
        big = traded - abs(0.5 - 0.55 / 1.104)  # the first is under $50 and left out
        self.assertAlmostEqual(result.returns.iloc[1], -big * 0.001)

    def test_flat_market_only_costs(self):
        market = make(np.full((10, 1), 50.0))
        result = simulate(market, same(market, 1.0), "2024-01-01", cost=0.001)
        self.assertAlmostEqual(result.returns.sum(), -0.001)

    def test_delisted_coin_loses_to_its_last_price_and_is_closed(self):
        market = make([[100.0], [10.0], [np.nan], [np.nan]])
        result = simulate(market, same(market, 0.5), "2024-01-01", cost=0.0)
        np.testing.assert_allclose(result.returns, [-0.45, 0, 0])

    def test_late_days_use_the_older_decision(self):
        market = make([[100.0], [100.0], [200.0], [200.0]])
        targets = same(market, 0.0)
        targets.iloc[1] = 0.1
        self.assertAlmostEqual(simulate(market, targets, "2024-01-01", cost=0).returns.sum(), 0.1)
        self.assertAlmostEqual(simulate(market, targets, "2024-01-01", cost=0, late_days=1).returns.sum(), 0.0)


    def test_small_orders_are_left_out_except_to_close(self):
        market = make(np.full((4, 1), 50.0))
        targets = same(market, 0.0)
        targets.iloc[0], targets.iloc[1] = 0.004, 0.006
        self.assertAlmostEqual(simulate(market, targets, "2024-01-01", cost=0.001).returns.sum(), -0.006 * 0.001 * 2, places=7)


class Signals(unittest.TestCase):
    def test_the_future_does_not_change_past_weights(self):
        market = noise()
        changed = Market(*(frame.copy() for frame in (market.close, market.volume, market.fill, market.funding)))
        for frame in (changed.close, changed.volume, changed.fill, changed.funding):
            frame.iloc[401:] *= np.random.default_rng(3).uniform(0.2, 5, frame.iloc[401:].shape)
        for weights in (trend_weights, funding_weights, both_weights):
            pd.testing.assert_frame_equal(weights(market).iloc[:401], weights(changed).iloc[:401])
            self.assertFalse(weights(market).iloc[401:].equals(weights(changed).iloc[401:]))

    def test_direction(self):
        rng = np.random.default_rng(5)
        drift = np.where(np.arange(30) < 15, 0.02, -0.02)
        market = make(100 * np.exp(np.cumsum(rng.normal(drift, 0.01, (300, 30)), axis=0)),
                      funding=np.linspace(-0.001, 0.001, 30), volume=np.linspace(1, 2, 30))
        trend = trend_weights(market).iloc[-1]
        self.assertTrue((trend.iloc[10:15] > 0).all() and (trend.iloc[15:] < 0).all())
        self.assertTrue((trend.iloc[:10] == 0).all())  # not among the 20 most traded
        funding = funding_weights(market).iloc[-1]
        self.assertEqual((int((funding.iloc[10:15] > 0).sum()), int((funding.iloc[25:] < 0).sum())), (5, 5))
        self.assertEqual(int((funding != 0).sum()), 10)

    def test_size_limits_and_new_coins(self):
        market = noise()
        market.close.iloc[:400, 0] = np.nan
        market.volume.iloc[:, 0] = 1e9
        self.assertFalse(universe(market, 20).iloc[:518 - 1, 0].any())
        self.assertLessEqual(both_weights(market).abs().sum(axis=1).max(), MAX_GROSS + 1e-9)

    def test_noise_makes_no_money_before_costs(self):
        results = []
        for seed in range(12):
            market = noise(days=900, seed=seed)
            free = Market(market.close, market.volume, market.fill, market.funding * 0)
            results += [sharpe(simulate(free, w(free), "2024-06-01", cost=0).returns) for w in (trend_weights, funding_weights)]
        self.assertLess(abs(np.mean(results)), 0.35)


class Evaluate(unittest.TestCase):
    def test_deflated_sharpe_example_of_the_paper(self):
        # Bailey and Lopez de Prado: yearly Sharpe 2.5 over 1250 days, benchmark 0.1132 a day, skew -3, kurtosis 10.
        self.assertAlmostEqual(probabilistic_sharpe(2.5 / 250**0.5, 0.1132, 1250, -3, 10), 0.90, places=2)

    def test_drawdown(self):
        self.assertAlmostEqual(max_drawdown(pd.Series([-0.1, 0.2, -0.5])), 0.5)
        self.assertAlmostEqual(max_drawdown(pd.Series([-0.1, 0.05])), 0.1)


if __name__ == "__main__":
    unittest.main()
