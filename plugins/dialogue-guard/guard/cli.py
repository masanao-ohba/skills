"""The terminal commands: status, events, reset, config."""
import argparse
import json
import sys
from dataclasses import asdict

from . import events, files, host, messages
from .sessions import Standing, open_sessions, read_sessions
from .settings import SettingsError, load_settings

DEFAULT_EVENT_LIMIT = 50


def main(arguments, description):
    """Run one terminal command. Return the exit code."""
    options = _parser(description).parse_args(arguments)
    if options.command is None:
        print(description)
        return 2
    try:
        return options.run(options) or 0
    except SettingsError as problem:
        print(f"dialogue-guard: {problem}", file=sys.stderr)
        return 1


def _parser(description):
    parser = argparse.ArgumentParser(prog="dialogue_guard.py", description=description,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", metavar="{status,events,reset,config}")

    status = commands.add_parser("status", help="one session's score and stage")
    status.add_argument("--session", metavar="ID", help="the session to show (default: the latest)")
    status.add_argument("--json", action="store_true", help="print as JSON")
    status.set_defaults(run=_status)

    log = commands.add_parser("events", help="records of the event log")
    log.add_argument("--since", metavar="ISO", type=_time, help="only records at or after this time")
    log.add_argument("--type", metavar="T", help="only records of this type")
    count = log.add_mutually_exclusive_group()
    count.add_argument("--limit", metavar="N", type=int, default=DEFAULT_EVENT_LIMIT, help="the last N (default 50)")
    count.add_argument("--all", action="store_true", help="no limit")
    log.set_defaults(run=_events)

    commands.add_parser("reset", help="emergency: clear every session's score, stage and lock").set_defaults(run=_reset)
    commands.add_parser("config", help="the user config's path and the effective settings").set_defaults(run=_config)
    return parser


def _time(text):
    try:
        return files.time_from_text(text).astimezone()  # a time without an offset is local time
    except ValueError:
        raise argparse.ArgumentTypeError(f"not an ISO time: {text}") from None


# ----------------------------------------------------------------------------- status

def _status(options):
    """Print one session as saved. Nothing is written: a session idle too long starts over at its next
    prompt, and until then its saved values are shown with a note."""
    settings = load_settings()
    store = read_sessions()
    session_id = options.session or store.last_session_id
    if session_id is None:
        print(json.dumps({"session_id": None, "sessions": len(store.sessions)}, ensure_ascii=False))
        return 0
    if session_id not in store.sessions:
        print(f"no such session: {session_id}", file=sys.stderr)
        return 1
    session, now = store.sessions[session_id], files.now()
    if options.json:
        print(json.dumps(_status_view(session, store, settings, now), ensure_ascii=False, indent=2))
    else:
        _print_status(session, settings, now)
        if store.assessor_failures:
            print(f"assessor: failed {store.assessor_failures} times in a row (see `events --type error`)")
    return 0


def _status_view(session, store, settings, now):
    standing = session.standing.to_json()
    return {
        "schema_version": files.SCHEMA_VERSION, "session_id": session.id, "score": standing["score"],
        "stage": standing["stage"], "stage_trigger": standing["stage_trigger"],
        "continuous_hours": round(session.standing.continuous_hours(now), 2), "lock_until": standing["lock_until"],
        "last_loop_reason": standing["last_loop_reason"], "recent_progress": standing["recent_progress"],
        "last_activity_ts": standing["last_activity_ts"], "project": session.project,
        "idle_reset_hours": settings.idle_reset_hours, "thresholds": asdict(settings.thresholds),
        "continuous": asdict(settings.continuous), "assessor_failures": store.assessor_failures,
        "updated_at": files.time_to_text(store.saved_at) if store.saved_at else None,
    }


def _print_status(session, settings, now):
    standing = session.standing.to_json()
    print(messages.status_line(session.standing, settings, now))
    print(f"session {session.id}")
    print(f"lock_until {standing['lock_until']} / last activity {standing['last_activity_ts']}")
    print(f"project {session.project}")
    idle_hours = session.standing.idle_hours(now)
    if idle_hours is not None and idle_hours >= settings.idle_reset_hours:
        print(messages.idle_note(idle_hours))


# ----------------------------------------------------------------------------- events

def _events(options):
    records = [record for record in _logged_events() if _matches(record, options.type, options.since)]
    for record in records if options.all else records[-options.limit:]:
        print(json.dumps(record, ensure_ascii=False))


def _logged_events():
    """The records of events.jsonl, oldest first. A line cut short by a concurrent writer is left out."""
    try:
        log = open(files.EVENTS_PATH, encoding="utf-8")
    except FileNotFoundError:
        return
    with log:
        for line in log:
            try:
                yield json.loads(line)
            except ValueError:
                continue


def _matches(record, kind, since):
    if kind and record.get("type") != kind:
        return False
    return since is None or files.time_from_text(record["ts"]) >= since


# ----------------------------------------------------------------------------- reset, config

def _reset(options):
    """Give every session a new standing, which also ends its lock. The event log is kept.

    An emergency measure, for a guard that has gone wrong; nothing in normal operation calls it."""
    with open_sessions() as store:
        for session in store.sessions.values():
            session.standing = Standing()
        events.manual_reset(len(store.sessions))
    print("reset done")


def _config(options):
    values = asdict(load_settings())
    if host.HOST != host.COPILOT:
        del values["accept_cost_and_lock"]  # not a key of config.json here: consent is the plugin's option
    print(f"# {files.CONFIG_PATH}")
    print(json.dumps(values, ensure_ascii=False, indent=2))
