import json
from typing import Any, Union
import redis.asyncio as aioredis
from apps.quant.config import settings
from apps.quant.utils.logger import get_logger

logger = get_logger("redis")

redis_client = aioredis.from_url(
    settings.REDIS_URL,
    decode_responses=True
)

async def publish(channel: str, message: Union[str, dict, Any]) -> None:
    """Publish a message or structured data to a Redis pub/sub channel for socket routing."""
    try:
        if isinstance(message, (dict, list)):
            serialized_message = json.dumps(message)
        else:
            serialized_message = str(message)
        await redis_client.publish(channel, serialized_message)
    except Exception as e:
        logger.exception(f"Failed to publish message to channel '{channel}': {e}", channel=channel)
        raise
