"""Read-only timing primitive for future recorded replay."""


def relative_replay_time(boot_us, origin_boot_us):
    """Convert ordered boot microseconds to relative milliseconds, never UTC."""
    if any(type(value) is not int or value < 0 for value in (boot_us, origin_boot_us)):
        raise ValueError("invalid-boot-time")
    if boot_us < origin_boot_us:
        return {"sourceType": "recorded", "clockDomain": "unknown", "relativeTimeMs": None, "sourceUtcMs": None, "clockUncertaintyMs": None, "reason": "clock-reset-or-out-of-order"}
    return {"sourceType": "recorded", "clockDomain": "relative-replay", "relativeTimeMs": (boot_us - origin_boot_us) / 1000, "sourceUtcMs": None, "clockUncertaintyMs": None, "reason": None}
