"""
Trade simulator: walks forward from each signal candle to find how the trade ended.

The rules match forward testing:

  * one open trade at a time; signals that fire while it is open are ignored
  * stop and target in the same candle count as a stop
  * a candle that opens beyond the stop exits at that open, not at the stop
  * a trade that reaches its expiry closes at that candle's close and keeps its
    real profit or loss
  * fees, slippage and funding are taken off every trade
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime

import pandas as pd
from loguru import logger

from apps.quant.engines.costs import TradingCosts
from apps.quant.strategies.rule_evaluator import SignalCandidate


@dataclass
class SimulatedTrade:
    """Complete record of one simulated backtest trade. R = distance from entry to stop."""

    pair:               str
    direction:          str
    entry_price:        float
    sl_price:           float
    tp_price:           float
    planned_rr:         float
    actual_rr:          float         # same as pnl_r
    entry_time:         datetime      # open of the first candle after the signal
    exit_time:          datetime      # open of the candle the trade ended in
    exit_price:         float
    outcome:            str           # how it ended: "win" (target) | "loss" (stop) | "expired"
    pnl_r:              float         # after costs
    gross_r:            float         # before costs
    cost_r:             float
    max_favorable_r:    float         # best R seen before the exit
    max_adverse_r:      float         # worst R against the trade
    session:            str
    market_regime:      str
    htf_bias:           str
    candles_in_trade:   int
    indicator_snapshot: dict = field(default_factory=dict)


def simulate_trades(
    candidates:     list[SignalCandidate],
    df_signal:      pd.DataFrame,
    expiry_candles: int,
    costs:          TradingCosts,
    candle_hours:   float,
) -> list[SimulatedTrade]:
    """
    Simulate *candidates* (in time order) on the signal timeframe's candles.

    A maker entry is a resting order at the entry price: it only fills if the
    next candle trades through it, and that candle cannot also hit the target,
    because the high may have come before the fill.
    """
    opens = df_signal["open"].to_numpy(float)
    highs = df_signal["high"].to_numpy(float)
    lows = df_signal["low"].to_numpy(float)
    closes = df_signal["close"].to_numpy(float)
    times = df_signal.index

    trades: list[SimulatedTrade] = []
    busy_until = -1          # candle in which the previous trade ended
    unfilled = 0

    for cand in candidates:
        i = cand.candle_index
        if i < busy_until or i + 1 >= len(df_signal):
            continue

        entry, sl, tp = cand.entry_price, cand.sl_price, cand.tp_price
        side = 1 if cand.direction == "long" else -1
        risk = (entry - sl) * side
        if risk <= 0:
            continue

        first = i + 1
        if costs.maker_entry:
            filled = lows[first] < entry if side == 1 else highs[first] > entry
            if not filled:
                unfilled += 1
                continue

        last = min(i + expiry_candles, len(df_signal) - 1)
        outcome, exit_price, j = "expired", closes[last], last
        best = worst = 0.0
        for k in range(first, last + 1):
            good, bad = (highs[k], lows[k]) if side == 1 else (lows[k], highs[k])
            worst = max(worst, (entry - bad) * side / risk)
            if (bad - sl) * side <= 0:
                gapped = (opens[k] - sl) * side < 0
                outcome, exit_price, j = "loss", opens[k] if gapped else sl, k
                break
            best = max(best, (good - entry) * side / risk)
            if (good - tp) * side >= 0 and not (costs.maker_entry and k == first):
                outcome, exit_price, j = "win", tp, k
                break

        held = j - i
        gross_r = float((exit_price - entry) * side / risk)
        cost_r = float(costs.cost_per_unit(entry, exit_price, outcome == "win", held * candle_hours) / risk)
        busy_until = j

        trades.append(
            SimulatedTrade(
                pair=cand.pair,
                direction=cand.direction,
                entry_price=entry,
                sl_price=sl,
                tp_price=tp,
                planned_rr=cand.planned_rr,
                actual_rr=round(gross_r - cost_r, 4),
                entry_time=times[first].to_pydatetime(),
                exit_time=times[j].to_pydatetime(),
                exit_price=round(float(exit_price), 8),
                outcome=outcome,
                pnl_r=round(gross_r - cost_r, 4),
                gross_r=round(gross_r, 4),
                cost_r=round(cost_r, 4),
                max_favorable_r=round(float(best), 4),
                max_adverse_r=round(float(worst), 4),
                session=cand.session,
                market_regime=cand.market_regime,
                htf_bias=cand.htf_bias,
                candles_in_trade=held,
                indicator_snapshot=cand.indicator_snapshot,
            )
        )

    logger.info(
        f"Trade simulation complete: {len(trades)} trades from {len(candidates)} signals "
        f"({unfilled} maker entries never filled)"
    )
    return trades
