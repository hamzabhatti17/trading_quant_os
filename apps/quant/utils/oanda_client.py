"""
OANDA v20 REST API client for streaming forex prices and fetching historical candles.

Supports both practice (demo) and live environments.
"""

import asyncio
import json
from datetime import datetime, timezone
from typing import Any, AsyncIterator, Optional

import aiohttp
import aiohttp_sse_client

from apps.quant.config import settings
from apps.quant.utils.logger import get_logger

logger = get_logger("oanda_client")

# OANDA API endpoints
OANDA_LIVE_STREAM = "https://stream-fxtrade.oanda.com"
OANDA_PRACTICE_STREAM = "https://stream-fxpractice.oanda.com"
OANDA_LIVE_REST = "https://api-fxtrade.oanda.com"
OANDA_PRACTICE_REST = "https://api-fxpractice.oanda.com"


class OANDAStreamClient:
    """
    Client for OANDA's Server-Sent Events (SSE) streaming API.
    Streams real-time price ticks for forex instruments.
    """

    def __init__(
        self,
        api_key: str,
        account_id: str,
        practice: bool = True,
        timeout: int = 30,
    ) -> None:
        """
        Initialize OANDA streaming client.

        Args:
            api_key: OANDA v20 REST API access token
            account_id: OANDA account ID
            practice: Use practice/demo environment (default True)
            timeout: Connection timeout in seconds
        """
        self.api_key = api_key
        self.account_id = account_id
        self.practice = practice
        self.timeout = timeout

        self.base_stream_url = OANDA_PRACTICE_STREAM if practice else OANDA_LIVE_STREAM
        self.base_rest_url = OANDA_PRACTICE_REST if practice else OANDA_LIVE_REST

        self._session: Optional[aiohttp.ClientSession] = None
        self._headers = {
            "Authorization": f"Bearer {api_key}",
            "Accept": "application/json",
        }

    async def __aenter__(self):
        """Create aiohttp session on context entry."""
        self._session = aiohttp.ClientSession(headers=self._headers)
        return self

    async def __aexit__(self, exc_type, exc_val, exc_tb):
        """Close aiohttp session on context exit."""
        if self._session:
            await self._session.close()
            self._session = None

    def convert_pair(self, pair: str) -> str:
        """
        Convert forex pair from compact format to OANDA format.
        
        Examples:
            EURUSD -> EUR_USD
            GBPUSD -> GBP_USD
            USDJPY -> USD_JPY
            EURGBP -> EUR_GBP
        """
        # Remove any existing underscores
        clean_pair = pair.replace("_", "").upper()
        
        # Handle major currency pairs (3-letter codes)
        if len(clean_pair) == 6:
            return f"{clean_pair[:3]}_{clean_pair[3:]}"
        # Handle pairs with 4 letters (like US30 for Dow Jones)
        elif len(clean_pair) == 4:
            return f"{clean_pair[:2]}_{clean_pair[2:]}"
        else:
            # Return as-is for other formats
            return clean_pair

    async def stream_prices(self, instruments: list[str]) -> AsyncIterator[dict]:
        """
        Stream real-time price ticks from OANDA via Server-Sent Events (SSE).
        
        Args:
            instruments: List of instrument symbols (e.g., ["EUR_USD", "GBP_USD"])
            
        Yields:
            dict: Price tick with keys: instrument, bid, ask, tradeable, time
            
        Raises:
            aiohttp.ClientError: On connection or HTTP errors
        """
        if not self._session:
            self._session = aiohttp.ClientSession(headers=self._headers)

        # Convert instruments to OANDA format
        oanda_instruments = [self.convert_pair(instr) for instr in instruments]
        instruments_param = ",".join(oanda_instruments)
        
        url = f"{self.base_stream_url}/v3/accounts/{self.account_id}/pricing/stream"
        params = {"instruments": instruments_param}
        
        logger.info(f"Connecting to OANDA price stream: {url} with instruments: {instruments_param}")
        
        try:
            async with aiohttp_sse_client.client.EventSource(
                url,
                session=self._session,
                params=params,
                timeout=self.timeout,
            ) as event_source:
                async for event in event_source:
                    if event.event == "price":
                        try:
                            data = json.loads(event.data)
                            yield self._parse_price_tick(data)
                        except (json.JSONDecodeError, KeyError) as e:
                            logger.warning(f"Failed to parse price event: {e}, data: {event.data}")
                    elif event.event == "heartbeat":
                        # Heartbeat keeps connection alive
                        continue
        except Exception as e:
            logger.error(f"OANDA stream error: {e}")
            raise

    def _parse_price_tick(self, data: dict) -> dict:
        """
        Parse OANDA price tick into standardized format.
        
        OANDA response format:
        {
          "type": "PRICE",
          "instrument": "EUR_USD",
          "time": "2024-01-01T12:00:00.000000000Z",
          "bids": [{"price": "1.10000", "liquidity": 1000000}],
          "asks": [{"price": "1.10010", "liquidity": 1000000}],
          "closeoutBid": "1.09990",
          "closeoutAsk": "1.10020",
          "tradeable": true
        }
        """
        instrument = data.get("instrument", "")
        # Convert back to compact format for internal use
        compact_instrument = instrument.replace("_", "")
        
        bids = data.get("bids", [])
        asks = data.get("asks", [])
        
        bid = float(bids[0]["price"]) if bids else 0.0
        ask = float(asks[0]["price"]) if asks else 0.0
        
        # Parse timestamp
        time_str = data.get("time", "")
        try:
            dt = datetime.fromisoformat(time_str.replace("Z", "+00:00"))
        except (ValueError, AttributeError):
            dt = datetime.now(timezone.utc)
        
        return {
            "instrument": compact_instrument,
            "bid": bid,
            "ask": ask,
            "mid": (bid + ask) / 2.0,
            "spread": ask - bid,
            "tradeable": data.get("tradeable", False),
            "time": dt,
            "raw": data,  # Keep raw data for debugging
        }

    async def get_candles(
        self,
        instrument: str,
        granularity: str = "H1",
        count: int = 200,
        from_time: Optional[datetime] = None,
    ) -> list[dict]:
        """
        Fetch historical OHLCV candles from OANDA REST API.
        
        Args:
            instrument: Instrument symbol (e.g., "EUR_USD")
            granularity: Candle timeframe (S5, S10, S15, S30, M1, M2, M4, M5, M10, M15, M30,
                         H1, H2, H3, H4, H6, H8, H12, D, W, M)
            count: Number of candles to fetch (max 5000)
            from_time: Start time for candles (optional)
            
        Returns:
            list[dict]: List of candle dictionaries with keys: time, open, high, low, close, volume
            
        Raises:
            aiohttp.ClientError: On HTTP errors
        """
        if not self._session:
            self._session = aiohttp.ClientSession(headers=self._headers)

        oanda_instrument = self.convert_pair(instrument)
        url = f"{self.base_rest_url}/v3/instruments/{oanda_instrument}/candles"
        
        params = {
            "granularity": granularity,
            "count": min(count, 5000),  # OANDA limit
            "price": "M",  # Midpoint candles
        }
        
        if from_time:
            params["from"] = from_time.isoformat().replace("+00:00", "Z")
        
        try:
            async with self._session.get(url, params=params) as response:
                response.raise_for_status()
                data = await response.json()
                
                candles = data.get("candles", [])
                return self._parse_candles(candles, instrument)
                
        except aiohttp.ClientError as e:
            logger.error(f"Failed to fetch OANDA candles for {instrument}: {e}")
            raise

    def _parse_candles(self, raw_candles: list[dict], instrument: str) -> list[dict]:
        """
        Parse OANDA candle data into standardized format.
        
        OANDA candle format:
        {
          "complete": true,
          "volume": 12345,
          "time": "2024-01-01T12:00:00.000000000Z",
          "mid": {
            "o": "1.10000",
            "h": "1.10100",
            "l": "1.09900",
            "c": "1.10050"
          }
        }
        """
        parsed = []
        compact_instrument = instrument.replace("_", "")
        
        for candle in raw_candles:
            if not candle.get("complete", False):
                continue  # Skip incomplete candles
                
            mid = candle.get("mid", {})
            time_str = candle.get("time", "")
            
            try:
                dt = datetime.fromisoformat(time_str.replace("Z", "+00:00"))
            except (ValueError, AttributeError):
                continue  # Skip invalid timestamps
            
            parsed.append({
                "time": dt,
                "open": float(mid.get("o", 0.0)),
                "high": float(mid.get("h", 0.0)),
                "low": float(mid.get("l", 0.0)),
                "close": float(mid.get("c", 0.0)),
                "volume": int(candle.get("volume", 0)),
                "instrument": compact_instrument,
                "complete": True,
            })
        
        return parsed

    async def get_account_summary(self) -> dict:
        """
        Fetch OANDA account summary.
        
        Returns:
            dict: Account summary including balance, margin, etc.
        """
        if not self._session:
            self._session = aiohttp.ClientSession(headers=self._headers)

        url = f"{self.base_rest_url}/v3/accounts/{self.account_id}/summary"
        
        try:
            async with self._session.get(url) as response:
                response.raise_for_status()
                return await response.json()
        except aiohttp.ClientError as e:
            logger.error(f"Failed to fetch OANDA account summary: {e}")
            raise


# Global OANDA client instance
_oanda_client: Optional[OANDAStreamClient] = None


def get_oanda_client() -> Optional[OANDAStreamClient]:
    """
    Get or create a global OANDA client instance using settings.
    Returns None if OANDA is not configured.
    """
    global _oanda_client
    
    if not settings.OANDA_API_KEY or not settings.OANDA_ACCOUNT_ID:
        logger.warning("OANDA not configured: missing API_KEY or ACCOUNT_ID")
        return None
    
    if _oanda_client is None:
        _oanda_client = OANDAStreamClient(
            api_key=settings.OANDA_API_KEY,
            account_id=settings.OANDA_ACCOUNT_ID,
            practice=True,  # Always use practice for paper trading
        )
    
    return _oanda_client