from datetime import datetime, timezone

def is_session_active(candle_time: datetime, allowed_sessions: list[str]) -> bool:
    """
    Checks if a specific market session is active at a given UTC date.
    Same logic as shared-utils session-detector but in Python.
    
    Session Ranges (UTC minutes from midnight):
    - Asian: 00:00 - 09:00 UTC (0 to 540 minutes)
    - London: 08:00 - 17:00 UTC (480 to 1020 minutes)
    - New York (NY): 13:00 - 22:00 UTC (780 to 1320 minutes)
    - Overlap: 13:00 - 17:00 UTC (780 to 1020 minutes)
    - Off: 22:00 - 24:00 UTC (1320 to 1440 minutes)
    """
    # Normalize candle_time to UTC if timezone-aware, otherwise treat as UTC naive
    dt_utc = candle_time.astimezone(timezone.utc) if candle_time.tzinfo else candle_time
    time_in_minutes = dt_utc.hour * 60 + dt_utc.minute

    active_sessions = []

    # Asian: 00:00 - 09:00 UTC (0 to 540 minutes)
    if 0 <= time_in_minutes < 540:
        active_sessions.extend(["asian", "asn"])

    # London: 08:00 - 17:00 UTC (480 to 1020 minutes)
    if 480 <= time_in_minutes < 1020:
        active_sessions.extend(["london", "ldn"])

    # New York: 13:00 - 22:00 UTC (780 to 1320 minutes)
    if 780 <= time_in_minutes < 1320:
        active_sessions.extend(["new_york", "ny"])

    # Overlap: 13:00 - 17:00 UTC (780 to 1020 minutes)
    if 780 <= time_in_minutes < 1020:
        active_sessions.append("overlap")

    # Off: 22:00 - 24:00 UTC (1320 to 1440 minutes)
    if 1320 <= time_in_minutes < 1440:
        active_sessions.append("off")

    for allowed in allowed_sessions:
        if allowed.lower() in active_sessions:
            return True
            
    return False
