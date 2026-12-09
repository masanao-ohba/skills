"""What the host hands a hook on stdin, and what a hook answers on stdout.

Copilot CLI runs the plugin's hooks under their Claude Code names and hands them Claude Code's
field names, so one reader serves both. The answers differ: Copilot CLI reads the context for the
agent from another place, and gives a hook no line of its own on the user's screen. A line for the
user goes to the agent there, with the request to show it.
"""
from __future__ import annotations

import json
import sys
from dataclasses import dataclass
from typing import Optional

from . import host
from .copilot_transcript import session_log_path


@dataclass(frozen=True)
class HookInput:
    session_id: str
    transcript_path: Optional[str]
    project: Optional[str]  # the session's working directory
    prompt: str             # UserPromptSubmit: the prompt being submitted
    response: str           # Stop: the response just completed; "" under Copilot CLI, which does not hand it over


def read_hook_input():
    """The hook's input. Raises ValueError when stdin is not the JSON a hook receives."""
    raw = json.load(sys.stdin)
    if not isinstance(raw, dict) or not raw.get("session_id"):
        raise ValueError("hook input without a session_id")
    transcript_path = raw.get("transcript_path")
    if not transcript_path and host.HOST == host.COPILOT:
        transcript_path = session_log_path(raw["session_id"])
    return HookInput(session_id=raw["session_id"], transcript_path=transcript_path,
                     project=raw.get("cwd"), prompt=raw.get("prompt") or "",
                     response=raw.get("last_assistant_message") or "")


RELAY_REQUEST = ("[dialogue-guard] The following is for the user, who cannot see this note. "
                 "Show it to them word for word at the start of your reply:\n")


def show_user(line):
    """Show one line on the user's screen. Under Copilot CLI this works in the prompt hook only."""
    pass_prompt([line], [])


def pass_prompt(for_user, for_agent):
    """Let the prompt pass, with lines for the user's screen and blocks for the agent's context, if any."""
    if host.HOST == host.COPILOT:
        blocks = ([RELAY_REQUEST + "\n".join(for_user)] if for_user else []) + list(for_agent)
        if blocks:
            _answer({"additionalContext": "\n\n".join(blocks)})
        return
    answer = {}
    if for_user:
        answer["systemMessage"] = "\n".join(for_user)
    if for_agent:
        answer["hookSpecificOutput"] = {"hookEventName": "UserPromptSubmit",
                                        "additionalContext": "\n\n".join(for_agent)}
    if answer:
        _answer(answer)


def refuse_prompt(reason):
    """Refuse the submitted prompt, removing it from the conversation, and show the user the reason."""
    _answer({"decision": "block", "reason": reason,
             "hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "suppressOriginalPrompt": True}})


def _answer(answer):
    print(json.dumps(answer, ensure_ascii=False))
