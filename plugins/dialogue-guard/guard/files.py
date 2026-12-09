"""Where the guard keeps its files, and how they are read and written."""
import fcntl
import json
import os
import tempfile
from contextlib import contextmanager
from datetime import datetime, timezone

from . import host

SCHEMA_VERSION = 1  # carried by state.json and by every line of events.jsonl

# What the guard writes: <the host's config dir>/dialogue-guard, unless DIALOGUE_GUARD_DIR names another
# place. Each host has its own, so a user of both has two sets of sessions and two config.json files.
DATA_DIR = os.environ.get("DIALOGUE_GUARD_DIR") or os.path.join(host.CONFIG_DIR, "dialogue-guard")
STATE_PATH = os.path.join(DATA_DIR, "state.json")
EVENTS_PATH = os.path.join(DATA_DIR, "events.jsonl")
CONFIG_PATH = os.path.join(DATA_DIR, "config.json")
INBOX_DIR = os.path.join(DATA_DIR, "inbox")
LOCK_PATH = os.path.join(DATA_DIR, ".lock")

# What ships with the plugin, beside dialogue_guard.py.
PLUGIN_DIR = host.PLUGIN_DIR
DEFAULT_CONFIG_PATH = os.path.join(PLUGIN_DIR, "config.default.json")
# The defaults that differ under one host, laid over config.default.json; a host without the file has none.
HOST_DEFAULT_CONFIG_PATH = os.path.join(PLUGIN_DIR, f"config.default.{host.HOST}.json")
ASSESSOR_PROMPT_PATH = os.path.join(PLUGIN_DIR, "assessor_prompt.txt")


# ----------------------------------------------------------------------------- time

def now():
    """The current time, to the second: the precision in which times are stored."""
    return datetime.now(timezone.utc).replace(microsecond=0)


def time_to_text(moment):
    """A time as stored: local time with its offset."""
    return moment.astimezone().isoformat(timespec="seconds")


def time_from_text(text):
    """A stored time back as a datetime. Raises ValueError for text that is not a time."""
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


# ----------------------------------------------------------------------------- files

def ensure_data_dir():
    os.makedirs(INBOX_DIR, exist_ok=True)  # creates DATA_DIR on the way


def read_json(path):
    with open(path, encoding="utf-8") as file:
        return json.load(file)


def write_json(path, data):
    """Write through a temporary file, so a reader never sees a half-written file."""
    handle, temporary = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".tmp-", suffix=".json")
    with os.fdopen(handle, "w", encoding="utf-8") as file:
        json.dump(data, file, ensure_ascii=False, indent=2)
    os.replace(temporary, path)


def append_json_line(path, record):
    with open(path, "a", encoding="utf-8") as file:
        file.write(json.dumps(record, ensure_ascii=False) + "\n")


@contextmanager
def state_lock():
    """Hold the lock that keeps two hook processes from rewriting state.json at the same time."""
    ensure_data_dir()
    with open(LOCK_PATH, "w") as lock_file:
        fcntl.flock(lock_file, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock_file, fcntl.LOCK_UN)
