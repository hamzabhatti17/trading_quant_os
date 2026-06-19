"""
Binance WebSocket paper trader for crypto pairs.
Subscribes to combined kline_1h stream for all configured pairs.
Extends BasePaperTrader — only handles Binance data source.
"""

import asyncio
import json
import websockets
from datetime import datetime, timezone, timedelta
from loguru import logger

from apps.quant.engines.forward.base_trader import BasePaperTrader
from apps.quant.data.storage import store_ohlcv_batch
from apps.quant.utils.db import get_session


class BinancePaperTrader(BasePaperTrader):
    """
    Paper trader using Binance WebSocket kline streams.
    One WebSocket connection for all pairs (combined stream).
    """

    WS_BASE = "wss://stream.binance.com:9443/stream"
    RECONNECT_DELAYS = [1, 2, 4, 8, 16, 32, 60]  # seconds, then cap at 60

    def __init__(self, pairs: list[str], strategies: list[dict]):
        super().__init__(pairs, strategies)
        self._ws = None
        self._reconnect_count = 0
        # Forming candle (current incomplete candle per pair)
        self._forming_candle: dict[str, dict] = {}

    async def start(self) -> None:
        """Initialize candle buffers, then start WebSocket loop."""
        self._running = True
        logger.info(f"BinancePaperTrader starting — {len(self.pairs)} pairs")

        # Pre-load candle buffers from DB (last 200 candles per pair)
        await self._preload_candle_buffers()

        # Start WebSocket loop (auto-reconnects)
        asyncio.create_task(self._ws_loop())
        logger.info(f"BinancePaperTrader started")

    async def stop(self) -> None:
        self._running = False
        if self._ws:
            await self._ws.close()
        # Mark all open paper trades as expired on shutdown
        all_trades = await self.state.get_all_trades()
        for t in all_trades:
            logger.info(f"Closing open paper trade on shutdown: {t.pair}")
        logger.info("BinancePaperTrader stopped")

    async def is_connected(self) -> bool:
        return self._ws is not None and not self._ws.closed

    async def _preload_candle_buffers(self) -> None:
        """Load last 200 1h candles from DB into buffer for each pair."""
        now = datetime.now(timezone.utc)
        start = now - timedelta(days=10)  # 200+ hours back

        for pair in self.pairs:
            try:
                async with get_session() as db:
                    from apps.quant.data.storage import get_ohlcv
                    df = await get_ohlcv(pair, "1h", start, now, db)
                if not df.empty:
                    candles = [
                        {
                            "time":   idx.to_pydatetime() if hasattr(idx, "to_pydatetime") else idx,
                            "open":   float(row.open),
                            "high":   float(row.high),
                            "low":    float(row.low),
                            "close":  float(row.close),
                            "volume": float(row.volume),
                        }
                        for idx, row in df.tail(200).iterrows()
                    ]
                    self.candle_buffer[pair] = candles
                    logger.info(f"Preloaded {len(candles)} candles for {pair}")
                else:
                    logger.warning(f"No DB candles for {pair} — buffer empty, need data sync")
            except Exception as e:
                logger.error(f"Failed to preload {pair}: {e}")

    def _build_stream_url(self) -> str:
        """Build combined stream URL for all pairs."""
        # Binance expects lowercase pair symbols + @kline_1h
        streams = "/".join(f"{p.lower()}@kline_1h" for p in self.pairs)
        return f"{self.WS_BASE}?streams={streams}"

    async def _ws_loop(self) -> None:
        """WebSocket connection loop with exponential backoff reconnection."""
        while self._running:
            url = self._build_stream_url()
            logger.info(f"Connecting to Binance WebSocket: {len(self.pairs)} streams")
            try:
                async with websockets.connect(
                    url,
                    ping_interval=20,
                    ping_timeout=10,
                    close_timeout=5,
                ) as ws:
                    self._ws = ws
                    self._reconnect_count = 0
                    logger.info("Binance WebSocket connected")

                    async for raw_msg in ws:
                        if not self._running:
                            break
                        try:
                            msg = json.loads(raw_msg)
                            await self._process_message(msg)
                        except Exception as e:
                            logger.error(f"Error processing Binance message: {e}")

            except (websockets.ConnectionClosed, ConnectionError, OSError) as e:
                if not self._running:
                    break
                delay = self.RECONNECT_DELAYS[
                    min(self._reconnect_count, len(self.RECONNECT_DELAYS) - 1)
                ]
                logger.warning(
                    f"Binance WS disconnected ({e}) — reconnecting in {delay}s "
                    f"(attempt {self._reconnect_count + 1})"
                )
                self._reconnect_count += 1
                self._ws = None
                await asyncio.sleep(delay)

        logger.info("Binance WS loop exited")

    async def _process_message(self, msg: dict) -> None:
        """Parse kline message and call on_candle_close when candle is complete."""
        # Combined stream format: {"stream": "btcusdt@kline_1h", "data": {...}}
        data  = msg.get("data", msg)  # handle both combined and single stream
        kline = data.get("k", {})
        if not kline:
            return

        # Map Binance symbol to our internal symbol (e.g. BTCUSDT)
        symbol_raw = data.get("s", kline.get("s", "")).upper()
        if symbol_raw not in self.pairs:
            return

        is_closed = bool(kline.get("x", False))
        candle = {
            "time":   datetime.fromtimestamp(int(kline["t"]) / 1000, tz=timezone.utc),
            "open":   float(kline["o"]),
            "high":   float(kline["h"]),
            "low":    float(kline["l"]),
            "close":  float(kline["c"]),
            "volume": float(kline["v"]),
        }

        # Always update forming candle
        self._forming_candle[symbol_raw] = candle

        if is_closed:
            # Store to DB (for chart history)
            try:
                async with get_session() as db:
                    await store_ohlcv_batch([candle], symbol_raw, "1h", db)
            except Exception as e:
                logger.warning(f"Failed to store candle for {symbol_raw}: {e}")

            # Call base class logic (check SL/TP, run scanner)
            await self.on_candle_close(symbol_raw, candle)

    def get_status(self) -> dict:
        """For API status endpoint."""
        return {
            "running": self._running,
            "connected": self._ws is not None and not getattr(self._ws, "closed", True),
            "reconnect_count": self._reconnect_count,
            "pairs": self.pairs,
            "forming_candles": {
                p: (
                    {"close": self._forming_candle[p]["close"]}
                    if p in self._forming_candle
                    else None
                )
                for p in self.pairs
            },
        }
