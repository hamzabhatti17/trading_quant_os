"""
Robustness checks and the verdict that decides whether a strategy may be promoted.

  * In-sample / out-of-sample: the last 30 % of the period is judged on its own.
  * Walk-forward: the period is cut into equal windows. A strategy's rules are
    fixed, so nothing is re-fitted between windows; this measures how evenly the
    result is spread over time.
  * Monte Carlo: trades are redrawn at random many times to see how deep the
    drawdown could have been with the same trades and worse luck.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

import numpy as np

from apps.quant.engines.trade_simulator import SimulatedTrade

OUT_OF_SAMPLE_SHARE = 0.30
WALK_FORWARD_WINDOWS = 5
MONTE_CARLO_RUNS = 2_000
PROFIT_FACTOR_CAP = 99.99       # shown when there is no losing trade; infinity is not valid JSON

# Promotion gate
MIN_TRADES = 100
MIN_OUT_OF_SAMPLE_TRADES = 20
MIN_OUT_OF_SAMPLE_PROFIT_FACTOR = 1.1
MIN_PROFITABLE_WINDOWS = 3
MIN_PERIOD_DAYS = 365
MAX_DAYS_SINCE_END = 14
GATE_RISK_PER_TRADE = 0.01      # fixed, so a tiny risk setting cannot hide a drawdown


@dataclass(frozen=True)
class Thresholds:
    """The strategy's own limits."""

    min_winrate: float
    min_profit_factor: float
    max_drawdown: float


def profit_factor(r: np.ndarray) -> float:
    won, lost = float(r[r > 0].sum()), float(-r[r < 0].sum())
    if lost == 0:
        return PROFIT_FACTOR_CAP if won > 0 else 0.0
    return min(won / lost, PROFIT_FACTOR_CAP)


def max_drawdown(r: np.ndarray, risk_per_trade: float) -> float:
    """Deepest fall of a compounding account, as a positive fraction."""
    if len(r) == 0:
        return 0.0
    equity = np.concatenate([[1.0], np.cumprod(np.maximum(1 + r * risk_per_trade, 0.0))])
    peak = np.maximum.accumulate(equity)
    return float(((peak - equity) / peak).max())


def _summary(trades: list[SimulatedTrade], start: datetime, end: datetime) -> dict:
    r = np.array([t.pnl_r for t in trades], dtype=float)
    return {
        "start": start.date().isoformat(),
        "end": end.date().isoformat(),
        "trades": len(r),
        "win_rate": round(float((r > 0).mean()), 4) if len(r) else 0.0,
        "profit_factor": round(profit_factor(r), 4),
        "net_r": round(float(r.sum()), 4),
        "avg_r": round(float(r.mean()), 4) if len(r) else 0.0,
    }


def _between(trades: list[SimulatedTrade], start: datetime, end: datetime) -> list[SimulatedTrade]:
    return [t for t in trades if start <= t.entry_time < end]


def monte_carlo(trades: list[SimulatedTrade], risk_per_trade: float, seed: int = 7) -> dict:
    """Redraw the trades with replacement and collect drawdown and final return."""
    r = np.array([t.pnl_r for t in trades], dtype=float)
    if len(r) < 2:
        return {"runs": 0, "median_drawdown": 0.0, "p95_drawdown": 0.0, "loss_probability": 0.0}
    rng = np.random.default_rng(seed)
    growth = np.maximum(1 + rng.choice(r, size=(MONTE_CARLO_RUNS, len(r))) * risk_per_trade, 0.0)
    equity = np.hstack([np.ones((MONTE_CARLO_RUNS, 1)), np.cumprod(growth, axis=1)])
    peak = np.maximum.accumulate(equity, axis=1)
    deepest = ((peak - equity) / peak).max(axis=1)
    return {
        "runs": MONTE_CARLO_RUNS,
        "median_drawdown": round(float(np.median(deepest)), 4),
        "p95_drawdown": round(float(np.percentile(deepest, 95)), 4),
        "loss_probability": round(float((equity[:, -1] < 1).mean()), 4),
    }


def analyse(trades: list[SimulatedTrade], start: datetime, end: datetime, risk_per_trade: float) -> dict:
    """*start* and *end* are the period that was really tested, not just asked for."""
    span = end - start
    split = start + span * (1 - OUT_OF_SAMPLE_SHARE)
    edges = [start + span * k / WALK_FORWARD_WINDOWS for k in range(WALK_FORWARD_WINDOWS)] + [end]
    return {
        "in_sample": _summary(_between(trades, start, split), start, split),
        "out_of_sample": _summary(_between(trades, split, end + timedelta(days=1)), split, end),
        "walk_forward": [
            _summary(_between(trades, a, b if b < end else end + timedelta(days=1)), a, b)
            for a, b in zip(edges[:-1], edges[1:])
        ],
        "monte_carlo": monte_carlo(trades, risk_per_trade),
    }


def judge(
    trades: list[SimulatedTrade],
    start: datetime,
    end: datetime,
    now: datetime,
    limits: Thresholds,
    ignored_rules: list[str],
) -> dict:
    """Every check with its value and limit. The strategy passes only if all of them do."""
    r = np.array([t.pnl_r for t in trades], dtype=float)
    parts = analyse(trades, start, end, GATE_RISK_PER_TRADE)
    oos, mc = parts["out_of_sample"], parts["monte_carlo"]
    good_windows = sum(1 for w in parts["walk_forward"] if w["net_r"] > 0)
    win_rate = float((r > 0).mean()) if len(r) else 0.0
    drawdown = max_drawdown(r, GATE_RISK_PER_TRADE)
    days = (end - start).days
    age = max((now - end).days, 0)

    checks: list[dict] = []

    def check(key: str, label: str, passed: bool, value: str, limit: str) -> None:
        checks.append({"key": key, "label": label, "passed": bool(passed), "value": value, "limit": limit})

    check("rules", "All rules were applied", not ignored_rules,
          ", ".join(ignored_rules) + " ignored" if ignored_rules else "yes", "no ignored rules")
    check("period", "Tested period", days >= MIN_PERIOD_DAYS, f"{days} days", f"at least {MIN_PERIOD_DAYS} days")
    check("recent", "Period ends recently", age <= MAX_DAYS_SINCE_END,
          f"{age} days ago", f"at most {MAX_DAYS_SINCE_END} days ago")
    check("trades", "Number of trades", len(r) >= MIN_TRADES, str(len(r)), f"at least {MIN_TRADES}")
    check("win_rate", "Win rate", win_rate >= limits.min_winrate,
          f"{win_rate:.1%}", f"at least {limits.min_winrate:.1%}")
    check("profit_factor", "Profit factor", profit_factor(r) >= limits.min_profit_factor,
          f"{profit_factor(r):.2f}", f"at least {limits.min_profit_factor:.2f}")
    check("drawdown", "Max drawdown at 1% risk", drawdown <= limits.max_drawdown,
          f"{drawdown:.1%}", f"at most {limits.max_drawdown:.1%}")
    check("oos_trades", "Out-of-sample trades", oos["trades"] >= MIN_OUT_OF_SAMPLE_TRADES,
          str(oos["trades"]), f"at least {MIN_OUT_OF_SAMPLE_TRADES}")
    check("oos_profit_factor", "Out-of-sample profit factor",
          oos["profit_factor"] >= MIN_OUT_OF_SAMPLE_PROFIT_FACTOR,
          f"{oos['profit_factor']:.2f}", f"at least {MIN_OUT_OF_SAMPLE_PROFIT_FACTOR:.2f}")
    check("walk_forward", "Profitable walk-forward windows", good_windows >= MIN_PROFITABLE_WINDOWS,
          f"{good_windows} of {WALK_FORWARD_WINDOWS}", f"at least {MIN_PROFITABLE_WINDOWS}")
    check("monte_carlo", "Monte Carlo drawdown (95%) at 1% risk",
          mc["runs"] > 0 and mc["p95_drawdown"] <= limits.max_drawdown,
          f"{mc['p95_drawdown']:.1%}", f"at most {limits.max_drawdown:.1%}")

    return {"passed": all(c["passed"] for c in checks), "checks": checks}
