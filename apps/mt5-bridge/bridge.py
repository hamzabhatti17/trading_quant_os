"""
MT5 bridge — feeds MetaTrader 5 candles into quant-os.

Runs on Windows next to a logged-in MetaTrader 5 terminal. It reads OHLCV bars
from the terminal and pushes them to the quant-os API
(POST /api/market-data/ingest), which stores them in the market_data table that
the backtester, scanner and charts already read.

    python bridge.py              # backfill what is missing, then stream closed candles
    python bridge.py --backfill   # backfill only, then exit
    python bridge.py --check      # connect, show resolved symbols and time offset, exit

Configuration comes from environment variables (see .env.example). The repo
root .env is loaded too, so INTERNAL_API_KEY does not need to be copied.
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests
from dotenv import load_dotenv

try:
    import MetaTrader5 as mt5
except ImportError:  # pragma: no cover - only on machines without the package
    sys.exit(
        "MetaTrader5 package not found. It only installs on Windows Python:\n"
        "    pip install -r requirements.txt"
    )

HERE = Path(__file__).resolve().parent
load_dotenv(HERE / ".env")
load_dotenv(HERE.parent.parent / ".env")  # repo root — does not override the above

log = logging.getLogger("mt5-bridge")

TIMEFRAMES = {
    "1m": (mt5.TIMEFRAME_M1, 60),
    "5m": (mt5.TIMEFRAME_M5, 300),
    "15m": (mt5.TIMEFRAME_M15, 900),
    "1h": (mt5.TIMEFRAME_H1, 3600),
    "4h": (mt5.TIMEFRAME_H4, 14400),
    "1d": (mt5.TIMEFRAME_D1, 86400),
    "1w": (mt5.TIMEFRAME_W1, 604800),
}

# How far back to backfill per timeframe (days). Brokers keep less history on
# small timeframes, so asking for more just returns what they have.
DEFAULT_HISTORY_DAYS = {
    "1m": 30,
    "5m": 180,
    "15m": 365,
    "1h": 365 * 3,
    "4h": 365 * 6,
    "1d": 365 * 10,
    "1w": 365 * 15,
}

# Broker symbol names to try for each internal pair, before falling back to a
# prefix search (covers suffixes like XAUUSDm, XAUUSD.a, BTCUSD#).
SYMBOL_ALIASES = {
    "XAUUSD": ["XAUUSD", "GOLD"],
    "BTCUSD": ["BTCUSD", "BTCUSDT", "BITCOIN"],
}

BATCH_SIZE = 1000   # candles per API request (API accepts up to 2000)
CHUNK_BARS = 5000   # bars per MT5 history request


# ── Configuration ────────────────────────────────────────────────────────────


def env(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


class Config:
    def __init__(self) -> None:
        self.api_url = env("BRIDGE_API_URL", "http://localhost:4000/api").rstrip("/")
        self.api_key = env("INTERNAL_API_KEY")
        self.pairs = [p.strip().upper() for p in env("MT5_PAIRS", "XAUUSD,BTCUSD").split(",") if p.strip()]
        self.timeframes = [t.strip() for t in env("MT5_TIMEFRAMES", "5m,15m,1h,4h,1d").split(",") if t.strip()]
        self.symbol_map = dict(
            item.split("=", 1) for item in env("MT5_SYMBOL_MAP").split(",") if "=" in item
        )
        self.tz_mode = env("MT5_TZ_MODE", "eet").lower()
        self.poll_seconds = max(2, int(env("MT5_POLL_SECONDS", "10")))
        self.terminal_path = env("MT5_TERMINAL_PATH")
        self.login = env("MT5_LOGIN")
        self.password = env("MT5_PASSWORD")
        self.server = env("MT5_SERVER")

        unknown = [t for t in self.timeframes if t not in TIMEFRAMES]
        if unknown:
            sys.exit(f"Unknown timeframe(s) in MT5_TIMEFRAMES: {unknown}. Allowed: {list(TIMEFRAMES)}")
        if not self.api_key:
            sys.exit("INTERNAL_API_KEY is not set (repo root .env or apps/mt5-bridge/.env).")


# ── Broker time → UTC ────────────────────────────────────────────────────────
#
# MT5 reports bar times in the broker's *server* time, encoded as if it were
# UTC. They have to be shifted back to real UTC before storing.


class ServerClock:
    """Converts MT5 server timestamps to UTC epoch seconds."""

    def __init__(self, mode: str, probe_symbols: list[str]) -> None:
        self.mode = mode
        self.fixed_offset = 0
        self._ny = None

        if mode == "eet":
            # Most forex/CFD brokers: UTC+2 in winter, UTC+3 while the US is on
            # daylight time, i.e. always New York time + 7h (daily bar opens at
            # the 17:00 New York close). Handles the DST switch in history.
            from zoneinfo import ZoneInfo

            self._ny = ZoneInfo("America/New_York")
        elif mode == "auto":
            # Only trustworthy while the market is open: a stale tick (weekend,
            # holiday) makes the measured offset meaningless.
            offset = self._detect_offset(probe_symbols)
            if abs(offset) > 14 * 3600:
                log.warning(
                    "Auto offset %+.1fh is impossible — the last tick is old (market closed). "
                    "Falling back to 'eet'.",
                    offset / 3600,
                )
                from zoneinfo import ZoneInfo

                self._ny = ZoneInfo("America/New_York")
            else:
                self.fixed_offset = offset
        else:
            try:
                self.fixed_offset = int(float(mode) * 3600)
            except ValueError:
                sys.exit(f"MT5_TZ_MODE must be 'auto', 'eet' or a number of hours, got {mode!r}")

    @staticmethod
    def _detect_offset(symbols: list[str]) -> int:
        """Compare the freshest tick's server time with the PC clock."""
        now = time.time()
        best: float | None = None
        for symbol in symbols:
            tick = mt5.symbol_info_tick(symbol)
            if tick is None or not tick.time:
                continue
            diff = tick.time - now
            # The freshest tick has the largest (server - utc) difference.
            if best is None or diff > best:
                best = diff
        if best is None:
            sys.exit("Could not read a tick from MT5 to detect the server time offset.")
        return round(best / 1800) * 1800  # snap to 30 minutes

    def to_utc(self, server_epoch: int) -> int:
        if self._ny is None:
            return int(server_epoch) - self.fixed_offset
        naive_server = datetime.fromtimestamp(int(server_epoch), tz=timezone.utc).replace(tzinfo=None)
        ny_local = (naive_server - timedelta(hours=7)).replace(tzinfo=self._ny)
        return int(ny_local.timestamp())

    def to_server(self, utc_epoch: int) -> int:
        if self._ny is None:
            return int(utc_epoch) + self.fixed_offset
        ny_local = datetime.fromtimestamp(int(utc_epoch), tz=self._ny).replace(tzinfo=None)
        return int((ny_local + timedelta(hours=7)).replace(tzinfo=timezone.utc).timestamp())

    def describe(self) -> str:
        if self._ny is not None:
            return "eet (UTC+2 / UTC+3 with US daylight time)"
        return f"fixed UTC{self.fixed_offset / 3600:+.1f}h ({self.mode})"


# ── MT5 helpers ──────────────────────────────────────────────────────────────


def connect(cfg: Config) -> None:
    kwargs: dict = {}
    if cfg.terminal_path:
        kwargs["path"] = cfg.terminal_path
    if cfg.login:
        kwargs.update(login=int(cfg.login), password=cfg.password, server=cfg.server)
    if not mt5.initialize(**kwargs):
        sys.exit(
            f"MT5 initialize failed: {mt5.last_error()}\n"
            "Open the MetaTrader 5 terminal and log in to an account first."
        )
    account = mt5.account_info()
    terminal = mt5.terminal_info()
    log.info(
        "Connected to MT5 — server=%s, connected=%s",
        account.server if account else "?",
        terminal.connected if terminal else "?",
    )


def resolve_symbol(pair: str, cfg: Config) -> str | None:
    """Find the broker's name for an internal pair and enable it in Market Watch."""
    candidates = []
    if pair in cfg.symbol_map:
        candidates.append(cfg.symbol_map[pair])
    candidates += SYMBOL_ALIASES.get(pair, [pair])

    for name in candidates:
        if mt5.symbol_info(name) is not None and mt5.symbol_select(name, True):
            return name

    # Prefix search for suffixed names (XAUUSDm, BTCUSD.a ...) — shortest wins.
    for base in SYMBOL_ALIASES.get(pair, [pair]):
        matches = sorted((s.name for s in (mt5.symbols_get(f"{base}*") or [])), key=len)
        for name in matches:
            if mt5.symbol_select(name, True):
                return name
    return None


def to_candles(rates, clock: ServerClock) -> list[dict]:
    candles = []
    for r in rates:
        o, h, l, c = float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"])
        if min(o, h, l, c) <= 0:
            continue
        candles.append(
            {
                "time": clock.to_utc(int(r["time"])),
                "open": o,
                "high": h,
                "low": l,
                "close": c,
                "volume": float(r["tick_volume"]),
            }
        )
    return candles


# ── API client ───────────────────────────────────────────────────────────────


class Api:
    def __init__(self, cfg: Config) -> None:
        self.base = cfg.api_url
        self.session = requests.Session()
        self.session.headers.update({"x-internal-key": cfg.api_key})

    def latest(self, pair: str, timeframe: str) -> int | None:
        """UTC epoch of the newest stored candle, or None when there is none."""
        res = self.session.get(
            f"{self.base}/market-data/ingest/latest",
            params={"pair": pair, "timeframe": timeframe},
            timeout=30,
        )
        res.raise_for_status()
        latest = res.json()["data"]["latest"]
        if not latest:
            return None
        return int(datetime.fromisoformat(latest.replace("Z", "+00:00")).timestamp())

    def ingest(self, pair: str, timeframe: str, candles: list[dict]) -> int:
        written = 0
        for i in range(0, len(candles), BATCH_SIZE):
            batch = candles[i : i + BATCH_SIZE]
            for attempt in range(1, 6):
                try:
                    res = self.session.post(
                        f"{self.base}/market-data/ingest",
                        json={"pair": pair, "timeframe": timeframe, "source": "mt5", "candles": batch},
                        timeout=60,
                    )
                    if res.status_code in (400, 401):
                        sys.exit(f"API rejected the request ({res.status_code}): {res.text}")
                    res.raise_for_status()
                    written += res.json()["data"]["written"]
                    break
                except requests.RequestException as exc:
                    if attempt == 5:
                        raise
                    wait = 2**attempt
                    log.warning("Ingest failed (%s) — retry %d/5 in %ds", exc, attempt, wait)
                    time.sleep(wait)
        return written


# ── Backfill & live loop ─────────────────────────────────────────────────────


def backfill(pair: str, symbol: str, tf: str, api: Api, clock: ServerClock) -> int:
    """Send every closed bar newer than what the API already has."""
    mt5_tf, tf_seconds = TIMEFRAMES[tf]
    now_utc = int(time.time())

    latest = api.latest(pair, tf)
    if latest is None:
        days = int(env(f"MT5_HISTORY_DAYS_{tf.upper()}", str(DEFAULT_HISTORY_DAYS[tf])))
        since_utc = now_utc - days * 86400
    else:
        since_utc = latest - 2 * tf_seconds  # small overlap; the API upserts

    since_server = clock.to_server(since_utc)
    total = 0
    pos = 1  # position 0 is the candle still forming — skip it
    while True:
        rates = mt5.copy_rates_from_pos(symbol, mt5_tf, pos, CHUNK_BARS)
        if rates is None or len(rates) == 0:
            break
        wanted = rates[rates["time"] >= since_server]
        if len(wanted):
            total += api.ingest(pair, tf, to_candles(wanted, clock))
        if len(wanted) < len(rates) or len(rates) < CHUNK_BARS:
            break  # reached the cutoff, or the end of the broker's history
        pos += CHUNK_BARS

    log.info("[%s %s] backfill wrote %d candles (broker symbol %s)", pair, tf, total, symbol)
    return total


def stream(pairs: dict[str, str], cfg: Config, api: Api, clock: ServerClock) -> None:
    """Poll MT5 and push each candle once it has closed."""
    last_sent: dict[tuple[str, str], int] = {}
    log.info("Live: polling every %ds for closed candles. Ctrl+C to stop.", cfg.poll_seconds)

    while True:
        if mt5.terminal_info() is None:
            log.warning("Lost the MT5 terminal — reconnecting")
            mt5.shutdown()
            time.sleep(5)
            mt5.initialize()
            continue

        for pair, symbol in pairs.items():
            for tf in cfg.timeframes:
                mt5_tf, _ = TIMEFRAMES[tf]
                try:
                    rates = mt5.copy_rates_from_pos(symbol, mt5_tf, 1, 3)  # last 3 closed bars
                    if rates is None or len(rates) == 0:
                        continue
                    key = (pair, tf)
                    newest = int(rates[-1]["time"])
                    if last_sent.get(key) == newest:
                        continue
                    fresh = rates[rates["time"] > last_sent.get(key, 0)]
                    api.ingest(pair, tf, to_candles(fresh, clock))
                    if key in last_sent:
                        log.info("[%s %s] new candle close=%s", pair, tf, float(rates[-1]["close"]))
                    last_sent[key] = newest
                except requests.RequestException as exc:
                    log.error("[%s %s] could not reach the API: %s", pair, tf, exc)
        time.sleep(cfg.poll_seconds)


def main() -> None:
    parser = argparse.ArgumentParser(description="Feed MT5 candles into quant-os")
    parser.add_argument("--backfill", action="store_true", help="backfill history, then exit")
    parser.add_argument("--check", action="store_true", help="show connection info and exit")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    cfg = Config()
    connect(cfg)

    try:
        pairs: dict[str, str] = {}
        for pair in cfg.pairs:
            symbol = resolve_symbol(pair, cfg)
            if symbol is None:
                log.error("%s: no matching symbol at this broker — set MT5_SYMBOL_MAP=%s=<name>", pair, pair)
                continue
            pairs[pair] = symbol
            log.info("%s -> broker symbol %s", pair, symbol)
        if not pairs:
            sys.exit("No symbols resolved; nothing to do.")

        clock = ServerClock(cfg.tz_mode, list(pairs.values()))
        log.info("Server time handling: %s", clock.describe())

        if args.check:
            for pair, symbol in pairs.items():
                for tf in cfg.timeframes:
                    rates = mt5.copy_rates_from_pos(symbol, TIMEFRAMES[tf][0], 1, 1)
                    if rates is None or len(rates) == 0:
                        log.info("[%s %s] no bars available", pair, tf)
                        continue
                    utc = datetime.fromtimestamp(clock.to_utc(int(rates[0]["time"])), tz=timezone.utc)
                    log.info("[%s %s] last closed bar %s UTC close=%s", pair, tf, utc.isoformat(), float(rates[0]["close"]))
            return

        api = Api(cfg)
        for pair, symbol in pairs.items():
            for tf in cfg.timeframes:
                backfill(pair, symbol, tf, api, clock)

        if not args.backfill:
            stream(pairs, cfg, api, clock)
    except KeyboardInterrupt:
        log.info("Stopped.")
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    main()
