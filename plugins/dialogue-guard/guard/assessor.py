"""Asking an isolated model whether the latest response advanced the user's task.

build_evidence puts together what the model is shown; ask_assessor runs it and returns its reply.
Whether the reply is believed is decided in verdict.
"""
from __future__ import annotations

import json
import os
import subprocess
import tempfile
from dataclasses import asdict, dataclass
from typing import Optional

from . import files, host
from .bypass import ASSESSOR_RUN_ENV, ENTRYPOINT_ENV
from .transcript import ASSISTANT, QUESTION_ANSWERED, QUESTION_UNANSWERED, USER

TURN_TEXT_CHARS = 1200        # how much of each earlier turn the assessor is shown
LATEST_RESPONSE_CHARS = 4000  # how much of the response being assessed
OUTPUT_EXCERPT_CHARS = 300    # how much of an unusable output is kept for the event log
DECISION_EXCERPT_CHARS = 700  # how much of a decision


@dataclass(frozen=True)
class Message:
    """Something the user or the assistant said."""
    speaker: str      # USER or ASSISTANT
    text: str
    questions: tuple  # the questions the assistant put in a dialog with this message

    def to_json(self):
        return {"speaker": self.speaker, "text": self.text, "ask_questions": questions_to_json(self.questions)}


@dataclass(frozen=True)
class QuestionResult:
    """What came back from a question dialog."""
    text: str
    answered: bool

    def to_json(self):
        return {"speaker": "tool", "event": "question_result", "text": self.text, "answered": self.answered}


@dataclass(frozen=True)
class Evidence:
    """What the assessor is shown, and what its quotes are checked against."""
    trajectory: list       # of Message and QuestionResult, oldest first
    latest_response: str

    def to_json(self):
        return json.dumps({"trajectory": [item.to_json() for item in self.trajectory],
                           "latest_assistant_response": self.latest_response}, ensure_ascii=False)

    def before_latest_response(self):
        """The trajectory without the response being assessed.

        The transcript usually ends with that response already. The Stop hook passes the response
        as text and does not say which transcript entry it is, so it is recognised by its text."""
        if self.trajectory and self.trajectory[-1].text == self.latest_response[:TURN_TEXT_CHARS]:
            return self.trajectory[:-1]
        return self.trajectory


@dataclass(frozen=True)
class Reply:
    decision: Optional[dict]  # the JSON object the model answered with; None when it gave none
    output: str               # an excerpt of what came back, for the event log
    api_ms: Optional[int]


def questions_to_json(questions):
    return [asdict(question) for question in questions]


def build_evidence(turns, latest_response, max_turns):
    """The latest max_turns turns of the conversation and the response to assess.

    The response is judged against the user's request. When a long run of assistant turns has pushed
    the user's last prompt out of the latest turns, that prompt takes the place of the oldest of them."""
    trajectory = []
    for turn in turns:
        if turn.kind in (USER, ASSISTANT) and (turn.text.strip() or turn.questions):
            trajectory.append(Message(turn.kind, turn.text[:TURN_TEXT_CHARS], turn.questions))
        elif turn.kind in (QUESTION_ANSWERED, QUESTION_UNANSWERED):
            trajectory.append(QuestionResult(turn.text, answered=turn.kind == QUESTION_ANSWERED))
    latest = trajectory[-max_turns:]
    if not any(_is_prompt(item) for item in latest):
        last_prompt = next((item for item in reversed(trajectory) if _is_prompt(item)), None)
        if last_prompt is not None:
            latest = [last_prompt] + latest[len(latest) - (max_turns - 1):]
    return Evidence(latest, latest_response[:LATEST_RESPONSE_CHARS])


def _is_prompt(item):
    return isinstance(item, Message) and item.speaker == USER


def ask_assessor(evidence, settings):
    """Run the model on the evidence and return its Reply. A run that fails, or answers with
    something other than a JSON object, is a Reply without a decision."""
    with open(files.ASSESSOR_PROMPT_PATH, encoding="utf-8") as file:
        system_prompt = file.read()
    run_model = _run_copilot if host.HOST == host.COPILOT else _run_claude
    try:
        run = run_model(system_prompt, evidence.to_json(), settings)
    except subprocess.TimeoutExpired:
        return Reply(None, f"error: timed out after {settings.assessor_timeout_sec} s", None)
    except OSError as problem:
        return Reply(None, f"error: {problem}", None)
    stdout = (run.stdout or "").strip()
    # `claude -p` wraps the answer in an envelope; `copilot -p --silent` prints the answer itself.
    answer, api_ms = (stdout, None) if host.HOST == host.COPILOT else _unwrap(stdout)
    decision = _decision(answer)
    if decision is None:
        return Reply(None, (stdout or run.stderr or "")[:OUTPUT_EXCERPT_CHARS], api_ms)
    return Reply(decision, json.dumps(decision, ensure_ascii=False)[:DECISION_EXCERPT_CHARS], api_ms)


def _run_claude(system_prompt, evidence_json, settings):
    """One `claude -p` run with no tools, settings, MCP servers or saved session, in an empty directory."""
    environment = dict(os.environ)
    environment[ASSESSOR_RUN_ENV] = "1"   # the guard's own hooks stand aside inside this run
    environment.pop("CLAUDECODE", None)   # the run is not a child of the session being assessed
    environment.pop(ENTRYPOINT_ENV, None)
    command = [
        "claude", "-p", "--model", settings.model, "--no-session-persistence", "--tools", "",
        "--disable-slash-commands", "--setting-sources", "", "--strict-mcp-config",
        "--mcp-config", '{"mcpServers":{}}', "--system-prompt", system_prompt,
        "--output-format", "json",
    ]
    with tempfile.TemporaryDirectory(prefix="dg-") as empty_directory:
        return subprocess.run(command, input=evidence_json, capture_output=True, text=True,
                              timeout=settings.assessor_timeout_sec, env=environment, cwd=empty_directory)


def _run_copilot(instructions, evidence_json, settings):
    """One `copilot -p` run with no tools, plugins, instructions, MCP servers or saved session.

    Copilot CLI has no option that replaces its system prompt and reads no prompt from stdin, so the
    assessor's instructions and the evidence are the prompt. The run gets a COPILOT_HOME of its
    own, which is thrown away: the user's settings and hooks are not loaded, and the run does not
    appear among the user's sessions. It is still signed in when the sign-in is in the system
    keychain or in a token variable; a sign-in kept as a file in the user's COPILOT_HOME is not found."""
    environment = dict(os.environ)
    environment[ASSESSOR_RUN_ENV] = "1"               # the guard's own hooks stand aside inside this run
    environment["COPILOT_PLUGIN_DIR_ONLY"] = "true"   # no installed plugin is loaded
    command = [
        "copilot", "-p", f"{instructions}\n\n# Input\n\n{evidence_json}", "--model", settings.model, "--silent",
        "--available-tools", "--no-custom-instructions", "--disable-builtin-mcps", "--no-ask-user",
        "--no-auto-update",
    ]
    with tempfile.TemporaryDirectory(prefix="dg-") as scratch:
        environment["COPILOT_HOME"] = os.path.join(scratch, "home")
        empty_directory = os.path.join(scratch, "work")
        os.makedirs(empty_directory)
        return subprocess.run(command, capture_output=True, text=True, stdin=subprocess.DEVNULL,
                              timeout=settings.assessor_timeout_sec, env=environment, cwd=empty_directory)


def _unwrap(stdout):
    """(the model's answer, API milliseconds) from the CLI's JSON envelope: the last line of stdout
    that is a JSON object. Without such a line, the whole output is taken as the answer."""
    answer, api_ms = stdout, None
    for line in stdout.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            envelope = json.loads(line)
        except ValueError:
            continue
        answer, api_ms = str(envelope.get("result", "")), envelope.get("duration_api_ms")
    return answer, api_ms


def _decision(answer):
    """The JSON object in the model's answer, or None. A code fence or text around the object is ignored."""
    start, end = answer.find("{"), answer.rfind("}")
    if 0 <= start < end:
        answer = answer[start:end + 1]
    try:
        decision = json.loads(answer)
    except ValueError:
        return None
    return decision if isinstance(decision, dict) else None
