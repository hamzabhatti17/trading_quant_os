# Quant OS roadmap

Source: `quant-os-must-have-features.md`, checked against the code and the live server on 2026-12-28.
Focus: crypto, BTCUSDT first. Nothing places real-money orders.

## What is actually wrong today

| Symptom | Cause (confirmed) | Fix |
|---|---|---|
| System page: Quant Engine DB, Live Data Feed, Paper Trader "DOWN" | `NEXT_PUBLIC_QUANT_ENGINE_URL` is not set on the server, so the live site calls `http://localhost:8000` on the visitor's own PC. The services themselves are up. | Proxy these calls through the API; remove browser-to-engine calls |
| "Connection: RECONNECTING" | nginx's API block does not forward the `Upgrade` header, so WebSocket gets 400 (the API itself answers 101) | Two nginx lines, plus client fallback to polling |
| Analytics errors | Page sends `type=live,paper`; `/api/signals/stats` compares it as one enum value | Accept a comma-separated list |
| Data page shows 973K candles; the database has 38.9M | Page only asks for 1h/4h/1d and its text says "31 pairs x 3 timeframes" | Show all 7 timeframes, last candle age and gaps |
| Services appear to stop | pm2 shows 3-4 restarts and 0 unstable restarts; no crash loop. The API runs in `dev` watch mode, so any file change on the server restarts it | Run a production build; add restart and uptime alerts |

Candle storage does not use BullMQ. The engine writes candles from the Binance stream directly to Postgres
and refills gaps after each restart. BullMQ runs AI analysis, exit/skip validation, health recalculation and
expiry warnings. Its `backtest` and `signal-expiry` queues exist, but no worker consumes them.

## Phase 1: Make live reliable

1. API proxy for `/paper-trading/status`, `/health/detailed` and backtest chart data; browser stops calling the engine.
2. nginx WebSocket headers for the API domain (server config change; needs approval).
3. Analytics `type` list fix.
4. Data page: 7 timeframes, last candle age, gap count, crypto pairs first.
5. Feed watchdog: alert and self-heal when a stream is silent for longer than its candle length; block new signals on stale data.
6. API in production mode instead of `pnpm dev`.
7. Engine access only through the API.
8. Queue panel on the System page: depth, failed jobs, worker heartbeat. Remove or wire up the two unused queues.

Done when: every System row is truthful, the socket stays connected, and a killed engine recovers with no missing candle.

## Phase 2: Honest backtests

1. Fees, slippage and funding, set per strategy (spot, futures taker, futures maker).
2. Stop first when stop and target fall in the same candle; expired trades keep their real profit or loss.
3. One open trade at a time, as in forward testing.
4. In-sample / out-of-sample split, walk-forward, Monte Carlo drawdown, minimum trade count.
5. Promotion gate: draft -> backtest verified -> paper -> live, enforced by the API.

Done. Notes:

- A run counts for promotion only with the strategy's own costs and its current rules and limits; the newest run per pair decides.
- Gate limits live in `apps/quant/engines/robustness.py` (backtest) and `apps/api/src/services/promotion-gate.service.ts` (paper: 30 days, 20 closed trades, positive after costs, win rate within 15 points of the backtest).
- Rules stay fixed in every walk-forward window; nothing is re-fitted.
- Funding is a flat estimate (0.01% per 8 hours), not the historical rate.

This comes before new strategies: the old backtester ignored fees and made losing strategies look good.

## Phase 3: Order book and order flow

Start early: Binance offers no free full history of order book depth, so testing can only begin once we have recorded our own.

**Done.** Notes:

- The engine keeps the full book of BTCUSDT, ETHUSDT and SOLUSDT within 1% of the price, from a snapshot plus every
  update. The best 20 levels are not enough: for BTC they reach only 0.0075% from the price, so no wall would be seen.
- `order_flow_1s` (30 days, about 1.5 GB) and `order_flow_1m` (kept): mid price, spread, depth within 0.1% and 1%,
  walls, buy and sell volume. A second without a connection gets no row.
- Charts page: order book, depth chart, walls, buy/sell of the last minute, and delta under the candles.
- Rules `volume_delta`, `book_imbalance` and `max_spread` (also as `max_spread_pct`). Without data they are false.
- Binance candles include the buy volume, so **`volume_delta` can be tested on the full history now**. Older candles
  need it filled in once: `python -m apps.quant.data.binance_stream --repair-since 2017-08-01 --pairs BTCUSDT --timeframes 4h`.
- `book_imbalance` and `max_spread` can be tested only from the day recording started. A backtest says so.

## Phase 4: Strategies

| Strategy | Levels from | Entry on | Status |
|---|---|---|---|
| BTC Trend FVG (swing) | 1d EMA50 trend | 4h | Tested: 2018-24 +61.1R, 2025-26 +1.3R after fees. Ready for paper |
| BTC Level Intraday | 4h range, previous day high/low | 15m | Tested, not good enough on BTC (below) |
| BTC Level Scalp | 1h/4h levels | 1m-5m plus order book confirmation | Template only; waits for recorded order book data |

First result for level entries on 15m (64 variants, 2018-2024; number profitable in both test periods):

| Cost per side | Profitable |
|---|---|
| Spot, 0.12% | 0 of 64 |
| Futures taker, 0.07% | 2 of 64 |
| Futures maker, 0.03% | 15 of 64 |

So intraday and scalping need futures-level fees with limit orders, and the backtest must model unfilled limit orders.
A strategy goes to paper only if it passes the Phase 2 gate; it is not seeded just to have one.

**`key_level` rule (done).** What a candle did at a level of a higher timeframe: `break`, `retest` or `sweep` of the
high or low of the last N closed candles. `timeframe: 1d, lookback: 1` is the previous day's high and low.

**Level research.** 5,832 variants per coin on BTC and ETH: 6 levels, 3 events, both sides, 3 trend filters, 3 stops,
3 targets, 2 fee levels, on 15m, 30m and 1h candles. Ranked on data before 2024-03 only.

- 15m entries: 7 % (taker) to 12 % (maker) of variants made money on BTC, 4 to 6 % after 2024-03.
- Sweeps of a level lost on average on both coins, in both directions.
- One group held on both coins: 1h entry, long only, 1d uptrend, break or retest, stop 3 ATR, target 1:3. The best of it,
  the retest of the 24-hour high (`examples/level_retest_1h_v1.json`), was fixed before the later data was opened.

The same rules in the backtester, last 30 % of each coin's history as out-of-sample:

| Coin | Trades | Profit factor in-sample | Out-of-sample | Gate |
|---|---|---|---|---|
| BTC | 406 | 1.62 | 0.92 | Failed |
| ETH | 395 | 1.55 | 0.94 | Failed |
| SOL | 271 | 1.43 | 1.18 (62 trades) | Passed |

SOL alone passing is weak evidence, because the same rules failed on the other two. The data after 2024-03 has now been
looked at, so picking another variant by its result there would not be a fair test. The next fair test is paper trading.

**Scalping fees.** Futures, stop 1.5 ATR, target 1:2, BTC in December 2026:

| Entry on | Cost per trade, taker / maker | Win rate needed, taker / maker |
|---|---|---|
| 1m | 1.45R / 0.73R | 82 % / 58 % |
| 5m | 0.55R / 0.27R | 52 % / 42 % |
| 1h | 0.11R / 0.06R | 37 % / 35 % |

So 1m entries are ruled out; 5m needs limit orders, wider stops and an edge from the order book. Forward testing does not
model unfilled limit orders yet; it must before a maker strategy goes to paper.

## Phase 5: Risk engine and alerts

1. Limits: risk per trade, daily and weekly loss, max drawdown, open positions, correlated coins.
2. Kill switch with confirmation to re-enable.
3. Pre-trade gate: stale price, spread, duplicate, news blackout (news exists today but only lowers AI confidence).
4. Paper trading passes through the same gate.
5. Telegram alerts: signals, stops, stale feed, service down.
6. Audit log of every signal, decision and setting change.
7. Positions and profit/loss page, equity and drawdown curves, strategy drift warnings.

Built. How it works:

- Paper and live trades are counted separately. Results are R x risk per trade, in % of the starting capital.
- The daily loss limit blocks until 00:00 UTC. The weekly loss and drawdown limits turn the kill switch on.
- The kill switch stops new trades only; open paper trades keep their stop and target. Turning it off needs an admin,
  the typed word RESUME and a reason, and restarts the weekly and drawdown count.
- A trade is refused when the gate cannot check it. Pairs without a recorded order book skip the spread check, and an
  unreachable news calendar does not block.
- Telegram needs `TELEGRAM_BOT_TOKEN` in `.env`, then "Connect Telegram" on the Risk page. The API watches the engine and
  the engine watches the API; nothing here can report the whole server being down.

## Phase 6: Orders on the Binance testnet

Paper trades of chosen strategies are repeated on the Binance futures testnet (play money), to measure what paper
trading cannot: rejected orders, partial fills, slippage, lost answers. The address is a constant in
`binance-testnet.ts`; there is no setting for real money.

- Entry: limit order that fills at once or is cancelled, no worse than the allowed entry drift. Size comes from the
  worst price it may fill at. Isolated margin, leverage at most 5 and low enough to keep liquidation beyond the stop.
- The row is written before the order is sent and the order id comes from the signal, so a restart or a lost answer
  never sends an order twice: the exchange is asked what happened.
- Stop and target live on the exchange. If the stop is not confirmed within 20 seconds the position is closed.
- Every 5 seconds the open trades are compared with the exchange. A position Quant OS did not open, or one of the
  wrong size, stops new orders until an admin allows them again. It is never closed automatically.
- Connecting keys, turning orders on and clearing such a stop need an admin with two-step login. "Close everything"
  needs an editor and turns the kill switch on.
- Keys and two-step login secrets are encrypted with `SECRETS_KEY` (`openssl rand -hex 32`). Losing it means
  connecting the exchange and setting up two-step login again.
- Lost authenticator: `update users set totp_enabled = false, totp_secret_enc = null where email = '...'`.

## Quant portfolio

Many coins at once, sized by risk: rules, backtest, gates and paper trading are in [QUANT_PORTFOLIO.md](QUANT_PORTFOLIO.md).

## Safety plan (from `quant-os-crypto-safety-checks.md`)

Applies to every crypto pair of the system, not only BTC, ETH and SOL.

| Phase | Content | Status |
|---|---|---|
| A | Scope lock and data integrity | Done (below) |
| B | Risk engine extensions: per-coin caps, cost-to-target gate, intraday hold limit, trade count caps, latency | Open |
| C | Dashboard security: login lockout, roles on every route, session revoke, idle timeout | Open (two-step login exists) |
| D | Liquidity heatmap tab, animated order book and order flow tab, AI tab shell | Open; waits for the reference site |
| E | AI providers panel (OpenRouter, xAI), layer checkboxes, skills, Grok X sentiment | Open; Grok pricing to check first |
| F | Testnet hardening: weight budget, time sync, dead-man switch | Open (testnet orders exist) |
| G | MT5 demo safety | Open |
| H | Live promotion: canary size, automatic demotion on drift | Open |

**Phase A (done).**

- One list of tradable pairs: every crypto pair in `apps/quant/config/pairs.py`, kept equal to `CRYPTO_PAIRS` in
  `packages/shared-types/src/universe.ts` by a test. Strategies cannot be saved with other pairs, the scanner skips
  them, the risk gate refuses them (`universe` check) and the testnet copies trades of any of them.
  Forex, gold and stocks keep their data and charts.
- The order book recorder covers every tradable pair (`ORDER_FLOW_PAIRS=all`). Snapshots load two at a time to stay
  within Binance's request weight. Expect about 5 to 6 GB for 30 days of second rows; `ORDER_FLOW_KEEP_DAYS` sets it.
  A lost update still reloads the book (update ids are checked on every message).
- Futures recorder (`apps/quant/data/derivatives_stream.py`) for every pair with a USDT perpetual:
  - `derivatives_1m`: mark and index price, coming funding rate, open interest, and liquidations added up per minute.
    A row is known at the end of its minute; `derivatives_store.load_minutes` indexes rows by that moment, so a
    backtest reading up to the signal time cannot look ahead.
  - `funding_rates`: every settled payment since 2019, then checked every hour.
  - `liquidations`: each forced close. Binance sends at most one per coin per second, so totals are a floor.
  - Open interest is read every minute; its last 29 days are filled in at start (Binance keeps no more).
  - Binance futures streams now live under `wss://fstream.binance.com/market`; the old address connects but stays silent.
- New gate check `mark_gap`: the price may be at most `max_mark_gap_pct` (default 1 %) from the futures mark price.
  Catches flash wicks. When the futures feed has sent nothing for 3 minutes, pairs it records are blocked. Pairs
  without futures data pass.
- The System page shows the futures recorder: pairs live, stale pairs, liquidations seen.

Not in Phase A: funding, open interest and liquidation rules for strategies, and the liquidation heatmap (Phase D).

## Real money (separate decision)

Only after a strategy has held up in paper trading and on the testnet. Still missing for it: a real-money adapter with
trade-only keys locked to the server's address, order updates by stream instead of every 5 seconds, and a stop that
works when this server is down for long (the exchange's own stop covers open trades, nothing covers the rest).

## Left out for now

OANDA, IBKR and Bybit adapters, forex data and corporate actions: not needed for a crypto-only system.
