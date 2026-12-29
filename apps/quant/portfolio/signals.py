"""Target weights of the portfolio strategies: fractions of the capital, negative for short."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from apps.quant.portfolio.data import Market

YEAR = 365
TARGET_VOLATILITY = 0.10
MAX_GROSS = 3.0
MIN_HISTORY = 120
VOLATILITY_DAYS = 30
RISK_DAYS = 60


@dataclass(frozen=True)
class Trend:
    lookbacks: tuple[int, ...] = (20, 60, 120)
    coins: int = 20


@dataclass(frozen=True)
class FundingRank:
    days: int = 7
    share: float = 0.25
    coins: int = 20
    weekday: int = 0


def universe(market: Market, coins: int) -> pd.DataFrame:
    """The most traded coins of each day, from what was known on that day."""
    history = market.close.notna().rolling(MIN_HISTORY).sum() >= MIN_HISTORY
    volume = market.volume.rolling(30).mean().where(history)
    return volume.rank(axis=1, ascending=False, method="first") <= coins


def _inverse_volatility(market: Market) -> pd.DataFrame:
    volatility = market.close.pct_change(fill_method=None).rolling(VOLATILITY_DAYS).std() * YEAR**0.5
    return 1 / volatility.where(volatility > 0)


def scale(raw: pd.DataFrame, market: Market) -> pd.DataFrame:
    """Bring every row to the target volatility, using the coins' joint moves of the last days."""
    returns = market.close.pct_change(fill_method=None).fillna(0).values
    weights = raw.fillna(0).values.copy()
    for day in np.flatnonzero(np.abs(weights).sum(axis=1)):
        held = np.flatnonzero(weights[day])
        risk = (returns[max(0, day - RISK_DAYS + 1):day + 1, held] @ weights[day, held]).std() * YEAR**0.5
        gross = np.abs(weights[day]).sum()
        weights[day] *= min(TARGET_VOLATILITY / max(risk, 1e-12), MAX_GROSS / gross)
    return pd.DataFrame(weights, raw.index, raw.columns)


def trend_weights(market: Market, rule: Trend = Trend()) -> pd.DataFrame:
    close = market.close
    direction = sum(np.sign(close / close.shift(n) - 1) for n in rule.lookbacks) / len(rule.lookbacks)
    return scale((direction * _inverse_volatility(market)).where(universe(market, rule.coins)), market)


def funding_weights(market: Market, rule: FundingRank = FundingRank()) -> pd.DataFrame:
    """Set on one day of the week; the other days repeat it."""
    paid = market.funding.rolling(rule.days).mean().where(universe(market, rule.coins))
    rank = paid.rank(axis=1, pct=True)
    side = (rank <= rule.share).astype(float) - (rank > 1 - rule.share).astype(float)
    chosen = pd.Series(market.close.index.weekday == rule.weekday, market.close.index)
    weights = scale((side * _inverse_volatility(market)).where(chosen, axis=0), market)
    return weights.where(chosen, axis=0).ffill().fillna(0)


def both_weights(market: Market, trend: Trend = Trend(), funding: FundingRank = FundingRank()) -> pd.DataFrame:
    """The two with equal risk, netted."""
    return scale(trend_weights(market, trend) + funding_weights(market, funding), market)
