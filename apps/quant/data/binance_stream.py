"""
Real-time Binance candle feed.

One combined WebSocket subscribes to the kline streams of every Binance-sourced
pair on every configured timeframe and writes each candle to market_data the
moment it closes. On every (re)connect the gap since the last stored candle is
filled over REST, so a restart or a dropped connection leaves no hole.

Everything else (charts, scanner, forward-test traders, backtests) reads
market_data, so this is the only live Binance connection the engine needs.
Public market data only — no API key.

Env:
  BINANCE_STREAM_ENABLED     true | false            (default true)
  BINANCE_STREAM_TIMEFRAMES  comma list              (default 1m,5m,15m,1h,4h,1d,1w)
  BINANCE_WS_BASE            default wss://stream.binance.com:9443
  BINANCE_REST_BASE          default https://api.binance.com
"""

from __future__ import annotations

import asyncio
import json
import os
from datetime import datetime, timezone

import httpx
import websockets
from loguru import logger

from apps.quant.config.pairs import PAIRS, DataSource, get_pairs_by_source
from apps.quant.data.storage import get_latest_ohlcv, store_ohlcv_batch

RECONNECT_DELAYS = [1, 2, 4, 8, 16, 32, 60]
REST_PAGE = 1000


def _env_flag(name: str, default: bool) -> bool:
    return os.getenv(name, str(default)).strip().lower() in ("1", "true", "yes", "on")


def _kline_to_candle(open_ms: int, o, h, l, c, v) -> dict:
    return {
        "time": datetime.fromtimestamp(int(open_ms) / 1000, tz=timezone.utc),
        "open": float(o),
        "high": float(h),
        "low": float(l),
        "close": float(c),
        "volume": float(v),
    }


class BinanceCandleStream:
    def __init__(self) -> None:
        self.enabled = _env_flag("BINANCE_STREAM_ENABLED", True)
        self.timeframes = [
            tf.strip() for tf in os.getenv("BINANCE_STREAM_TIMEFRAMES", "1m,5m,15m,1h,4h,1d,1w").split(",") if tf.strip()
        ]
        self.ws_base = os.getenv("BINANCE_WS_BASE", "wss://stream.binance.com:9443").rstrip("/")
        self.rest_base = os.getenv("BINANCE_REST_BASE", "https://api.binance.com").rstrip("/")

        self.pairs = get_pairs_by_source(DataSource.BINANCE)
        # Binance symbol (BTCUSDT) -> our pair symbol
        self._symbol_to_pair = {PAIRS[p].source_symbol.replace("/", "").upper(): p for p in self.pairs}

        self._task: asyncio.Task | None = None
        self._running = False
        self._connected = False
        self._reconnects = 0
        self._stored = 0
        self._gap_filled = 0
        self._last_message_at: datetime | None = None
        self._last_closed: dict[str, datetime] = {}
        # (pair, timeframe) streams whose history is contiguous up to now. Live
        # candles are only stored for these: writing a new candle ahead of an
        # unfilled gap would hide the gap from the next start.
        self._synced: set[tuple[str, str]] = set()
        self._last_price: dict[str, float] = {}

    # ── Lifecycle ────────────────────────────────────────────────────────────

    async def start(self) -> None:
        if not self.enabled:
            logger.info("Binance candle stream disabled (BINANCE_STREAM_ENABLED=false)")
            return
        if self._running or not self.pairs or not self.timeframes:
            return
        self._running = True
        self._task = asyncio.create_task(self._run())
        logger.info(
            f"Binance candle stream starting — {len(self.pairs)} pairs x {self.timeframes}"
        )

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except (asyncio.CancelledError, Exception):
                pass
            self._task = None
        self._connected = False
        logger.info("Binance candle stream stopped")

    # ── WebSocket ────────────────────────────────────────────────────────────

    def _url(self) -> str:
        streams = "/".join(
            f"{symbol.lower()}@kline_{tf}" for symbol in self._symbol_to_pair for tf in self.timeframes
        )
        return f"{self.ws_base}/stream?streams={streams}"

    async def _run(self) -> None:
        attempt = 0
        while self._running:
            gap_task: asyncio.Task | None = None
            try:
                async with websockets.connect(
                    self._url(), ping_interval=20, ping_timeout=20, close_timeout=5, max_size=None
                ) as ws:
                    self._connected = True
                    self._synced.clear()
                    attempt = 0
                    logger.info("Binance candle stream connected")
                    # Live candles are already arriving while the gap is filled.
                    gap_task = asyncio.create_task(self._fill_gaps())
                    async for raw in ws:
                        if not self._running:
                            break
                        try:
                            await self._handle(json.loads(raw))
                        except Exception as exc:
                            logger.error(f"Binance stream: bad message ({exc})")
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                if self._running:
                    logger.warning(f"Binance candle stream disconnected: {exc}")
            finally:
                self._connected = False
                if gap_task and not gap_task.done():
                    gap_task.cancel()

            if not self._running:
                break
            delay = RECONNECT_DELAYS[min(attempt, len(RECONNECT_DELAYS) - 1)]
            attempt += 1
            self._reconnects += 1
            await asyncio.sleep(delay)

    async def _handle(self, msg: dict) -> None:
        data = msg.get("data", msg)
        kline = data.get("k")
        if not kline:
            return
        pair = self._symbol_to_pair.get(str(kline.get("s", "")).upper())
        if pair is None:
            return

        self._last_message_at = datetime.now(timezone.utc)
        self._last_price[pair] = float(kline["c"])
        if not kline.get("x"):
            return  # candle still forming

        tf = kline["i"]
        if (pair, tf) not in self._synced:
            return  # the gap fill will pick this candle up
        candle = _kline_to_candle(kline["t"], kline["o"], kline["h"], kline["l"], kline["c"], kline["v"])
        await store_ohlcv_batch([candle], pair, tf, overwrite=True)
        self._stored += 1
        self._last_closed[f"{pair}:{tf}"] = candle["time"]

    # ── REST gap fill ────────────────────────────────────────────────────────

    async def _fill_gaps(self) -> None:
        try:
            async with httpx.AsyncClient(base_url=self.rest_base, timeout=20) as client:
                for symbol, pair in self._symbol_to_pair.items():
                    for tf in self.timeframes:
                        try:
                            self._gap_filled += await self._fill_gap(client, symbol, pair, tf)
                        except Exception as exc:
                            logger.warning(f"Binance gap fill failed for {pair} {tf}: {exc}")
                        await asyncio.sleep(0.1)
            logger.info(f"Binance gap fill done — {self._gap_filled} candles added so far")
        except asyncio.CancelledError:
            pass

    async def _fill_gap(self, client: httpx.AsyncClient, symbol: str, pair: str, tf: str) -> int:
        """Fetch every closed candle after the newest stored one, then go live."""
        latest = await get_latest_ohlcv(pair, tf, limit=1)
        start_ms: int | None = None
        if not latest.empty:
            start_ms = int(latest["time"].iloc[-1].timestamp() * 1000)

        added = 0
        while True:
            rows, sent, last_ms = await self._fetch_and_store(client, symbol, pair, tf, start_ms)
            added += sent
            caught_up = start_ms is None or len(rows) < REST_PAGE
            start_ms = last_ms if last_ms is not None else start_ms
            if caught_up:
                break  # no stored history (latest page is enough) or reached now

        # From here the stream stores this timeframe itself. One more small
        # fetch covers a candle that closed between the last page and now.
        self._synced.add((pair, tf))
        if start_ms is not None:
            _, sent, _ = await self._fetch_and_store(client, symbol, pair, tf, start_ms)
            added += sent
        return added

    async def _fetch_and_store(
        self, client: httpx.AsyncClient, symbol: str, pair: str, tf: str, start_ms: int | None
    ) -> tuple[list, int, int | None]:
        """Store closed candles newer than start_ms. Returns (rows, stored, newest stored open ms)."""
        params: dict = {"symbol": symbol, "interval": tf, "limit": REST_PAGE}
        if start_ms is not None:
            params["startTime"] = start_ms
        resp = await client.get("/api/v3/klines", params=params)
        resp.raise_for_status()
        rows = resp.json()

        now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
        closed = [r for r in rows if int(r[6]) < now_ms]  # r[6] = close time
        # The stored newest candle comes back as the first row. It is written
        # again on purpose: it may have been stored while still forming.
        fresh = [r for r in closed if start_ms is None or int(r[0]) > start_ms]
        if closed:
            candles = [_kline_to_candle(r[0], r[1], r[2], r[3], r[4], r[5]) for r in closed]
            await store_ohlcv_batch(candles, pair, tf, overwrite=True)
            self._last_closed[f"{pair}:{tf}"] = candles[-1]["time"]
        return rows, len(fresh), (int(fresh[-1][0]) if fresh else None)

    # ── One-off repair ───────────────────────────────────────────────────────

    async def repair(self, since: datetime, pairs: list[str] | None = None) -> dict[str, int]:
        """
        Re-download every closed candle from `since` and overwrite what is stored.
        Corrects candles that an older sync stored while they were still forming.
        """
        start = int(since.timestamp() * 1000)
        rewritten: dict[str, int] = {}
        async with httpx.AsyncClient(base_url=self.rest_base, timeout=30) as client:
            for symbol, pair in self._symbol_to_pair.items():
                if pairs and pair not in pairs:
                    continue
                for tf in self.timeframes:
                    start_ms, count = start, 0
                    while True:
                        rows, _, last_ms = await self._fetch_and_store(client, symbol, pair, tf, start_ms)
                        count += sum(1 for r in rows if int(r[0]) >= start_ms)
                        if len(rows) < REST_PAGE or last_ms is None:
                            break
                        start_ms = last_ms
                        await asyncio.sleep(0.05)
                    rewritten[f"{pair}:{tf}"] = count
                    print(f"{pair} {tf}: {count} candles rewritten", flush=True)
        return rewritten

    # ── Status ───────────────────────────────────────────────────────────────

    def get_status(self) -> dict:
        return {
            "enabled": self.enabled,
            "running": self._running,
            "connected": self._connected,
            "pairs": self.pairs,
            "timeframes": self.timeframes,
            "reconnects": self._reconnects,
            "candles_stored": self._stored,
            "gap_filled": self._gap_filled,
            "streams_live": len(self._synced),
            "streams_total": len(self.pairs) * len(self.timeframes),
            "last_message_at": self._last_message_at.isoformat() if self._last_message_at else None,
            "last_price": dict(self._last_price),
            "last_closed": {k: v.isoformat() for k, v in sorted(self._last_closed.items())},
        }


binance_stream = BinanceCandleStream()


if __name__ == "__main__":
    # python -m apps.quant.data.binance_stream --repair-since 2026-06-01 [--pairs BTCUSDT,ETHUSDT]
    import argparse

    parser = argparse.ArgumentParser(description="Rewrite stored Binance candles from the exchange.")
    parser.add_argument("--repair-since", required=True, help="UTC date, e.g. 2026-06-01")
    parser.add_argument("--pairs", default="", help="comma list; default all Binance pairs")
    cli = parser.parse_args()
    since_dt = datetime.fromisoformat(cli.repair_since).replace(tzinfo=timezone.utc)
    result = asyncio.run(
        BinanceCandleStream().repair(since_dt, [p.strip() for p in cli.pairs.split(",") if p.strip()] or None)
    )
    print(f"REPAIR DONE: {sum(result.values())} candles rewritten")
