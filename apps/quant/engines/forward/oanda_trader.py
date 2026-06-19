"""
OANDA paper trader for forex pairs.
Uses OANDA pricing stream (Server-Sent Events).
Builds 1h candles from price ticks.
Extends BasePaperTrader.
"""

import asyncio
import httpx
from datetime import datetime, timezone, timedelta
from loguru import logger

from apps.quant.engines.forward.base_trader import BasePaperTrader
from apps.quant.data.storage import store_ohlcv_batch
from apps.quant.utils.db import get_session
from apps.quant.config import settings
from apps.quant.config.pairs import PAIRS


class CandleBuilder:
    """
    Builds OHLCV candles from price ticks.
    Closes candle when a tick arrives in a new 1-hour period.
    """
    def __init__(self, pair: str):
        self.pair = pair
        self.reset()

    def reset(self):
        self._open = self._high = self._low = self._close = self._volume = None
        self._candle_hour: int | None = None
        self._candle_date_str: str | None = None

    def process_tick(self, price: float, tick_time: datetime) -> dict | None:
        """
        Process a price tick. Returns a completed candle dict if an hour boundary was crossed,
        else returns None.
        """
        tick_hour     = tick_time.hour
        tick_date_str = tick_time.strftime("%Y-%m-%d")

        if self._candle_hour is None:
            # First tick — start new candle
            self._open = self._high = self._low = self._close = price
            self._volume = 0.0
            self._candle_hour = tick_hour
            self._candle_date_str = tick_date_str
            return None

        if tick_hour != self._candle_hour or tick_date_str != self._candle_date_str:
            # Hour boundary crossed — complete current candle and start new one
            prev_date = tick_time.date() - timedelta(days=1)
            candle_time = datetime(
                prev_date.year, prev_date.month, prev_date.day,
                self._candle_hour, 0, 0, tzinfo=timezone.utc,
            )

            completed = {
                "time":   candle_time,
                "open":   self._open,
                "high":   self._high,
                "low":    self._low,
                "close":  self._close,
                "volume": self._volume,
            }
            # Start next candle
            self._open = self._high = self._low = self._close = price
            self._volume = 0.0
            self._candle_hour     = tick_hour
            self._candle_date_str = tick_date_str
            return completed

        # Same hour — update current candle
        self._high  = max(self._high,  price)
        self._low   = min(self._low,   price)
        self._close = price
        self._volume += 1.0  # count ticks as volume
        return None


class OANDAPaperTrader(BasePaperTrader):
    """
    OANDA paper trader.
    Streams price ticks → builds 1h candles → calls on_candle_close.
    Only starts if OANDA_API_KEY is configured.
    """

    STREAM_BASE = "https://stream-fxpractice.oanda.com"   # practice account
    RECONNECT_DELAYS = [2, 4, 8, 16, 32, 60]

    def __init__(self, pairs: list[str], strategies: list[dict]):
        super().__init__(pairs, strategies)
        self._candle_builders = {p: CandleBuilder(p) for p in pairs}
        self._reconnect_count = 0
        self._connected = False

    def _pair_to_oanda(self, pair: str) -> str:
        """EURUSD → EUR_USD"""
        if pair in PAIRS:
            return PAIRS[pair].source_symbol
        return pair[:3] + "_" + pair[3:]

    async def start(self) -> None:
        if not settings.OANDA_API_KEY:
            logger.warning("OANDA_API_KEY not configured — forex paper trading disabled")
            return

        self._running = True
        logger.info(f"OANDAPaperTrader starting — {len(self.pairs)} pairs")
        await self._preload_candle_buffers()
        asyncio.create_task(self._stream_loop())

    async def stop(self) -> None:
        self._running = False
        self._connected = False
        logger.info("OANDAPaperTrader stopped")

    async def is_connected(self) -> bool:
        return self._connected

    async def _preload_candle_buffers(self) -> None:
        """Load last 200 1h candles from DB."""
        now   = datetime.now(timezone.utc)
        start = now - timedelta(days=10)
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
                    logger.info(f"OANDA: preloaded {len(candles)} candles for {pair}")
            except Exception as e:
                logger.warning(f"OANDA preload failed {pair}: {e}")

    async def _stream_loop(self) -> None:
        """Price stream loop with reconnection."""
        instruments = ",".join(self._pair_to_oanda(p) for p in self.pairs)
        url = f"{self.STREAM_BASE}/v3/accounts/{settings.OANDA_ACCOUNT_ID}/pricing/stream"
        headers = {"Authorization": f"Bearer {settings.OANDA_API_KEY}"}
        params  = {"instruments": instruments}

        while self._running:
            logger.info(f"Connecting to OANDA pricing stream: {instruments}")
            try:
                async with httpx.AsyncClient(timeout=None) as client:
                    async with client.stream("GET", url, headers=headers, params=params) as resp:
                        if resp.status_code != 200:
                            logger.error(f"OANDA stream HTTP {resp.status_code}")
                            await asyncio.sleep(5)
                            continue

                        self._connected = True
                        self._reconnect_count = 0
                        logger.info("OANDA pricing stream connected")

                        async for line in resp.aiter_lines():
                            if not self._running:
                                break
                            if not line.strip():
                                continue
                            try:
                                import json
                                data = json.loads(line)
                                await self._process_tick(data)
                            except Exception as e:
                                logger.error(f"OANDA tick parse error: {e}")

            except Exception as e:
                if not self._running:
                    break
                delay = self.RECONNECT_DELAYS[
                    min(self._reconnect_count, len(self.RECONNECT_DELAYS) - 1)
                ]
                logger.warning(f"OANDA stream disconnected ({e}) — retrying in {delay}s")
                self._reconnect_count += 1
                self._connected = False
                await asyncio.sleep(delay)

    async def _process_tick(self, data: dict) -> None:
        """Parse OANDA pricing tick and build candles."""
        if data.get("type") != "PRICE":
            return

        instrument = data.get("instrument", "")
        # Convert EUR_USD → EURUSD
        pair = instrument.replace("_", "")

        if pair not in self.pairs:
            return

        bids = data.get("bids", [])
        asks = data.get("asks", [])
        if not bids or not asks:
            return

        bid   = float(bids[0]["price"])
        ask   = float(asks[0]["price"])
        mid   = (bid + ask) / 2
        ttime = datetime.strptime(
            data["time"][:19], "%Y-%m-%dT%H:%M:%S"
        ).replace(tzinfo=timezone.utc)

        # Update R tracking with latest mid price
        await self.state.update_price(pair, mid)

        # Build candle
        completed_candle = self._candle_builders[pair].process_tick(mid, ttime)
        if completed_candle:
            # Store to DB
            try:
                async with get_session() as db:
                    await store_ohlcv_batch([completed_candle], pair, "1h", db)
            except Exception as e:
                logger.warning(f"Failed to store OANDA candle {pair}: {e}")
            # Run base class trade logic
            await self.on_candle_close(pair, completed_candle)

    def get_status(self) -> dict:
        return {
            "running": self._running,
            "connected": self._connected,
            "reconnect_count": self._reconnect_count,
            "pairs": self.pairs,
        }
