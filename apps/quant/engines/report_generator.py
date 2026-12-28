"""
Generates a complete BacktestReport from a list of SimulatedTrade.

Computes:
  - Core stats:   win rate, profit factor, avg RR, R-capture rate
  - Risk metrics: max drawdown (% and R), Sharpe ratio, Calmar ratio
  - P&L:          equity curve, total R, % return, final capital
  - Excursion:    avg max-favorable R, avg max-adverse R, missed R
  - Breakdowns:   monthly, session, pair, market regime, direction, HTF bias
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime

from apps.quant.engines.robustness import profit_factor as calc_profit_factor
from apps.quant.engines.trade_simulator import SimulatedTrade


# ── BacktestReport ────────────────────────────────────────────────────────────


@dataclass
class BacktestReport:
    """Comprehensive backtest result produced by :func:`generate_report`."""

    # ── Configuration summary ─────────────────────────────────────────────────
    strategy_id:     str
    strategy_name:   str
    pair:            str
    timeframe:       str
    start_date:      str
    end_date:        str
    initial_capital: float
    risk_per_trade:  float   # e.g. 0.01 = 1 % risk per trade

    # ── Core stats ────────────────────────────────────────────────────────────
    total_trades:    int
    win_count:       int
    loss_count:      int
    expired_count:   int     # closed at expiry; also counted as a win or a loss
    win_rate:        float   # 0–1
    profit_factor:   float
    avg_planned_rr:  float
    avg_actual_rr:   float
    r_capture_rate:  float   # avg_actual_rr / avg_planned_rr

    # ── Risk metrics ──────────────────────────────────────────────────────────
    max_drawdown:    float   # as fraction of capital (negative, e.g. -0.12 = -12 %)
    max_drawdown_r:  float   # drawdown expressed in R units (negative)
    sharpe_ratio:    float   # annualised, using per-trade returns
    calmar_ratio:    float   # total return / |max drawdown|

    # ── P&L ───────────────────────────────────────────────────────────────────
    total_pnl_r:     float   # sum of R gained/lost, after costs
    gross_pnl_r:     float   # the same before costs
    total_cost_r:    float   # fees, slippage and funding
    total_pnl_pct:   float   # % return on initial capital (fraction, e.g. 0.25 = 25 %)
    final_capital:   float

    # ── Excursion analysis ────────────────────────────────────────────────────
    avg_max_favorable_r: float   # average best-case R reached before exit
    avg_max_adverse_r:   float   # average worst-case R against before recovery
    missed_r_per_trade:  float   # avg(planned_rr - actual_rr) for winning trades

    # ── Breakdowns ────────────────────────────────────────────────────────────
    equity_curve:    list[float]         # capital snapshot after each closed trade
    monthly_pnl:     dict[str, float]    # {"2024-01": +2.30, ...}  (in %)
    session_stats:   dict[str, dict]     # session  → {count, win_rate, avg_rr}
    pair_stats:      dict[str, dict]     # pair     → {count, win_rate, avg_rr}
    regime_stats:    dict[str, dict]     # regime   → {count, win_rate, avg_rr}
    direction_stats: dict[str, dict]     # long/short → {count, win_rate, avg_rr}
    htf_bias_stats:  dict[str, dict]     # bullish/bearish/neutral → {count, win_rate, avg_rr}

    # ── Full trade log ────────────────────────────────────────────────────────
    trades:          list[SimulatedTrade]

    # ── Filled in by the backtester ───────────────────────────────────────────
    expiry_candles:  int  = 0
    costs:           dict = field(default_factory=dict)
    robustness:      dict = field(default_factory=dict)   # see engines/robustness.py
    verdict:         dict = field(default_factory=dict)   # {passed, checks}
    official:        bool = False    # run with the strategy's own settings, so it counts for promotion


# ── Report Generator ──────────────────────────────────────────────────────────


def generate_report(
    trades:          list[SimulatedTrade],
    strategy_id:     str,
    strategy_name:   str,
    pair:            str,
    timeframe:       str,
    start_date:      str,
    end_date:        str,
    initial_capital: float = 10_000.0,
    risk_per_trade:  float = 0.01,
) -> BacktestReport:
    """
    Aggregate a list of :class:`~apps.quant.engines.trade_simulator.SimulatedTrade`
    objects into a full :class:`BacktestReport`.

    Parameters
    ----------
    trades:
        All simulated trades, including expired ones.
    strategy_id:
        Machine-readable identifier for the strategy (e.g. ``"liquidity_sweep_v1"``).
    strategy_name:
        Human-readable strategy name.
    pair:
        Instrument symbol the backtest was run on.
    timeframe:
        Signal timeframe string (e.g. ``"1h"``).
    start_date / end_date:
        ISO-8601 strings describing the data window (for display purposes).
    initial_capital:
        Starting capital in account currency.
    risk_per_trade:
        Fraction of capital risked per trade (e.g. ``0.01`` = 1 %).
        Used to convert R multiples into percentage P&L per trade and build
        the compound equity curve.

    Returns
    -------
    BacktestReport
        Fully populated report dataclass ready for serialisation or display.

    Notes
    -----
    * All results are after costs. A trade that expired counts as a win or a
      loss by its real result, like any other.
    * **Sharpe ratio**: per-trade returns, annualised by the number of trades
      per year in the tested period.
    * **Calmar ratio**: ``total_pnl_pct / |max_drawdown|``; 0 when drawdown is 0.
    * **Equity curve** compounds: each trade risks *risk_per_trade* of the
      capital at that time.
    """

    # ── Partition trades ──────────────────────────────────────────────────────
    closed  = trades
    wins    = [t for t in closed if t.pnl_r > 0]
    losses  = [t for t in closed if t.pnl_r <= 0]
    expired = [t for t in closed if t.outcome == "expired"]

    total      = len(closed)
    win_count  = len(wins)
    loss_count = len(losses)
    win_rate   = win_count / total if total > 0 else 0.0

    # Sort closed trades by exit time for time-series calculations
    closed_sorted = sorted(closed, key=lambda x: x.exit_time)

    # ── Per-trade % P&L (compound) ────────────────────────────────────────────
    def _pnl_pct(t: SimulatedTrade) -> float:
        """Convert R-multiple to fractional P&L using the fixed risk-per-trade."""
        return t.pnl_r * risk_per_trade

    # ── Equity curve (compound) ───────────────────────────────────────────────
    capital      = initial_capital
    equity_curve = [capital]
    for t in closed_sorted:
        capital = capital * (1.0 + _pnl_pct(t))
        equity_curve.append(capital)

    final_capital = capital
    total_pnl_pct = (final_capital - initial_capital) / initial_capital
    total_pnl_r   = sum(t.pnl_r for t in closed)

    # ── Profit factor ─────────────────────────────────────────────────────────
    profit_factor = calc_profit_factor(np.array([t.pnl_r for t in closed], dtype=float))

    # ── Max drawdown — capital-based ──────────────────────────────────────────
    eq_series   = pd.Series(equity_curve, dtype=float)
    running_max = eq_series.cummax()
    drawdown_pct = (eq_series - running_max) / running_max
    max_drawdown = float(drawdown_pct.min())   # negative fraction

    # ── Max drawdown — R-based ────────────────────────────────────────────────
    r_values  = pd.Series([0.0] + [t.pnl_r for t in closed_sorted], dtype=float)
    r_cumsum  = r_values.cumsum()
    r_peak    = r_cumsum.cummax()
    max_drawdown_r = float((r_cumsum - r_peak).min())   # negative R

    # ── Sharpe ratio (annualised) ─────────────────────────────────────────────
    returns = pd.Series([_pnl_pct(t) for t in closed_sorted], dtype=float)
    years   = (datetime.fromisoformat(end_date) - datetime.fromisoformat(start_date)).days / 365.25
    if len(returns) > 1 and returns.std() > 0 and years > 0:
        sharpe = float(returns.mean() / returns.std() * np.sqrt(len(returns) / years))
    else:
        sharpe = 0.0

    # ── Calmar ratio ──────────────────────────────────────────────────────────
    calmar = (total_pnl_pct / abs(max_drawdown)) if max_drawdown != 0 else 0.0

    # ── RR analysis ───────────────────────────────────────────────────────────
    actual_rrs     = [t.actual_rr for t in closed]
    avg_planned_rr = (
        sum(t.planned_rr for t in trades) / len(trades) if trades else 0.0
    )
    avg_actual_rr  = sum(actual_rrs) / len(actual_rrs) if actual_rrs else 0.0
    r_capture_rate = avg_actual_rr / avg_planned_rr if avg_planned_rr > 0 else 0.0

    avg_max_favorable_r = (
        sum(t.max_favorable_r for t in closed) / total if total > 0 else 0.0
    )
    avg_max_adverse_r = (
        sum(t.max_adverse_r for t in closed) / total if total > 0 else 0.0
    )

    # Missed R: how much planned RR was left on table for winning trades
    missed_r_list      = [t.planned_rr - t.actual_rr for t in wins]
    missed_r_per_trade = sum(missed_r_list) / len(missed_r_list) if missed_r_list else 0.0

    # ── Monthly P&L breakdown ─────────────────────────────────────────────────
    monthly_buckets: dict[str, list[float]] = defaultdict(list)
    for t in closed:
        monthly_buckets[t.exit_time.strftime("%Y-%m")].append(_pnl_pct(t))
    monthly_pnl: dict[str, float] = {
        k: round(sum(v) * 100, 4)           # store as percent (e.g. 3.5 = 3.5 %)
        for k, v in sorted(monthly_buckets.items())
    }

    # ── Generic group-breakdown helper ────────────────────────────────────────
    def _breakdown(attr: str) -> dict[str, dict]:
        """
        Group closed trades by *attr* and compute {count, win_rate, avg_rr}
        for each group.
        """
        groups: dict[str, list[SimulatedTrade]] = defaultdict(list)
        for t in closed:
            groups[getattr(t, attr)].append(t)

        result: dict[str, dict] = {}
        for key, group in sorted(groups.items()):
            grp_wins = [x for x in group if x.pnl_r > 0]
            grp_rrs  = [x.actual_rr for x in group]
            result[key] = {
                "count":    len(group),
                "win_rate": round(len(grp_wins) / len(group), 4) if group else 0.0,
                "avg_rr":   round(sum(grp_rrs) / len(grp_rrs), 4) if grp_rrs else 0.0,
            }
        return result

    # ── Assemble report ───────────────────────────────────────────────────────
    return BacktestReport(
        # Config
        strategy_id=strategy_id,
        strategy_name=strategy_name,
        pair=pair,
        timeframe=timeframe,
        start_date=start_date,
        end_date=end_date,
        initial_capital=initial_capital,
        risk_per_trade=risk_per_trade,
        # Core stats
        total_trades=total,
        win_count=win_count,
        loss_count=loss_count,
        expired_count=len(expired),
        win_rate=round(win_rate, 4),
        profit_factor=round(profit_factor, 4),
        avg_planned_rr=round(avg_planned_rr, 4),
        avg_actual_rr=round(avg_actual_rr, 4),
        r_capture_rate=round(r_capture_rate, 4),
        # Risk metrics
        max_drawdown=round(max_drawdown, 4),
        max_drawdown_r=round(max_drawdown_r, 4),
        sharpe_ratio=round(sharpe, 4),
        calmar_ratio=round(calmar, 4),
        # P&L
        total_pnl_r=round(total_pnl_r, 4),
        gross_pnl_r=round(sum(t.gross_r for t in closed), 4),
        total_cost_r=round(sum(t.cost_r for t in closed), 4),
        total_pnl_pct=round(total_pnl_pct, 4),
        final_capital=round(final_capital, 2),
        # Excursion
        avg_max_favorable_r=round(avg_max_favorable_r, 4),
        avg_max_adverse_r=round(avg_max_adverse_r, 4),
        missed_r_per_trade=round(missed_r_per_trade, 4),
        # Breakdowns
        equity_curve=equity_curve,
        monthly_pnl=monthly_pnl,
        session_stats=_breakdown("session"),
        pair_stats=_breakdown("pair"),
        regime_stats=_breakdown("market_regime"),
        direction_stats=_breakdown("direction"),
        htf_bias_stats=_breakdown("htf_bias"),
        # Trade log (all trades including expired)
        trades=trades,
    )
