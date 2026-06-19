"""
Smart Money Concepts (SMC) rule wrappers.

These thin wrappers adapt the lower-level SMC indicator functions in
`apps.quant.strategies.indicators.price_action` to the simple
`(df, direction/params) → pd.Series[bool]` interface used by the rule
engine. They are intended to be called from `rule_engine.evaluate_rules()`
once the engine has been extended to handle the new SMC condition types
declared in `rules_schema.py`.

Each function is vectorised (no iloc loops) and returns a boolean
pd.Series aligned to the input df index. Empty / short frames return
all-False series so the engine can safely `&` them with other signals.
"""

from typing import Tuple

import pandas as pd

from apps.quant.strategies.indicators.price_action import (
    bos_with_displacement,
    choch,
    imbalance,
    inducement,
    premium_discount_zone,
)


def detect_premium_discount(
    df: pd.DataFrame,
    zone: str = "any",
    lookback: int = 50,
) -> pd.Series:
    """
    Boolean Series — True when the close is in the requested zone
    of the rolling `lookback` range. `zone` ∈ {premium, discount, any}.
    """
    if df.empty or len(df) < 2:
        return pd.Series(False, index=df.index)

    premium, discount = premium_discount_zone(df, lookback=lookback)
    zone_lower = zone.lower()
    if zone_lower == "premium":
        return premium
    if zone_lower == "discount":
        return discount
    return (premium | discount)


def detect_displacement_bos(
    df: pd.DataFrame,
    pattern: str = "bos_bullish",
    lookback: int = 20,
    body_min_pct: float = 0.6,
) -> pd.Series:
    """
    BOS with displacement — the breaking candle must have a body
    >= `body_min_pct` of its total range. `pattern` ∈ {bos_bullish, bos_bearish}.
    """
    if df.empty or len(df) < lookback + 1:
        return pd.Series(False, index=df.index)

    bbos, sbos, _strength, _disp = bos_with_displacement(
        df, lookback=lookback, body_min_pct=body_min_pct
    )
    pattern_lower = pattern.lower()
    if pattern_lower in ("bos_bullish", "bullish"):
        return bbos
    if pattern_lower in ("bos_bearish", "bearish"):
        return sbos
    return (bbos | sbos)


def detect_choch(
    df: pd.DataFrame,
    pattern: str = "choch_bullish",
    lookback: int = 10,
) -> pd.Series:
    """
    Change of Character. `pattern` ∈ {choch_bullish, choch_bearish}.
    """
    if df.empty or len(df) < 3:
        empty = pd.Series(False, index=df.index)
        return empty

    bch, sch = choch(df, lookback=lookback)
    pattern_lower = pattern.lower()
    if pattern_lower in ("choch_bullish", "bullish"):
        return bch
    if pattern_lower in ("choch_bearish", "bearish"):
        return sch
    return (bch | sch)


def detect_imbalance(
    df: pd.DataFrame,
    direction: str = "both",
    min_size_pct: float = 0.001,
    min_size_atr_multiple: float = 0.0,
) -> pd.Series:
    """
    Fair Value Gap / Imbalance (LuxAlgo 3-candle gap).
    `direction` ∈ {long, short, both}.
    """
    if df.empty or len(df) < 3:
        return pd.Series(False, index=df.index)

    bfg, sfg, _bg, _sg = imbalance(
        df,
        min_size_pct=min_size_pct,
        min_size_atr_multiple=min_size_atr_multiple,
    )
    direction_lower = direction.lower()
    if direction_lower in ("long", "bullish"):
        return bfg
    if direction_lower in ("short", "bearish"):
        return sfg
    return (bfg | sfg)


def detect_inducement(
    df: pd.DataFrame,
    side: str = "any",
    lookback: int = 20,
    tolerance_pct: float = 0.001,
    min_touches: int = 2,
) -> pd.Series:
    """
    Equal highs / equal lows (liquidity pool detector).
    `side` ∈ {equal_highs, equal_lows, any}.
    """
    if df.empty or len(df) < lookback:
        return pd.Series(False, index=df.index)

    eq_high, eq_low = inducement(
        df,
        lookback=lookback,
        tolerance_pct=tolerance_pct,
        min_touches=min_touches,
    )
    side_lower = side.lower()
    if side_lower == "equal_highs":
        return eq_high
    if side_lower == "equal_lows":
        return eq_low
    return (eq_high | eq_low)
