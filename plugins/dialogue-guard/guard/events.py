"""events.jsonl: every record the guard writes to its log, one function per kind of record.

Each function names the fields of its record. The log is append-only and nothing in the guard
decides anything from it; it is there for the user (`events` command) and for on_stage_change.
"""
import os

from . import files

EXCERPT_CHARS = 200  # how much of a prompt, response or message a record quotes
ERROR_CHARS = 500
MAX_LOG_BYTES = 5_000_000  # a log that has grown past this becomes events.jsonl.1, replacing the one before


def assessed(session, assessment, change, request_text, response):
    """The assessor judged a completed response, and the score changed by the label's weight."""
    return _append("assessed", progress=assessment.label, delta=change.delta, multiplier=change.multiplier,
                   score=change.score, session_id=session.id, object_dropped=assessment.object_dropped,
                   project=session.project, user_excerpt=request_text[:EXCERPT_CHARS],
                   assistant_excerpt=response[:EXCERPT_CHARS], assessment=assessment.output,
                   api_ms=assessment.api_ms)


def interrupted(session, turn, change, source):
    """The user interrupted a response. source is the hook that found it: "stop" or "prompt-catchup"."""
    return _append("interrupted", delta=change.delta, multiplier=change.multiplier, score=change.score,
                   session_id=session.id, project=session.project, source=source, turn_ts=turn.timestamp)


def stage_changed(session, change, now):
    """The session moved to another stage. This record is what on_stage_change receives."""
    standing = session.standing
    return _append("stage", **{"from": change.old, "to": change.new}, trigger=change.trigger,
                   score=standing.score, continuous_hours=round(standing.continuous_hours(now), 2),
                   session_id=session.id, project=session.project,
                   lock_until=files.time_to_text(standing.locked_until) if standing.locked_until else None)


def blocked(session, prompt):
    """A prompt was refused because the session is locked."""
    return _append("blocked", stage="lock", session_id=session.id, project=session.project,
                   prompt_excerpt=prompt[:EXCERPT_CHARS])


def idle_reset(session, idle_hours):
    """The session was idle long enough to start over; the record keeps what it had."""
    return _append("idle_reset", session_id=session.id, idle_hours=round(idle_hours, 2),
                   old_score=session.standing.score, old_stage=session.standing.stage)


def manual_reset(session_count):
    """The `reset` command cleared every session."""
    return _append("manual_reset", sessions=session_count)


def inbox_delivered(name, body):
    """A message file from inbox/ was handed to a prompt."""
    return _append("inbox_delivered", name=name, excerpt=body[:EXCERPT_CHARS])


def error(where, what):
    """Something failed. The session went on; this is the only trace of it."""
    return _append("error", where=where, error=str(what)[:ERROR_CHARS])


def _append(kind, **fields):
    record = {"schema_version": files.SCHEMA_VERSION, "ts": files.time_to_text(files.now()), "type": kind, **fields}
    files.ensure_data_dir()
    _rotate_full_log()
    files.append_json_line(files.EVENTS_PATH, record)
    return record


def _rotate_full_log():
    try:
        if os.path.getsize(files.EVENTS_PATH) > MAX_LOG_BYTES:
            os.replace(files.EVENTS_PATH, files.EVENTS_PATH + ".1")
    except OSError:
        pass  # no log yet, or another process has just rotated it
