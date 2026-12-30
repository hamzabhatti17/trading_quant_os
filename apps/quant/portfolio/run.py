"""
Full backtest of the portfolio strategies against the gate in docs/QUANT_PORTFOLIO.md.

    python -m apps.quant.portfolio.run data.npz
"""

from __future__ import annotations

import sys
from pathlib import Path

from apps.quant.portfolio.data import Market
from apps.quant.portfolio.engine import COST_PER_SIDE, Result, simulate
from apps.quant.portfolio.evaluate import chance_of_no_edge, deflated_sharpe, max_drawdown, sharpe
from apps.quant.portfolio.signals import FundingRank, Trend, both_weights, funding_weights, trend_weights

START = "2020-07-06"
SPLIT = "2024-01-01"
#: Sharpes of the variants tried in the first look: luck has to be measured against all of them.
EARLIER = [0.68, 0.48, 0.01, -0.61, 0.80, -1.45, 0.09, 0.33, 0.16, 0.45, 0.70, -0.19, 0.28, -0.19,
           0.83, 0.72, 0.73, 1.20, 0.90, 0.89, 0.56, 0.36, 0.31, 0.99]

TRENDS = [
    *(Trend(lookbacks) for lookbacks in ((10, 30, 60), (15, 45, 90), (30, 90, 180), (40, 120, 240), (20,), (60,), (120,))),
    Trend(coins=10), Trend(coins=30),
]
FUNDINGS = [
    *(FundingRank(days) for days in (3, 5, 10, 14)), FundingRank(share=0.2), FundingRank(share=1 / 3),
    FundingRank(coins=15), FundingRank(coins=30), FundingRank(weekday=2), FundingRank(weekday=4),
]


def judge(base: Result, double: Result, late: Result, around: list[float]) -> list[tuple[str, str, bool]]:
    r = base.returns
    before, after = sharpe(r[r.index < SPLIT]), sharpe(r[r.index >= SPLIT])
    years = r.groupby(r.index.year).sum()
    luck = chance_of_no_edge(r)
    without_best = base.by_coin.sort_values(ascending=False).iloc[3:].sum()
    neighbours = sum(s > 0 for s in around) / len(around)
    return [
        ("Sharpe after costs", f"{sharpe(r):.2f}", sharpe(r) >= 0.5),
        ("Sharpe with double costs", f"{sharpe(double.returns):.2f}", sharpe(double.returns) > 0),
        ("Sharpe before / from 2024", f"{before:.2f} / {after:.2f}", before > 0 and after > 0),
        ("Sharpe a day late", f"{sharpe(late.returns):.2f}", sharpe(late.returns) >= sharpe(r) / 2),
        ("Largest drawdown", f"{max_drawdown(r):.1%}", max_drawdown(r) <= 0.20),
        ("Years with a profit", f"{(years > 0).sum()} of {len(years)}", (years > 0).mean() >= 0.6),
        ("Chance of no edge", f"{luck:.1%}", luck <= 0.05),
        ("Neighbours with a profit", f"{sum(s > 0 for s in around)} of {len(around)}", neighbours >= 0.75),
        ("Profit without the 3 best coins", f"{without_best:+.1%}", without_best > 0),
    ]


def main(path: str) -> None:
    market = Market.load(Path(path))
    weights = {"Trend": trend_weights(market), "Funding rank": funding_weights(market), "Both": both_weights(market)}
    around = {
        "Trend": [trend_weights(market, rule) for rule in TRENDS],
        "Funding rank": [funding_weights(market, rule) for rule in FUNDINGS],
        "Both": [both_weights(market, trend=rule) for rule in TRENDS] + [both_weights(market, funding=rule) for rule in FUNDINGS],
    }
    base = {name: simulate(market, w, START) for name, w in weights.items()}
    near = {name: [sharpe(simulate(market, w, START).returns) for w in group] for name, group in around.items()}
    tried = EARLIER + [sharpe(b.returns) for b in base.values()] + [s for group in near.values() for s in group]

    for name, result in base.items():
        checks = judge(
            result, simulate(market, weights[name], START, cost=2 * COST_PER_SIDE),
            simulate(market, weights[name], START, late_days=1), near[name],
        )
        r = result.returns
        print(f"\n## {name}: {'PASSED' if all(ok for *_, ok in checks) else 'FAILED'} for paper trading")
        for label, value, ok in checks:
            print(f"  {'ok  ' if ok else 'FAIL'} {label:32} {value}")
        real = deflated_sharpe(r, tried)
        print(f"  {'ok  ' if real >= 0.95 else 'FAIL'} {'Deflated Sharpe (real money)':32} {real:.2f} over {len(tried)} variants")
        print(f"  a year: return {r.mean() * 365:.1%} = price {result.price:.1%}, funding {result.funding:.1%}, costs {result.costs:.1%};"
              f" volatility {r.std() * 365**0.5:.1%}, turnover {result.turnover:.0f}x, average size {result.gross:.2f}x")
        print("  by year:", ", ".join(f"{year} {value:+.1%}" for year, value in r.groupby(r.index.year).sum().items()))
        print("  neighbours:", " ".join(f"{s:.2f}" for s in near[name]))
    print("\ncorrelation of Trend and Funding rank:", round(base["Trend"].returns.corr(base["Funding rank"].returns), 2))
    btc = market.close["BTCUSDT"].pct_change()
    print("correlation with BTC:", {name: round(b.returns.corr(btc.reindex(b.returns.index)), 2) for name, b in base.items()})


if __name__ == "__main__":
    main(sys.argv[1])
