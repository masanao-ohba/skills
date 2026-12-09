"""state.json: what the guard remembers about each session.

A Session holds a Standing (score, stage, lock, activity: what idle time and `reset` clear) and the
bookkeeping that keeps one transcript turn from being counted twice.
"""
from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional

from . import events, files
from .stage import NONE

MAX_SESSIONS = 60  # the most recently updated sessions are kept


@dataclass
class Standing:
    """How one session stands with the guard."""
    score: float = 0.0
    stage: str = NONE
    stage_trigger: Optional[str] = None
    locked_until: Optional[datetime] = None
    unresolved_problem: Optional[str] = None  # the assessor's reason for the latest "looping"
    recent_labels: list = field(default_factory=list)  # the latest assessments, oldest first
    last_activity: Optional[datetime] = None
    run_started: Optional[datetime] = None  # start of the current continuous run of activity

    def touch(self, now, gap_minutes):
        """Record activity now; after a pause longer than gap_minutes a new continuous run starts."""
        if self.last_activity is None or (now - self.last_activity).total_seconds() > gap_minutes * 60:
            self.run_started = now
        self.last_activity = now

    def continuous_hours(self, now):
        """Hours since the current continuous run started."""
        if self.run_started is None:
            return 0.0
        return max(0.0, (now - self.run_started).total_seconds() / 3600)

    def idle_hours(self, now):
        """Hours since the last activity; None for a session with none yet."""
        if self.last_activity is None:
            return None
        return (now - self.last_activity).total_seconds() / 3600

    def to_json(self):
        return {"score": self.score, "stage": self.stage, "stage_trigger": self.stage_trigger,
                "lock_until": _text(self.locked_until), "last_loop_reason": self.unresolved_problem,
                "recent_progress": self.recent_labels, "last_activity_ts": _text(self.last_activity),
                "run_start_ts": _text(self.run_started)}

    @classmethod
    def from_json(cls, raw):
        return cls(score=float(raw["score"]), stage=raw["stage"], stage_trigger=raw["stage_trigger"],
                   locked_until=_time(raw["lock_until"]), unresolved_problem=raw["last_loop_reason"],
                   recent_labels=list(raw["recent_progress"]), last_activity=_time(raw["last_activity_ts"]),
                   run_started=_time(raw["run_start_ts"]))


@dataclass
class Session:
    id: str
    standing: Standing = field(default_factory=Standing)
    processed: list = field(default_factory=list)  # markers of the transcript turns already examined, oldest first
    last_assessed: Optional[str] = None            # key of the response the assessor judged last
    project: Optional[str] = None
    updated_at: Optional[datetime] = None

    def to_json(self):
        return {"processed": self.processed, "last_assessed_key": self.last_assessed,
                "updated_at": _text(self.updated_at), "guard": self.standing.to_json(), "project": self.project}

    @classmethod
    def from_json(cls, session_id, raw):
        return cls(id=session_id, standing=Standing.from_json(raw["guard"]), processed=list(raw["processed"]),
                   last_assessed=raw.get("last_assessed_key"), project=raw.get("project"),
                   updated_at=_time(raw.get("updated_at")))


@dataclass
class SessionStore:
    sessions: dict = field(default_factory=dict)  # session id -> Session
    last_session_id: Optional[str] = None         # the session `status` shows when none is named
    inactive_notice_shown: bool = False           # the "waiting for consent" notice is shown once
    assessor_failures: int = 0                    # assessor runs in a row that gave no usable reply
    pending_notice: Optional[str] = None          # a notice the Stop hook could not show; goes with the next prompt
    saved_at: Optional[datetime] = None

    def session(self, session_id):
        """The session with this id, created when the guard has not seen it before."""
        if session_id not in self.sessions:
            self.sessions[session_id] = Session(id=session_id)
        return self.sessions[session_id]

    def to_json(self):
        return {"schema_version": files.SCHEMA_VERSION,
                "sessions": {session.id: session.to_json() for session in self.sessions.values()},
                "last_session_id": self.last_session_id, "inactive_notice_shown": self.inactive_notice_shown,
                "assessor_failures": self.assessor_failures, "pending_notice": self.pending_notice, "updated_at": _text(self.saved_at)}

    @classmethod
    def from_json(cls, raw):
        return cls(sessions={session_id: Session.from_json(session_id, session)
                             for session_id, session in raw["sessions"].items()},
                   last_session_id=raw.get("last_session_id"),
                   inactive_notice_shown=bool(raw.get("inactive_notice_shown")),
                   assessor_failures=int(raw.get("assessor_failures") or 0),
                   pending_notice=raw.get("pending_notice"),
                   saved_at=_time(raw.get("updated_at")))


@contextmanager
def open_sessions():
    """The session store for a read-modify-write: held under the state lock, saved when the block ends
    without an error."""
    with files.state_lock():
        store = read_sessions()
        yield store
        _save(store)


def read_sessions():
    """The session store as saved. An absent file, or one of another schema version, is an empty store.

    A state.json that cannot be read is also an empty store, with an error event: scores are
    short-lived, and losing them is better than a guard that stops working."""
    try:
        raw = files.read_json(files.STATE_PATH)
        if raw["schema_version"] != files.SCHEMA_VERSION:
            return SessionStore()
        return SessionStore.from_json(raw)
    except FileNotFoundError:
        return SessionStore()
    except (OSError, KeyError, TypeError, ValueError, AttributeError) as problem:
        events.error("state.json", f"unreadable, starting empty: {problem!r}")
        return SessionStore()


def _save(store):
    by_age = sorted(store.sessions.values(), key=lambda session: (session.updated_at is not None, session.updated_at))
    for session in by_age[:max(0, len(by_age) - MAX_SESSIONS)]:
        del store.sessions[session.id]
    store.saved_at = files.now()
    files.write_json(files.STATE_PATH, store.to_json())


def _text(moment):
    return files.time_to_text(moment) if moment is not None else None


def _time(text):
    return files.time_from_text(text) if text else None
