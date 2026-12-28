import json
import sys
import traceback
from typing import Any
from loguru import logger
from apps.quant.config import settings

# 1. Remove the default standard handler
logger.remove()

def custom_serializer(record: Any) -> str:
    # Build a clean JSON record matching the key requirements
    log_record = {
        "time": record["time"].isoformat(),
        "level": record["level"].name,
        "service": "quant",
        "name": record["extra"].get("name", record["name"]),
        "function": record["function"],
        "line": record["line"],
        "message": record["message"]
    }
    extra = {key: value for key, value in record["extra"].items() if key not in ("name", "json")}
    if extra:
        log_record["extra"] = extra
    if record["exception"]:
        log_record["exception"] = {
            "type": record["exception"].type.__name__ if record["exception"].type else "Exception",
            "value": str(record["exception"].value),
            "traceback": "".join(
                traceback.format_exception(
                    record["exception"].type,
                    record["exception"].value,
                    record["exception"].traceback,
                )
            ),
        }
    # Loguru formats the returned text once more, so the JSON itself (full of
    # braces) must not be in it.
    record["extra"]["json"] = json.dumps(log_record, default=str)
    return "{extra[json]}\n"

# 2. Add appropriate handler based on the environment
if settings.NODE_ENV == "production":
    logger.add(sys.stderr, format=custom_serializer, level=settings.LOG_LEVEL.upper())
else:
    dev_format = (
        "<green>{time:YYYY-MM-DD HH:mm:ss.SSS}</green> | "
        "<level>{level: <8}</level> | "
        "<cyan>service='quant'</cyan> | "
        "<cyan>{extra[name]}</cyan>:<cyan>{function}</cyan>:<cyan>{line}</cyan> - "
        "<level>{message}</level>"
    )
    # Default configure with 'quant' bound name
    logger.configure(extra={"name": "quant"})
    logger.add(sys.stderr, format=dev_format, level=settings.LOG_LEVEL.upper(), colorize=True)

def get_logger(name: str) -> Any:
    """Return a module-specific logger with bound context name."""
    return logger.bind(name=name)

# Export standard logger
logger = logger
