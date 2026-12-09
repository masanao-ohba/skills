"""What Claude Code hands a hook on stdin, and what a hook answers on stdout."""
from __future__ import annotations

import json
import sys
from dataclasses import dataclass
from typing import Optional


@dataclass(frozen=True)
class HookInput:
    session_id: str
    transcript_path: Optional[str]
    project: Optional[str]  # the session's working directory
    prompt: str             # UserPromptSubmit: the prompt being submitted
    response: str           # Stop: the response just completed


def read_hook_input():
    """The hook's input. Raises ValueError when stdin is not the JSON a hook receives."""
    raw = json.load(sys.stdin)
    if not isinstance(raw, dict) or not raw.get("session_id"):
        raise ValueError("hook input without a session_id")
    return HookInput(session_id=raw["session_id"], transcript_path=raw.get("transcript_path"),
                     project=raw.get("cwd"), prompt=raw.get("prompt") or "",
                     response=raw.get("last_assistant_message") or "")


def show_user(line):
    """Show one line on the user's screen."""
    _answer({"systemMessage": line})


def pass_prompt(for_user, for_agent):
    """Let the prompt pass, with lines for the user's screen and blocks for the agent's context, if any."""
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
