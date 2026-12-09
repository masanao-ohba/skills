"""The settings the guard runs with: config.default.json, overlaid with the user's config.json.

config.default.json is the only place a default is written, and it is also the list of keys that
exist and the type of each. A host whose defaults differ has a config.default.<host>.json, which is
laid over it and may add keys that exist under that host only. The user's config.json holds only what the user changes. A file that
cannot be read as that (not JSON, an unknown key, a value of the wrong type) raises SettingsError,
so that a mistyped setting is noticed instead of silently replaced by the default.
"""
from __future__ import annotations

import os
from dataclasses import dataclass

from . import files

# Labels a weight can be set for; anything else the guard records scores 0.
WEIGHTED_LABELS = ("advanced", "stalled", "looping", "resolved", "interrupt", "object_dropped")

# Sections whose keys the user chooses (project paths); every other key must exist in the defaults.
OPEN_SECTIONS = ("project_multipliers",)


class SettingsError(Exception):
    """config.json cannot be used. The message names the file and what is wrong in it."""


@dataclass(frozen=True)
class Thresholds:
    warn: float  # score at which the session is warned
    lock: float  # score at which the session is locked


@dataclass(frozen=True)
class Continuous:
    gap_minutes: float  # a pause longer than this starts a new continuous run
    warn_hours: float   # a continuous run this long is warned


@dataclass(frozen=True)
class Settings:
    enabled: bool
    exclude_entrypoints: list          # CLAUDE_CODE_ENTRYPOINT values of sessions nobody operates (Claude Code)
    exclude_prompt_prefixes: list      # what a prompt starts with when the user did not write it
    model: str                         # the assessor's model
    weights: dict                      # label -> score change
    lock_release_factor: float         # the score is multiplied by this when a lock ends
    thresholds: Thresholds
    continuous: Continuous
    lock_minutes: float
    idle_reset_hours: float            # a session idle this long starts over
    project_multipliers: dict          # project path (or "default") -> multiplier of positive score changes
    on_stage_change: str               # shell command that receives each stage event on stdin; "" for none
    assessor_timeout_sec: float
    progress_context_events: int       # how many recent turns the assessor is shown
    accept_cost_and_lock: bool = False # Copilot CLI only: the user's consent to the usage cost and the locks


def load_settings():
    """The effective settings. Raises SettingsError when config.json cannot be used."""
    values = files.read_json(files.DEFAULT_CONFIG_PATH)
    if os.path.exists(files.HOST_DEFAULT_CONFIG_PATH):
        values = {**values, **files.read_json(files.HOST_DEFAULT_CONFIG_PATH)}
    if os.path.exists(files.CONFIG_PATH):
        values = _overlay(values, _read_user_config(), where="")
    _check_ranges(values)
    return Settings(**{**values, "thresholds": Thresholds(**values["thresholds"]),
                       "continuous": Continuous(**values["continuous"])})


def _read_user_config():
    try:
        return files.read_json(files.CONFIG_PATH)
    except (OSError, ValueError) as problem:
        raise SettingsError(f"config.json cannot be read: {problem}") from None


def _overlay(defaults, overrides, where):
    """defaults with the user's overrides applied, each override checked against the default it replaces."""
    if not isinstance(overrides, dict):
        raise SettingsError(f"config.json: {where.rstrip('.') or 'the file'} must be a JSON object")
    merged = dict(defaults)
    for key, value in overrides.items():
        name = f"{where}{key}"
        if where.rstrip(".") in OPEN_SECTIONS:
            _check_type(name, value, like=1.0)
        elif key not in defaults:
            raise SettingsError(f'config.json: unknown key "{name}"')
        elif isinstance(defaults[key], dict):
            value = _overlay(defaults[key], value, where=f"{name}.")
        else:
            _check_type(name, value, like=defaults[key])
        merged[key] = value
    return merged


def _check_type(name, value, like):
    """Raise unless value is of the same kind as the default it replaces."""
    if isinstance(like, bool):
        fits, kind = isinstance(value, bool), "true or false"
    elif isinstance(like, (int, float)):
        fits, kind = isinstance(value, (int, float)) and not isinstance(value, bool), "a number"
    elif isinstance(like, str):
        fits, kind = isinstance(value, str), "a string"
    else:
        fits, kind = isinstance(value, list) and all(isinstance(item, str) for item in value), "a list of strings"
    if not fits:
        raise SettingsError(f'config.json: "{name}" must be {kind}')


def _check_ranges(values):
    """The few values whose range decides whether the guard can work at all."""
    if not 0 <= values["lock_release_factor"] < 1:
        # At 1 or more the score would not fall when a lock ends, and the lock would follow itself forever.
        raise SettingsError('config.json: "lock_release_factor" must be at least 0 and less than 1')
    if isinstance(values["progress_context_events"], float) or values["progress_context_events"] < 1:
        raise SettingsError('config.json: "progress_context_events" must be a whole number, 1 or more')
    if values["assessor_timeout_sec"] <= 0:
        raise SettingsError('config.json: "assessor_timeout_sec" must be more than 0')
    if values["lock_minutes"] <= 0:
        raise SettingsError('config.json: "lock_minutes" must be more than 0')
    if values["thresholds"]["warn"] > values["thresholds"]["lock"]:
        raise SettingsError('config.json: "thresholds.warn" must not be more than "thresholds.lock"')
    if any(multiplier < 0 for multiplier in values["project_multipliers"].values()):
        raise SettingsError('config.json: a value in "project_multipliers" must not be less than 0')
