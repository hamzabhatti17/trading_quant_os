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
| Sharpe after costs | 0.85 | 1.14 | 1.34 |
| Sharpe with double costs | 0.55 | 0.91 | 0.98 |
| Sharpe before / from 2024 | 1.02 / 0.64 | 0.89 / 1.48 | 1.26 / 1.43 |
| Sharpe a day late | 0.82 | 1.17 | 1.43 |
| Return a year | 9.2% | 12.1% | 14.4% |
| Largest drawdown | 19.1% | 16.7% | 15.5% |
| Years with a profit | 5 of 7 | 6 of 7 | 6 of 7 |
| Chance of no edge | 1.6% | 0.6% | under 0.1% |
| Neighbours with a profit | 9 of 9 | 10 of 10 | 19 of 19 |
| Deflated Sharpe, 65 variants (needs 0.95) | 0.18 | 0.43 | 0.63 |

"Both" goes to paper trading.

**Two corrections after the first run.** The coins included perpetuals on stocks and commodities, and the 8-for-1 split
of SanDisk on 2026-11-20 counted as a profit on a short. Only coins are used now (`not_coins`). The first run gave "Both" a
Sharpe of 1.25. Later, new positions under $50 were left out, as the rules say; before that only changes were (1.32).
Every run passed and failed the same checks.

**Expect less than the table:**

- Monday is a lucky day for funding rank. By weekday the Sharpe is 0.52 to 1.37; averaged over all seven it is 1.00,
  and 1.28 for "Both".
- One coin made 7% in one day (ALPACA, 2025-04-30). Without the 10 best days "Both" has a Sharpe of 1.00.
- 2022 lost 5.2%, and funding rank made only 1.4% in 2026 so far.
- The ideas were chosen on this same data. The "chance of no edge" does not include that; the Deflated Sharpe does.
- Fills assume 0.10% per side for every coin. Small coins in a squeeze cost more.

Repeat it: `python -m apps.quant.portfolio.data data.npz` (about 20 minutes), then `python -m apps.quant.portfolio.run data.npz`.

## Paper trading

"Both" runs in the quant engine with $10,000 of play money (`paper.py`, page **Quant**, table `portfolio_days`).

- Every day after 01:00 UTC: weights from the finished day, by the same code as the backtest, then trades at the prices
  the real order book gives at that moment, plus a 0.05% fee. Funding is what Binance really paid since the last run.
- Quantities follow the exchange's steps. A failed run is tried again every 10 minutes; one row a day, so never twice.
- The kill switch on the Risk page lets positions only get smaller. The other limits there are for single trades and do not count this account.
- An alert goes out when a day has not been traded by 02:00 UTC.

**When it agrees with the backtest** (fixed before the first trade, judged after 30 days):

| Check | Needs |
|---|---|
| Return | not below the backtest's average minus 2 standard deviations (about -5% after 30 days) |
| Fees and slippage per trade | at most 0.10%, as assumed in the backtest |
| Largest drawdown | at most 20% (counts from the first day) |
| Days missed | at most 2 |

A month tests the costs and the machinery. It cannot prove the profit: that would take years, which is why the real-money
gate stays as it is.
