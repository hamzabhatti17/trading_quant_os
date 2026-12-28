"""
Defines the exact structure of rules_json stored in the strategies table.
The backtesting rule engine reads this JSON to evaluate each candle.

Usage:
    from apps.quant.strategies.rules_schema import StrategyRulesJSON
    parsed = StrategyRulesJSON.model_validate(rules_json_dict)
"""

from __future__ import annotations

from enum import Enum
from typing import Annotated, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field, model_validator


# ── Enumerations ──────────────────────────────────────────────────────────────


class TimeframeLabel(str, Enum):
    M1  = "1m"
    M5  = "5m"
    M15 = "15m"
    H1  = "1h"
    H4  = "4h"
    D1  = "1d"


class Direction(str, Enum):
    LONG  = "long"
    SHORT = "short"
    BOTH  = "both"   # strategy fires in both directions


class ConditionOperator(str, Enum):
    GT          = ">"
    GTE         = ">="
    LT          = "<"
    LTE         = "<="
    EQ          = "=="
    CROSS_ABOVE = "cross_above"   # prev below, current above
    CROSS_BELOW = "cross_below"   # prev above, current below


class SLTPMethod(str, Enum):
    ATR_MULTIPLE    = "atr_multiple"      # SL = entry ± N×ATR
    STRUCTURE       = "structure"         # SL below nearest swing low/high
    FIXED_PIPS      = "fixed_pips"        # SL = fixed number of pips/points
    CANDLE_HIGH_LOW = "candle_high_low"   # SL at signal candle's high/low


# ── Indicator Condition Models ────────────────────────────────────────────────


class EMACondition(BaseModel):
    type: Literal["ema"]
    period: int
    relation: Literal["price_above", "price_below", "ema_rising", "ema_falling"]
    timeframe: TimeframeLabel = TimeframeLabel.H1


class SMACondition(BaseModel):
    type: Literal["sma"]
    period: int
    relation: Literal["price_above", "price_below"]
    timeframe: TimeframeLabel = TimeframeLabel.H1


class RSICondition(BaseModel):
    type: Literal["rsi"]
    period: int = 14
    operator: ConditionOperator
    value: float              # e.g. 30 for oversold
    timeframe: TimeframeLabel = TimeframeLabel.H1


class ATRCondition(BaseModel):
    type: Literal["atr"]
    period: int = 14
    operator: ConditionOperator
    multiplier: float = 1.0   # compare ATR × multiplier vs a fixed or dynamic value
    timeframe: TimeframeLabel = TimeframeLabel.H1


class StructureCondition(BaseModel):
    type: Literal["structure"]
    pattern: Literal[
        "higher_high",
        "higher_low",
        "lower_high",
        "lower_low",
        "bos_bullish",
        "bos_bearish",
    ]
    lookback: int = 5         # candles to look back for swing detection
    timeframe: TimeframeLabel = TimeframeLabel.H1


class FVGCondition(BaseModel):
    type: Literal["fvg"]
    direction: Direction = Direction.BOTH
    min_gap_atr_multiple: float = 0.5   # FVG must be at least 0.5×ATR wide
    timeframe: TimeframeLabel = TimeframeLabel.H1


class OrderBlockCondition(BaseModel):
    type: Literal["order_block"]
    direction: Direction = Direction.BOTH
    lookback: int = 10
    timeframe: TimeframeLabel = TimeframeLabel.H1


class LiquiditySweepCondition(BaseModel):
    type: Literal["liquidity_sweep"]
    direction: Direction = Direction.BOTH   # equal highs (short) or equal lows (long)
    lookback: int = 20
    wick_min_pct: float = 0.3             # wick >= 30% of total candle range
    timeframe: TimeframeLabel = TimeframeLabel.H1


class SessionCondition(BaseModel):
    type: Literal["session"]
    allowed: list[Literal["london", "new_york", "asian", "overlap", "off"]]


class CandlePatternCondition(BaseModel):
    type: Literal["candle_pattern"]
    pattern: Literal[
        "engulfing_bull",
        "engulfing_bear",
        "pin_bar_bull",
        "pin_bar_bear",
        "inside_bar",
    ]
    timeframe: TimeframeLabel = TimeframeLabel.H1


# ── Smart Money Concepts (SMC) ────────────────────────────────────────────────


class PremiumDiscountCondition(BaseModel):
    """
    Premium / Discount zone condition (LuxAlgo Premium/Discount block).

    Detects whether the close is in the upper (premium) or lower (discount)
    half of the rolling lookback range. Used for HTF bias (e.g. only long
    when price is in the discount zone of the 50-bar range).
    """
    type: Literal["premium_discount"]
    zone: Literal["premium", "discount", "any"] = "any"
    lookback: int = 50
    timeframe: TimeframeLabel = TimeframeLabel.H1


class DisplacementBosCondition(BaseModel):
    """
    Break-of-Structure confirmed by a *displacement* candle.

    A standard BOS just requires close beyond the prior swing. A
    displacement BOS additionally requires the breaking candle to have a
    strong body (body >= `body_min_pct` of the total range), filtering
    out wick-dominated breaks that often reverse.
    """
    type: Literal["displacement_bos"]
    pattern: Literal["bos_bullish", "bos_bearish"] = "bos_bullish"
    lookback: int = 20
    body_min_pct: float = 0.6
    timeframe: TimeframeLabel = TimeframeLabel.H1


class ChochCondition(BaseModel):
    """
    Change of Character (CHOCH) — first counter-trend break.

    Fires when the previous candle's bias is *opposite* to the current
    bar's break direction — a classic reversal signal. Use the `pattern`
    field to scope to bullish or bearish CHOCH events.
    """
    type: Literal["choch"]
    pattern: Literal["choch_bullish", "choch_bearish"] = "choch_bullish"
    lookback: int = 10
    timeframe: TimeframeLabel = TimeframeLabel.H1


class ImbalanceCondition(BaseModel):
    """
    Fair Value Gap / Imbalance (LuxAlgo 3-candle imbalance).

    Distinct from `FVGCondition` because the gap is measured in
    percentage of close (price-pct) rather than as an ATR multiple.
    This is the modern LuxAlgo convention.
    """
    type: Literal["imbalance"]
    direction: Direction = Direction.BOTH
    min_size_pct: float = 0.001          # 0.1% of close
    min_size_atr_multiple: float = 0.0   # 0 = disabled, > 0 = alternative ATR threshold
    timeframe: TimeframeLabel = TimeframeLabel.H1


class InducementCondition(BaseModel):
    """
    Inducement / equal highs & lows — liquidity magnet detector.

    Detects when N+ candles have wicks clustered within `tolerance_pct`
    of each other. These are stop-rich pools that price is likely to
    sweep before reversing.
    """
    type: Literal["inducement"]
    side: Literal["equal_highs", "equal_lows", "any"] = "any"
    lookback: int = 20
    tolerance_pct: float = 0.001
    min_touches: int = 2
    timeframe: TimeframeLabel = TimeframeLabel.H1


# ── Order flow ────────────────────────────────────────────────────────────────
# Unlike the conditions above, these are False when their data is missing.


class VolumeDeltaCondition(BaseModel):
    """
    Who was more aggressive: (market buys - market sells) / volume over the last
    `lookback` candles, from -1 to +1. Stored with the candles, so it can be
    tested on the full Binance history.
    """
    type: Literal["volume_delta"]
    direction: Literal["long", "short"]     # long = more buying, short = more selling
    min_ratio: float = Field(default=0.1, ge=0, le=1)
    lookback: int = Field(default=1, ge=1, le=200)
    timeframe: TimeframeLabel = TimeframeLabel.H1


class BookImbalanceCondition(BaseModel):
    """
    Resting orders: (bids - asks) / (bids + asks) within `depth` of the price,
    averaged over the last `minutes` before the signal candle closed. Exists only
    from the day we started to record the order book.
    """
    type: Literal["book_imbalance"]
    direction: Literal["long", "short"]     # long = more bids, short = more asks
    min_ratio: float = Field(default=0.2, ge=0, le=1)
    depth: Literal["0.1%", "1%"] = "0.1%"
    minutes: int = Field(default=5, ge=2, le=240)


class MaxSpreadCondition(BaseModel):
    """Average spread over the last `minutes`, as a fraction of price (0.0001 = 0.01 %)."""
    type: Literal["max_spread"]
    max_pct: float = Field(gt=0, le=0.05)
    minutes: int = Field(default=5, ge=2, le=240)


# ── Key levels ────────────────────────────────────────────────────────────────


class KeyLevelCondition(BaseModel):
    """
    What the signal candle did at a level of a higher timeframe. The level is the
    highest high (resistance) or lowest low (support) of the last `lookback`
    candles of `timeframe` that had closed before the signal candle opened, so
    timeframe 1d with lookback 1 is the previous day's high and low.

      break   long: the first close above resistance       short: the first close below support
      retest  long: broke resistance in the last `within` candles, now dips to it
              and closes above it as a rising candle       short: mirrored at support
      sweep   long: trades below support, closes above it  short: mirrored at resistance

    False when the level's candles are missing.
    """
    type: Literal["key_level"]
    event: Literal["break", "retest", "sweep"]
    direction: Literal["long", "short"]
    lookback: int = Field(default=1, ge=1, le=200)
    within: int = Field(default=16, ge=1, le=100)      # signal candles; only for retest
    timeframe: TimeframeLabel = TimeframeLabel.D1


# Discriminated union — pydantic resolves the correct model via the `type` field
AnyCondition = Annotated[
    Union[
        EMACondition,
        SMACondition,
        RSICondition,
        ATRCondition,
        StructureCondition,
        FVGCondition,
        OrderBlockCondition,
        LiquiditySweepCondition,
        SessionCondition,
        CandlePatternCondition,
        PremiumDiscountCondition,
        DisplacementBosCondition,
        ChochCondition,
        ImbalanceCondition,
        InducementCondition,
        VolumeDeltaCondition,
        BookImbalanceCondition,
        MaxSpreadCondition,
        KeyLevelCondition,
    ],
    Field(discriminator="type"),
]


# ── Entry / Exit Configuration ────────────────────────────────────────────────


class EntryConfig(BaseModel):
    direction: Direction
    entry_type: Literal["market", "limit_at_close", "limit_at_open"] = "limit_at_close"
    # limit_at_close = enter at close of signal candle
    # limit_at_open  = enter at open of next candle
    htf_bias_required: Optional[Literal["bullish", "bearish", "neutral", "any"]] = "any"
    # If set, signal only fires when HTF (defined in timeframes) has this bias


class SLConfig(BaseModel):
    method: SLTPMethod = SLTPMethod.ATR_MULTIPLE
    atr_multiple: Optional[float] = 1.5        # used if method=atr_multiple
    atr_period: int = 14
    fixed_pips: Optional[float] = None          # used if method=fixed_pips
    buffer_pips: float = 0.0                    # add buffer beyond swing/candle point
    min_sl_atr_multiple: float = 0.5            # SL must be >= this × ATR (prevent tiny SL)
    max_sl_atr_multiple: float = 5.0            # SL capped at this × ATR (prevent huge SL)


class TPConfig(BaseModel):
    rr_target: float = 3.0                      # TP set at this RR from entry (e.g. 3.0 = 1:3)
    use_structure: bool = False                 # If True: TP at next HTF level
    # rr_target still acts as MINIMUM even if use_structure=True


# ── HTF / MTF / LTF Timeframe Configuration ──────────────────────────────────


class MultiTimeframeConfig(BaseModel):
    """
    Defines which timeframe serves as Higher / Medium / Lower for this strategy.
    Used for analysis annotation in the backtest report.

    HTF conditions are checked first (bias filter).
    MTF conditions provide confirmation.
    Entry signal fires on signal_tf.
    """
    htf: TimeframeLabel = TimeframeLabel.D1    # Higher Timeframe (bias)
    mtf: TimeframeLabel = TimeframeLabel.H4   # Medium Timeframe (confirmation)
    ltf: TimeframeLabel = TimeframeLabel.H1   # Lower Timeframe / signal timeframe
    signal_tf: TimeframeLabel = TimeframeLabel.H1  # Timeframe where entry signal fires


# ── Trading Costs ─────────────────────────────────────────────────────────────


class CostsConfig(BaseModel):
    """
    Where the strategy trades, which decides its fees, slippage and funding.
    Rates left empty use the defaults in engines/costs.py. All rates are
    fractions of price: 0.001 = 0.1 %.
    """
    model_config = ConfigDict(extra="forbid")

    market: Optional[Literal["spot", "futures_taker", "futures_maker", "cfd"]] = None
    entry_fee_pct: Optional[float] = Field(default=None, ge=0, le=0.05)
    exit_fee_pct: Optional[float] = Field(default=None, ge=0, le=0.05)      # stop / expiry (market order)
    slippage_pct: Optional[float] = Field(default=None, ge=0, le=0.05)      # per market order
    funding_pct_8h: Optional[float] = Field(default=None, ge=0, le=0.05)


# ── Top-Level Strategy Rules JSON ─────────────────────────────────────────────


class StrategyRulesJSON(BaseModel):
    """
    Top-level rules_json schema.  Stored as JSONB in strategies.rules_json.
    The backtesting engine parses this via StrategyRulesJSON.model_validate(rules_json).

    Condition evaluation logic (ALL conditions must pass = AND logic):
        1. session_filter  — checked first (global gate)
        2. min_atr_filter  — skip dead/illiquid markets
        3. htf_conditions  — higher timeframe bias check
        4. mtf_conditions  — medium timeframe confirmation
        5. ltf_conditions  — lower timeframe entry trigger
    """
    version: str = "1.0"
    description: str = ""

    timeframes: MultiTimeframeConfig = Field(default_factory=MultiTimeframeConfig)
    entry: EntryConfig
    sl: SLConfig = Field(default_factory=SLConfig)
    tp: TPConfig = Field(default_factory=TPConfig)

    # ── Conditions (ALL must be True → AND logic) ─────────────────────────────
    htf_conditions: list[AnyCondition] = Field(default_factory=list)   # HTF bias check
    mtf_conditions: list[AnyCondition] = Field(default_factory=list)   # MTF confirmation
    ltf_conditions: list[AnyCondition] = Field(default_factory=list)   # LTF entry trigger

    # ── Fees, slippage and funding ────────────────────────────────────────────
    costs: CostsConfig = Field(default_factory=CostsConfig)

    # ── Global Filters (apply regardless of timeframe) ────────────────────────
    session_filter: Optional[SessionCondition] = None
    min_atr_filter: Optional[float] = None        # skip if ATR < this value
    # Same as a max_spread condition: a fraction of price, 0.001 = 0.1 %
    max_spread_pct: Optional[float] = Field(default=None, gt=0, le=0.05)

    @model_validator(mode="after")
    def _levels_are_not_below_the_signal_timeframe(self) -> "StrategyRulesJSON":
        order = list(TimeframeLabel)
        signal = self.timeframes.signal_tf
        for c in [*self.htf_conditions, *self.mtf_conditions, *self.ltf_conditions]:
            if c.type == "key_level" and order.index(c.timeframe) < order.index(signal):
                raise ValueError(f"key_level timeframe {c.timeframe.value} is below the signal timeframe {signal.value}")
        return self
