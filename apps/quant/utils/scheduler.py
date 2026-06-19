from apps.quant.utils.logger import get_logger

logger = get_logger("scheduler")


def is_scheduler_running() -> bool:
    """Check whether the main APScheduler instance (from scheduler.jobs) is currently active."""
    # Import here to avoid circular imports — scheduler/jobs.py imports from this module
    # indirectly via other utils, so we defer the import to call time.
    try:
        from apps.quant.scheduler.jobs import scheduler  # noqa: PLC0415
        return bool(scheduler.running)
    except Exception:
        return False
