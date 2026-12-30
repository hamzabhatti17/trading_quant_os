"""Follows target weights through time: fills, fees, funding, delistings."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from apps.quant.portfolio.data import Market

COST_PER_SIDE = 0.0010
CAPITAL = 10_000.0
MIN_ORDER = 50.0


@dataclass(frozen=True)
class Result:
    returns: pd.Series       # daily, after all costs, dated by the day the profit was made
    by_coin: pd.Series       # sum of each coin's daily returns, after costs
    price: float             # average a year, as fractions of the capital
    funding: float
    costs: float
    turnover: float
    gross: float             # average size of all positions


def simulate(
    market: Market, targets: pd.DataFrame, start: str, *,
    cost: float = COST_PER_SIDE, late_days: int = 0, min_order: float = MIN_ORDER,
) -> Result:
    """
    The weights of row t are filled at ``market.fill`` of row t and held until the fill of row t+1.
    Orders under *min_order* on *CAPITAL* are left out, except to close or turn a position.
    """
    wanted = targets.shift(late_days).fillna(0).values
    fill = market.fill.values
    paid = market.funding.fillna(0).values
    first = market.close.index.get_loc(pd.Timestamp(start))

    held = np.zeros(wanted.shape[1])
    returns, by_coin = [], np.zeros(wanted.shape[1])
    totals = np.zeros(5)
    for day in range(first, len(wanted) - 1):
        goal = np.where(np.isnan(fill[day]), 0.0, wanted[day])
        small = (np.abs(goal - held) * CAPITAL < min_order) & (goal * held > 0)
        goal = np.where(small & ~np.isnan(fill[day]), held, goal)
        traded = np.abs(goal - held)

        move = np.nan_to_num(fill[day + 1] / fill[day] - 1)
        price, funding, costs = goal * move, -goal * paid[day + 1], -traded * cost
        coin = price + funding + costs
        total = coin.sum()
        by_coin += coin
        returns.append(total)
        totals += price.sum(), funding.sum(), costs.sum(), traded.sum(), np.abs(goal).sum()
        held = goal * (1 + move) / (1 + total)

    years = len(returns) / 365
    price, funding, costs, turnover = totals[:4] / years
    return Result(
        pd.Series(returns, market.close.index[first + 1:]), pd.Series(by_coin, targets.columns),
        price, funding, costs, turnover, totals[4] / len(returns),
    )
