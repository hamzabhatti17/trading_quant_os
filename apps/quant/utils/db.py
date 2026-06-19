from contextlib import asynccontextmanager
from typing import AsyncGenerator, Any, Dict, List, Optional
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from apps.quant.config import settings
from apps.quant.utils.logger import get_logger

logger = get_logger("db")

import urllib.parse

db_url = settings.DATABASE_URL
# Map postgresql or postgres standard URI to asyncpg async driver prefix
if db_url.startswith("postgresql://"):
    db_url = db_url.replace("postgresql://", "postgresql+asyncpg://", 1)
elif db_url.startswith("postgres://"):
    db_url = db_url.replace("postgres://", "postgresql+asyncpg://", 1)

# Extract sslmode parameter if present to avoid asyncpg TypeError
parsed = urllib.parse.urlparse(db_url)
query_params = urllib.parse.parse_qs(parsed.query)
ssl_val = None
if "sslmode" in query_params:
    ssl_val = query_params.pop("sslmode")[0]

# Reconstruct URL without sslmode in query params
new_query = urllib.parse.urlencode(query_params, doseq=True)
db_url = urllib.parse.urlunparse(parsed._replace(query=new_query))

connect_args = {}
if ssl_val:
    # asyncpg expects 'ssl' parameter instead of 'sslmode'
    connect_args["ssl"] = ssl_val

engine = create_async_engine(
    db_url,
    pool_pre_ping=True,
    echo=False,
    connect_args=connect_args
)

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False
)

@asynccontextmanager
async def get_session() -> AsyncGenerator[AsyncSession, None]:
    """Async context manager that yields a SQLAlchemy async session."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception as e:
            await session.rollback()
            logger.exception(f"Database session error: {e}")
            raise

async def execute_query(query: str, params: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    """Execute raw SQL query and return mappings of the selected records."""
    async with get_session() as session:
        result = await session.execute(text(query), params or {})
        if result.returns_rows:
            return [dict(row._mapping) for row in result.all()]
        return []
