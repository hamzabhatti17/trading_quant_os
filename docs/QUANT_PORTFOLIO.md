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

## Result, 6 July 2020 to 30 November 2026

All three pass the gate for paper trading. None passes the gate for real money.

| | Trend | Funding rank | Both |
|---|---|---|---|
| Sharpe after costs | 0.80 | 1.14 | 1.32 |
| Sharpe with double costs | 0.50 | 0.91 | 0.97 |
| Sharpe before / from 2024 | 0.95 / 0.62 | 0.89 / 1.47 | 1.30 / 1.34 |
| Sharpe a day late | 0.85 | 1.16 | 1.40 |
| Return a year | 8.7% | 12.0% | 14.3% |
| Largest drawdown | 19.5% | 16.7% | 15.5% |
| Years with a profit | 5 of 7 | 6 of 7 | 6 of 7 |
| Chance of no edge | 1.9% | 0.6% | under 0.1% |
| Neighbours with a profit | 9 of 9 | 10 of 10 | 19 of 19 |
| Deflated Sharpe, 65 variants (needs 0.95) | 0.15 | 0.43 | 0.61 |

"Both" goes to paper trading.

**One correction after the first run.** The coins included perpetuals on stocks and commodities, and the 8-for-1 split
of SanDisk on 2026-11-20 counted as a profit on a short. Only coins are used now (`not_coins`). The first run gave "Both" a
Sharpe of 1.25; it passed and failed the same checks.

**Expect less than the table:**

- Monday is a lucky day for funding rank. By weekday the Sharpe is 0.51 to 1.36; averaged over all seven it is 1.02,
  and 1.28 for "Both".
- One coin made 7% in one day (ALPACA, 2025-04-30). Without the 10 best days "Both" has a Sharpe of 0.99.
- 2022 lost 5.7%, and funding rank made only 1.1% in 2026 so far.
- The ideas were chosen on this same data. The "chance of no edge" does not include that; the Deflated Sharpe does.
- Fills assume 0.10% per side for every coin. Small coins in a squeeze cost more.

Repeat it: `python -m apps.quant.portfolio.data data.npz` (about 20 minutes), then `python -m apps.quant.portfolio.run data.npz`.
