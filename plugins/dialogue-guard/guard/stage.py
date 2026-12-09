"""The stage a session is in, decided from its standing.

  none  nothing is shown
  warn  the prompt passes with a warning
  lock  every prompt of the session is refused until the lock's end time

Nothing here writes a file or runs a command: the hooks record and announce a change.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
from typing import Optional

NONE, WARN, LOCK = "none", "warn", "lock"

RECENT_WINDOW = 5  # how many of the latest assessments are kept; one "looping" among them warns


@dataclass(frozen=True)
class StageChange:
    old: str
    new: str
    trigger: Optional[str]  # what the new stage rests on: "score", "unresolved_loop", "time"; None for "none"


def release_expired_lock(standing, settings, now):
    """End a lock whose time has passed: the score falls by lock_release_factor and the recent window is cleared."""
    if standing.locked_until is None or now < standing.locked_until:
        return
    standing.locked_until = None
    standing.score = round(standing.score * settings.lock_release_factor, 3)
    standing.recent_labels = []


def stage_for(standing, settings, now):
    """(stage, trigger) the standing calls for now."""
    if standing.locked_until is not None and now < standing.locked_until:
        return LOCK, "lock"
    if standing.score >= settings.thresholds.lock:
        return LOCK, "score"
    if standing.score >= settings.thresholds.warn:
        return WARN, "score"
    if "looping" in standing.recent_labels:
        return WARN, "unresolved_loop"
    if standing.continuous_hours(now) >= settings.continuous.warn_hours:
        return WARN, "time"
    return NONE, None


def move_to(standing, stage, trigger, settings, now):
    """Put the standing in the stage. Return the StageChange, or None when nothing changed.

    A lock always has an end time. A score still at the lock threshold after a lock has ended
    therefore starts a new lock with a new end time, and that counts as a change."""
    starts_lock = stage == LOCK and standing.locked_until is None
    if stage == standing.stage and not starts_lock:
        return None
    change = StageChange(old=standing.stage, new=stage, trigger=trigger)
    standing.stage, standing.stage_trigger = stage, trigger
    if starts_lock:
        standing.locked_until = now + timedelta(minutes=settings.lock_minutes)
    return change
