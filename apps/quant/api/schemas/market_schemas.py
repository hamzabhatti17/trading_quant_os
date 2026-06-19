from pydantic import BaseModel

class OHLCV(BaseModel):
    time: str
    open: float
    high: float
    low: float
    close: float
    volume: float

class MarketDataSyncRequest(BaseModel):
    symbol: str
    timeframe: str
    start_date: str
    end_date: str
    force: bool = False
