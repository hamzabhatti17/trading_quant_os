import asyncio, sys
sys.path.insert(0, '.')
from sqlalchemy import text
from apps.quant.utils.db import get_session

async def check():
    async with get_session() as s:
        r = await s.execute(text("SELECT count(*) FROM market_data"))
        print(f"Total rows: {r.scalar()}")
        
        r = await s.execute(text("SELECT pair, count(*) as cnt FROM market_data GROUP BY pair ORDER BY pair"))
        for row in r.fetchall():
            print(f"  {row[0]}: {row[1]} candles")

asyncio.run(check())
