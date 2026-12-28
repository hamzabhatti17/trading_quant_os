from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables or .env file."""

    DATABASE_URL: str = Field(..., description="PostgreSQL/TimescaleDB connection string")
    REDIS_URL: str = Field(..., description="Redis connection URL for queues and pub/sub")
    API_BASE_URL: str = Field(
        "http://localhost:3001",
        description="Base URL of the central Fastify API service",
    )
    LOG_LEVEL: str = Field("INFO", description="Minimum log level (DEBUG|INFO|WARNING|ERROR)")
    NODE_ENV: str = Field(
        "development",
        description="Runtime environment identifier (development|production)",
    )
    BINANCE_API_KEY: str = Field(
        "",
        description="Binance API key - optional; public data endpoints work without it",
    )
    OANDA_API_KEY: str = Field(
        "",
        description="OANDA v20 REST API access token for forex/gold data",
    )
    OANDA_ACCOUNT_ID: str = Field(
        "",
        description="OANDA account ID associated with the API key",
    )
    INTERNAL_API_KEY: str = Field(
        ...,
        description="Shared secret for internal service-to-service calls. Must be 32+ chars. Set via INTERNAL_API_KEY env var.",
    )
    # Service-account credentials for the engine's outbound API calls.
    # Used by api_client._ensure_authenticated to obtain a JWT bearer token.
    QUANT_ENGINE_EMAIL: str = Field(
        "admin@quantos.local",
        description="Service-account email used by the engine to call back into the API",
    )
    QUANT_ENGINE_PASSWORD: str = Field(
        "admin123",
        description="Service-account password for QUANT_ENGINE_EMAIL",
    )

    TELEGRAM_BOT_TOKEN: str = Field(
        "", description="Bot that sends alerts; the engine uses it only when the API is down"
    )

    # Pydantic v2 style settings config
    model_config = SettingsConfigDict(env_file='.env', extra='ignore')


settings = Settings()
