"""
Trade simulator: given a list of SignalCandidates and the OHLCV DataFrame,
walks forward candle-by-candle to determine outcome of each trade.
Returns a list of SimulatedTrade with all metadata for the report.
"""

import pandas as pd
import numpy as np
from dataclasses import dataclass, field
from datetime import datetime, timezone
from loguru import logger

from apps.quant.strategies.rule_evaluator import SignalCandidate
from apps.quant.config.pairs import PAIRS


# ── SimulatedTrade ─────────────────────────────────────────────────────────────


@dataclass
class SimulatedTrade:
    """Complete record of one simulated backtest trade."""

    pair:               str
    direction:          str
    entry_price:        float
    sl_price:           float
    tp_price:           float
    planned_rr:         float
    actual_rr:          float | None
    entry_time:         datetime
    exit_time:          datetime | None
    exit_price:         float | None
    outcome:            str           # "win" | "loss" | "expired"
    pnl_r:              float         # P&L in R multiples (+3.0 = 3R win, -1.0 = 1R loss)
    max_favorable_r:    float         # highest R reached before exit
    max_adverse_r:      float         # worst R against before recovery
    session:            str
    market_regime:      str
    htf_bias:           str
    candles_in_trade:   int
    indicator_snapshot: dict = field(default_factory=dict)


# ── Simulator ─────────────────────────────────────────────────────────────────


def simulate_trades(
    candidates:     list[SignalCandidate],
    df_signal:      pd.DataFrame,       # signal timeframe OHLCV with DatetimeIndex
    expiry_candles: int   = 48,         # expire after this many candles (48 × 1h = 2 days)
    spread_pct:     float = 0.0002,     # simulated spread as % of price
    slippage_pct:   float = 0.0001,     # slippage on entry as % of price
    max_concurrent: int   = 1,          # reserved — per-pair concurrency limit
) -> list[SimulatedTrade]:
    """
    Walk-forward trade simulation.

    For each :class:`~apps.quant.strategies.rule_evaluator.SignalCandidate`,
    the simulator:

    1. Adjusts the entry price for spread and slippage.
    2. Iterates forward over up to *expiry_candles* bars.
    3. On each bar checks whether SL or TP is hit (intra-candle high/low).
    4. When both are hit on the same bar the TP is taken (optimistic, standard
       for hourly charts where exact fill order is unknown).
    5. Records max-favorable and max-adverse excursion in R units.
    6. Marks unresolved trades as ``"expired"`` with ``pnl_r = 0``.

    Parameters
    ----------
    candidates:
        Signals produced by :func:`~apps.quant.strategies.rule_evaluator.evaluate_rules`.
    df_signal:
        OHLCV DataFrame for the signal timeframe, indexed by UTC timestamps,
        with columns ``open``, ``high``, ``low``, ``close``, ``volume``.
    expiry_candles:
        Maximum bars to hold the trade before expiring it.
    spread_pct:
        One-way spread expressed as a fraction of price (e.g. 0.0002 = 0.02%).
    slippage_pct:
        Additional slippage on entry as a fraction of price.
    max_concurrent:
        Reserved for future use; currently has no effect on simulation logic.

    Returns
    -------
    list[SimulatedTrade]
        One record per candidate, in the same order as *candidates*.
    """
    trades: list[SimulatedTrade] = []

    for cand in candidates:
        i         = cand.candle_index
        direction = cand.direction

        # ── Apply spread + slippage to entry ─────────────────────────────────
        spread_val = cand.entry_price * spread_pct
        if direction == "long":
            entry_actual = cand.entry_price + spread_val + (cand.entry_price * slippage_pct)
        else:
            entry_actual = cand.entry_price - spread_val - (cand.entry_price * slippage_pct)

        sl      = cand.sl_price
        tp      = cand.tp_price
        sl_dist = abs(entry_actual - sl)

        if sl_dist <= 0:
            logger.debug(
                f"[{cand.pair}] Skipping candidate at index {i} — zero SL distance after "
                f"spread/slippage adjustment (entry={entry_actual:.8f}, sl={sl:.8f})"
            )
            continue

        # ── Walk forward ──────────────────────────────────────────────────────
        max_favorable_r  = 0.0
        max_adverse_r    = 0.0
        outcome          = "expired"
        exit_price: float | None       = None
        exit_time:  datetime | None    = None
        exit_candle_idx: int | None    = None

        end_idx = min(i + 1 + expiry_candles, len(df_signal))

        for j in range(i + 1, end_idx):
            candle = df_signal.iloc[j]
            high   = float(candle["high"])
            low    = float(candle["low"])

            # Intra-candle excursion in R units
            if direction == "long":
                favorable_r = (high        - entry_actual) / sl_dist
                adverse_r   = (entry_actual - low)         / sl_dist
            else:
                favorable_r = (entry_actual - low)         / sl_dist
                adverse_r   = (high        - entry_actual) / sl_dist

            max_favorable_r = max(max_favorable_r, favorable_r)
            max_adverse_r   = max(max_adverse_r,   adverse_r)

            # ── Hit detection (intra-candle) ──────────────────────────────────
            sl_hit = (direction == "long"  and low  <= sl) or \
                     (direction == "short" and high >= sl)
            tp_hit = (direction == "long"  and high >= tp) or \
                     (direction == "short" and low  <= tp)

            raw_ts   = df_signal.index[j]
            bar_time = (
                raw_ts.to_pydatetime()
                if isinstance(raw_ts, pd.Timestamp)
                else raw_ts
            ).replace(tzinfo=timezone.utc)

            if tp_hit and sl_hit:
                # Both hit on the same candle — TP assumed first (optimistic/standard).
                # For conservative mode swap to SL first.
                outcome         = "win"
                exit_price      = tp
                exit_time       = bar_time
                exit_candle_idx = j
                break
            elif tp_hit:
                outcome         = "win"
                exit_price      = tp
                exit_time       = bar_time
                exit_candle_idx = j
                break
            elif sl_hit:
                outcome         = "loss"
                exit_price      = sl
                exit_time       = bar_time
                exit_candle_idx = j
                break

        # ── P&L in R ──────────────────────────────────────────────────────────
        if exit_price is not None and sl_dist > 0:
            if direction == "long":
                actual_rr = (exit_price - entry_actual) / sl_dist
            else:
                actual_rr = (entry_actual - exit_price) / sl_dist
        else:
            actual_rr = None

        pnl_r = actual_rr if actual_rr is not None else 0.0

        candles_in = (
            (exit_candle_idx - i) if exit_candle_idx is not None else expiry_candles
        )

        trades.append(
            SimulatedTrade(
                pair               = cand.pair,
                direction          = direction,
                entry_price        = round(entry_actual, 8),
                sl_price           = round(sl, 8),
                tp_price           = round(tp, 8),
                planned_rr         = cand.planned_rr,
                actual_rr          = round(actual_rr, 4) if actual_rr is not None else None,
                entry_time         = cand.signal_time,
                exit_time          = exit_time,
                exit_price         = round(exit_price, 8) if exit_price is not None else None,
                outcome            = outcome,
                pnl_r              = round(pnl_r, 4),
                max_favorable_r    = round(max_favorable_r, 4),
                max_adverse_r      = round(max_adverse_r,   4),
                session            = cand.session,
                market_regime      = cand.market_regime,
                htf_bias           = cand.htf_bias,
                candles_in_trade   = candles_in,
                indicator_snapshot = cand.indicator_snapshot,
            )
        )

    wins    = sum(1 for t in trades if t.outcome == "win")
    losses  = sum(1 for t in trades if t.outcome == "loss")
    expired = sum(1 for t in trades if t.outcome == "expired")
    logger.info(
        f"Trade simulation complete: {len(trades)} trades from {len(candidates)} candidates "
        f"| W={wins} L={losses} EXP={expired}"
    )
    return trades
