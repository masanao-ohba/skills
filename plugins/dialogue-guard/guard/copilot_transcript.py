"""Reading a GitHub Copilot CLI session log (session-state/<session id>/events.jsonl) into turns.

Copilot CLI writes the log, not the guard, and its shape is not documented, so nothing in it is
taken on trust: a line or an event that cannot be read is left out. The log holds much more than
the conversation (tool runs, hooks, usage); only these events are read:

  user.message             a prompt; one with a "source" was submitted by Copilot CLI, not typed
  assistant.message        an assistant message; one with a "parentToolCallId" is a subagent's
  tool.execution_complete  for an ask_user call: what the user did with the question form
  abort                    a response stopped; the user's own when the reason starts with "user"
  system.message           the system prompt, which says when the session is not interactive
  hook.start               that the Stop hook was started: the response before it is complete

Copilot CLI starts the Stop hook a moment before it has written the completed response to the log.
The Stop hook therefore waits, briefly, until the log holds the record of its own start.
"""
from __future__ import annotations

import json
import os
import time

from . import host
from .transcript import (ASSISTANT, INTERRUPT, OPTION_DESCRIPTION_CHARS, OPTION_LABEL_CHARS, QUESTION_ANSWERED,
                         QUESTION_CHARS, QUESTION_RESULT_CHARS, QUESTION_UNANSWERED, USER, Option, Question,
                         Transcript, Turn)

QUESTION_TOOL = "ask_user"
USER_ABORT_PREFIX = "user"                  # "user initiated", "user_abort"
UNATTENDED_MARK = "non-interactive mode"    # in the system prompt of a `copilot -p` run
ANSWERED_ACTION = "accept"                  # what the question form reports when the user answered it
STOP_HOOK = "agentStop"                     # Copilot CLI's own name for the Stop hook
COMPLETED_WAIT_SEC = 3.0                    # how long the Stop hook waits for the log to catch up
COMPLETED_POLL_SEC = 0.1


def session_log_path(session_id):
    """Where Copilot CLI keeps a session's log. Its prompt hook is not handed the path."""
    return os.path.join(host.copilot_dir(), "session-state", session_id, "events.jsonl")


def read_copilot_transcript(path, completed_response=False):
    """The session log at path. None when there is no file to read.

    With completed_response the log is read again until it holds the response the Stop hook was
    started for, for at most COMPLETED_WAIT_SEC; after that it is taken as it is."""
    if not path:
        return None
    events = _events(path)
    give_up_at = time.monotonic() + COMPLETED_WAIT_SEC
    while completed_response and not _stop_hook_logged(events or []) and time.monotonic() < give_up_at:
        time.sleep(COMPLETED_POLL_SEC)
        events = _events(path)
    if events is None:
        return None
    turns, last_prompt, question_ids = [], None, set()
    non_interactive = last_prompt_typed = False
    for event in events:
        try:
            kind, data = event.get("type"), event.get("data") or {}
            if kind == "user.message" and not data.get("agentTaskId"):  # not a prompt handed to a subagent
                last_prompt, last_prompt_typed = str(data.get("content") or ""), not data.get("source")
                if last_prompt_typed and last_prompt.strip():
                    turns.append(_turn(USER, event, last_prompt))
            elif kind == "assistant.message" and not data.get("parentToolCallId"):
                turns.append(_assistant_turn(event, data, question_ids))
            elif kind == "tool.execution_complete" and data.get("toolCallId") in question_ids:
                turns.append(_question_result(event, data))
            elif kind == "abort" and str(data.get("reason") or "").startswith(USER_ABORT_PREFIX):
                turns.append(_turn(INTERRUPT, event, ""))
            elif kind == "system.message" and UNATTENDED_MARK in str(data.get("content") or ""):
                non_interactive = True
        except (AttributeError, TypeError):
            continue  # an event in a shape the guard does not know
    unattended = non_interactive or (last_prompt is not None and not last_prompt_typed)
    return Transcript(turns, last_prompt, unattended)


def _events(path):
    """The events in the log, oldest first; None when the file cannot be read."""
    try:
        with open(path, encoding="utf-8", errors="ignore") as lines:
            return [event for event in map(_event, lines) if event is not None]
    except OSError:
        return None


def _stop_hook_logged(events):
    """True when the start of the Stop hook is logged after the last message of the conversation."""
    for event in reversed(events):
        if event.get("type") == "hook.start" and (event.get("data") or {}).get("hookType") == STOP_HOOK:
            return True
        if event.get("type") in ("user.message", "assistant.message"):
            return False
    return False


def _event(line):
    """One line as a JSON object; None for a line that is not one."""
    try:
        event = json.loads(line)
    except ValueError:
        return None
    return event if isinstance(event, dict) else None


def _turn(kind, event, text, questions=()):
    return Turn(kind, event.get("id"), event.get("timestamp"), text, tuple(questions))


def _assistant_turn(event, data, question_ids):
    questions = []
    for request in data.get("toolRequests") or []:
        if request.get("name") == QUESTION_TOOL:
            question_ids.add(request.get("toolCallId"))
            questions.extend(_questions(request.get("arguments")))
    return _turn(ASSISTANT, event, str(data.get("content") or ""), questions)


def _questions(form):
    """The question form of one ask_user call as one Question: its message, and as options every
    value the form offers to choose from. Arguments in any other shape count as no question."""
    try:
        options = [Option(label=str(value)[:OPTION_LABEL_CHARS],
                          description=str(field.get("title", name))[:OPTION_DESCRIPTION_CHARS], preview="")
                   for name, field in form.get("requestedSchema", {}).get("properties", {}).items()
                   for value in field.get("enum", [])]
        return [Question(question=str(form.get("message", ""))[:QUESTION_CHARS], options=tuple(options))]
    except (AttributeError, TypeError):
        return []


def _question_result(event, data):
    result = data.get("result") or {}
    text = str(result.get("detailedContent") or result.get("content") or "")
    action = ((data.get("toolTelemetry") or {}).get("properties") or {}).get("elicitation_action")
    answered = bool(data.get("success")) and action in (None, ANSWERED_ACTION)
    return _turn(QUESTION_ANSWERED if answered else QUESTION_UNANSWERED, event, text[:QUESTION_RESULT_CHARS])
