"""Is a result good, and could it be luck?"""

from __future__ import annotations

from statistics import NormalDist

import numpy as np
import pandas as pd

_NORMAL = NormalDist()
_EULER = 0.5772156649015329


def sharpe(returns: pd.Series) -> float:
    """A year's return divided by its volatility."""
    deviation = returns.std()
    return float(returns.mean() / deviation * 365**0.5) if deviation > 0 else 0.0


def max_drawdown(returns: pd.Series) -> float:
    equity = np.concatenate([[1.0], (1 + returns).cumprod()])
    return float((1 - equity / np.maximum.accumulate(equity)).max())


def chance_of_no_edge(returns: pd.Series, block: int = 20, draws: int = 5000, seed: int = 7) -> float:
    """Share of block-bootstrap histories whose Sharpe is 0 or less."""
    values = returns.values
    rng = np.random.default_rng(seed)
    starts = rng.integers(0, len(values), (draws, len(values) // block + 1))
    mean = np.array([values[(s[:, None] + np.arange(block)).ravel()[:len(values)] % len(values)].mean() for s in starts])
    return float((mean <= 0).mean())


def deflated_sharpe(returns: pd.Series, tried: list[float]) -> float:
    """
    Probability that the true Sharpe is above 0 after picking the best of *tried* (yearly Sharpes of all variants).
    Bailey and Lopez de Prado (2014).
    """
    daily = returns.mean() / returns.std()
    count = len(tried)
    spread = np.std(np.array(tried) / 365**0.5, ddof=1)
    luck = spread * ((1 - _EULER) * _NORMAL.inv_cdf(1 - 1 / count) + _EULER * _NORMAL.inv_cdf(1 - 1 / (count * np.e)))
    return probabilistic_sharpe(daily, luck, len(returns), float(returns.skew()), float(returns.kurt()) + 3)


def probabilistic_sharpe(daily: float, benchmark: float, days: int, skew: float, kurtosis: float) -> float:
    error = (1 - skew * daily + (kurtosis - 1) / 4 * daily**2) ** 0.5
    return _NORMAL.cdf((daily - benchmark) * (days - 1) ** 0.5 / error)
