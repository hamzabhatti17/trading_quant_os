# Quant portfolio strategies

Strategies that hold many coins at once, sized by risk and rebalanced on a schedule, instead of one entry with a stop
and a target. Code: `apps/quant/portfolio`.

## Rules, fixed before the full test

Written and committed before the full backtest was run. An earlier quick look at the same data (daily closes, July 2020
to November 2026) compared 7 ideas and some neighbouring settings, about 27 variants in all. Trend and funding rank were
picked from it, so this test is not on unseen data. Only paper trading is.

- **Coins:** each day the 20 USDT perpetuals with the highest 30-day volume and at least 120 days of history, delisted
  coins included.
- **Trend:** average sign of the 20, 60 and 120-day return, long and short, checked daily.
- **Funding rank:** long the quarter with the lowest 7-day average funding, short the quarter with the highest, weekly
  on Monday.
- **Both:** the two with equal risk, netted into one set of positions.
- **Size:** inverse to each coin's 30-day volatility, whole portfolio scaled to 10% volatility a year from the last 60
  days, at most 3 times the capital.
- **Trading:** decided at 00:00 UTC, filled at 01:00 UTC. 0.10% per side for fees and slippage, the funding really
  paid, $10,000 capital, no orders under $50 except to close.

## Gate for paper trading (all must hold)

| Check | Needs |
|---|---|
| Sharpe after costs | at least 0.5 |
| Sharpe with double costs | above 0 |
| Sharpe before 2024 and from 2024 | both above 0 |
| Sharpe when traded a day late | at least half of normal |
| Largest drawdown | at most 20% (the Risk page limit) |
| Calendar years with a profit | at least 60% |
| Chance that the true Sharpe is 0 or less (block bootstrap) | at most 5% |
| Neighbouring settings with a profit | at least 75% |
| Profit without the 3 best coins | above 0 |

## Gate for real money

Everything above, a Deflated Sharpe Ratio of at least 0.95 counting every variant tried, and paper results that agree
with the backtest. A strategy may therefore reach paper trading without being proven: paper is the fair test.
