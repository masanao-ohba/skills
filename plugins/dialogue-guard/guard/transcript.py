"""The turns the guard works on, and reading a Claude Code transcript (JSONL) into them.

Copilot CLI's session log is read into the same turns by copilot_transcript.

Claude Code writes the transcript, not the guard, so its shape is not taken on trust. All
tolerance for that is in this module: a line or an entry that cannot be read is left out, and a
question dialog whose input is not in the expected shape counts as asking nothing. Without it one
odd line would stop the guard for the rest of the session, because the line stays in the file.
Past read_transcript, a Turn is what its fields say.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Optional

# Kinds of turn.
USER = "user"                                # a prompt the user wrote
INTERRUPT = "interrupt"                      # the user stopped a response
ASSISTANT = "assistant"                      # an assistant message, with the questions it put in a dialog
QUESTION_ANSWERED = "question_answered"      # the result of a question dialog the user answered
QUESTION_UNANSWERED = "question_unanswered"  # the result of a dialog in which no choice was made; the user
                                             # may have asked for clarification or told the agent to stop

INTERRUPT_MARK = "[Request interrupted by user"
UNANSWERED_MARK = "The user doesn't want to proceed with this tool use"
QUESTION_TOOL = "AskUserQuestion"

# How much of a question dialog is kept.
QUESTION_CHARS = 500
OPTION_LABEL_CHARS = 100
OPTION_DESCRIPTION_CHARS = 500
OPTION_PREVIEW_CHARS = 1200
QUESTION_RESULT_CHARS = 1800


@dataclass(frozen=True)
class Option:
    label: str
    description: str
    preview: str


@dataclass(frozen=True)
class Question:
    question: str
    options: tuple  # of Option


@dataclass(frozen=True)
class Turn:
    kind: str
    uuid: Optional[str]       # of the transcript entry; one entry can hold several turns
    timestamp: Optional[str]
    text: str
    questions: tuple = ()     # of Question; assistant turns only


@dataclass(frozen=True)
class Transcript:
    turns: list
    last_prompt: Optional[str]  # the last prompt submitted in the main conversation, whoever wrote it
    unattended: bool = False    # no person is behind the latest exchange; known from a Copilot CLI log only

    def last_user_turn(self):
        """The last prompt the user wrote, or None."""
        return next((turn for turn in reversed(self.turns) if turn.kind == USER and turn.uuid), None)

    def last_response(self):
        """The text of the last assistant message since the user's last prompt; "" when there is none.

        For a host whose Stop hook is not handed the completed response."""
        for turn in reversed(self.turns):
            if turn.kind == USER:
                break
            if turn.kind == ASSISTANT and turn.text.strip():
                return turn.text
        return ""


def read_transcript(path):
    """The transcript at path, read once. None when there is no file to read."""
    if not path:
        return None
    try:
        with open(path, encoding="utf-8", errors="ignore") as lines:
            entries = [entry for entry in map(_entry, lines) if entry is not None]
    except OSError:
        return None
    turns, last_prompt, question_ids = [], None, set()
    for entry in entries:
        try:
            turns.extend(_turns(entry, question_ids))
            last_prompt = _submitted_prompt(entry) or last_prompt
        except (AttributeError, TypeError):
            continue  # an entry in a shape the guard does not know
    return Transcript(turns, last_prompt)


def _entry(line):
    """One line as a JSON object; None for a line that is not one."""
    try:
        entry = json.loads(line)
    except ValueError:
        return None
    return entry if isinstance(entry, dict) else None


def _turns(entry, question_ids):
    """The turns one entry holds. question_ids collects the ids of question dialogs, so that a later
    entry's tool results can be recognised as their results."""
    if entry.get("type") == "assistant":
        return [_assistant_turn(entry, question_ids)]
    if entry.get("type") == "user":
        return _question_results(entry, question_ids) + _prompt_turn(entry)
    return []


def _assistant_turn(entry, question_ids):
    content = _content(entry)
    questions = []
    for tool_use in _blocks(content, "tool_use"):
        if tool_use.get("name") == QUESTION_TOOL:
            question_ids.add(tool_use.get("id"))
            questions.extend(_questions(tool_use.get("input")))
    return Turn(ASSISTANT, entry.get("uuid"), entry.get("timestamp"), _text(content), tuple(questions))


def _questions(dialog_input):
    """The questions of one dialog, cut to length. Input in any other shape counts as no questions."""
    try:
        return [Question(question=str(question.get("question", ""))[:QUESTION_CHARS],
                         options=tuple(Option(label=str(option.get("label", ""))[:OPTION_LABEL_CHARS],
                                              description=str(option.get("description", ""))[:OPTION_DESCRIPTION_CHARS],
                                              preview=str(option.get("preview", ""))[:OPTION_PREVIEW_CHARS])
                                       for option in question.get("options", [])))
                for question in dialog_input.get("questions", [])]
    except (AttributeError, TypeError):
        return []


def _question_results(entry, question_ids):
    turns = []
    for result in _blocks(_content(entry), "tool_result"):
        if result.get("tool_use_id") not in question_ids:
            continue
        text = _text(result.get("content"))
        kind = QUESTION_UNANSWERED if UNANSWERED_MARK in text else QUESTION_ANSWERED
        turns.append(Turn(kind, entry.get("uuid"), entry.get("timestamp"), text[:QUESTION_RESULT_CHARS]))
    return turns


def _prompt_turn(entry):
    """The prompt of a "user" entry as a list of one turn; empty when the user typed nothing in it."""
    text = _text(_content(entry))
    if entry.get("isMeta") or _not_typed_by_user(text):
        return []
    kind = INTERRUPT if INTERRUPT_MARK in text else USER
    return [Turn(kind, entry.get("uuid"), entry.get("timestamp"), text)]


def _not_typed_by_user(text):
    """True for the text of "user" entries Claude Code writes itself: empty, tagged, caveat or continuation."""
    text = text.lstrip()
    return (not text or text.startswith("<") or text.startswith("Caveat:")
            or text.startswith("This session is being continued"))


def _submitted_prompt(entry):
    """The text of a prompt submitted in the main conversation, or None. Unlike a USER turn this includes
    prompts Claude Code submits itself (a task notification), which is what the hooks need to tell apart."""
    if entry.get("type") != "user" or entry.get("isMeta") or entry.get("isSidechain"):
        return None
    text = _text(_content(entry))
    return text if text.strip() else None


def _content(entry):
    message = entry.get("message")
    return message.get("content") if message else None


def _blocks(content, block_type):
    """The blocks of one type in a message's content; content that is plain text has none."""
    if not isinstance(content, list):
        return []
    return [block for block in content if isinstance(block, dict) and block.get("type") == block_type]


def _text(content):
    """The plain text of a message's content: the content itself, or its text blocks joined."""
    if isinstance(content, str):
        return content
    return "\n".join(block.get("text", "") for block in _blocks(content, "text"))
