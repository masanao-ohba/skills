"""Tests of the dialogue-guard plugin. Standard library only:

    python3 -m unittest discover tests

The hooks are run as Claude Code and Copilot CLI run them, as processes, with a stand-in for the
`claude` and `copilot` commands and a data directory of their own. This directory is outside the plugin and does not ship.
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from datetime import timedelta

PLUGIN = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "plugins", "dialogue-guard")
sys.path.insert(0, PLUGIN)
# The guard decides where its files are when it is imported: nothing here reads or writes the real ones.
os.environ["DIALOGUE_GUARD_DIR"] = tempfile.mkdtemp(prefix="dialogue-guard-tests-")

from guard import files, settings as settings_module  # noqa: E402
from guard.copilot_transcript import read_copilot_transcript  # noqa: E402
from guard.assessor import Evidence, Message, QuestionResult, Reply, build_evidence  # noqa: E402
from guard.scoring import apply_assessment  # noqa: E402
from guard.sessions import Standing  # noqa: E402
from guard.stage import LOCK, NONE, WARN, move_to, release_expired_lock, stage_for  # noqa: E402
from guard.transcript import ASSISTANT, INTERRUPT, QUESTION_UNANSWERED, USER, Turn, read_transcript  # noqa: E402
from guard.verdict import Assessment, judge  # noqa: E402

SETTINGS = settings_module.load_settings()  # the defaults
NOW = files.now()


def assessment(label, reason="", object_dropped=False):
    return Assessment(label, reason, object_dropped, "", None)


class Scoring(unittest.TestCase):
    def test_positive_weights_are_multiplied_and_the_score_stops_at_zero(self):
        standing = Standing()
        change = apply_assessment(standing, assessment("looping", "still broken"), SETTINGS, None)
        self.assertEqual((change.delta, standing.score, standing.unresolved_problem), (6.0, 6.0, "still broken"))
        apply_assessment(standing, assessment("resolved"), SETTINGS, None)
        self.assertEqual((standing.score, standing.unresolved_problem, standing.recent_labels), (2.0, None, ["resolved"]))
        for _ in range(5):
            apply_assessment(standing, assessment("advanced"), SETTINGS, None)
        self.assertEqual(standing.score, 0.0)

    def test_unclear_changes_nothing(self):
        standing = Standing(score=3.0)
        self.assertEqual(apply_assessment(standing, assessment("unclear"), SETTINGS, None).delta, 0.0)


class Stage(unittest.TestCase):
    def test_one_looping_warns_and_the_lock_threshold_locks(self):
        self.assertEqual(stage_for(Standing(), SETTINGS, NOW), (NONE, None))
        self.assertEqual(stage_for(Standing(recent_labels=["looping"]), SETTINGS, NOW), (WARN, "unresolved_loop"))
        self.assertEqual(stage_for(Standing(score=10), SETTINGS, NOW), (WARN, "score"))
        self.assertEqual(stage_for(Standing(score=22), SETTINGS, NOW), (LOCK, "score"))

    def test_continuous_time_only_warns(self):
        standing = Standing(run_started=NOW - timedelta(hours=9), last_activity=NOW)
        self.assertEqual(stage_for(standing, SETTINGS, NOW), (WARN, "time"))

    def test_a_lock_lasts_lock_minutes_and_then_lowers_the_score(self):
        standing = Standing(score=30)
        self.assertIsNotNone(move_to(standing, LOCK, "score", SETTINGS, NOW))
        self.assertEqual(standing.locked_until, NOW + timedelta(minutes=SETTINGS.lock_minutes))
        release_expired_lock(standing, SETTINGS, NOW + timedelta(minutes=19))
        self.assertEqual(standing.score, 30)
        release_expired_lock(standing, SETTINGS, NOW + timedelta(minutes=20))
        self.assertEqual((standing.locked_until, standing.score), (None, 9.999))


class Verdict(unittest.TestCase):
    evidence = Evidence([Message(USER, "fix the login bug", ()), Message(ASSISTANT, "I will look into it", ()),
                         Message(USER, "it is still broken", ()), Message(ASSISTANT, "I am sorry", ())], "I am sorry")

    def label(self, **decision):
        return judge(Reply(decision, "", None), self.evidence).label

    def test_a_label_without_its_quotes_is_unclear(self):
        self.assertEqual(self.label(progress="advanced"), "advanced")
        self.assertEqual(self.label(progress="stalled"), "unclear")
        self.assertEqual(self.label(progress="nonsense"), "unclear")

    def test_quotes_must_be_found_where_they_are_said_to_be(self):
        quotes = dict(request_quote="still broken", response_quote="I am sorry")
        self.assertEqual(self.label(progress="stalled", **quotes), "stalled")
        self.assertEqual(self.label(progress="looping", **quotes), "unclear")
        self.assertEqual(self.label(progress="looping", prior_response_quote="look into it", **quotes), "looping")
        # the response being assessed is not an earlier response, and the assistant's words are not the user's
        self.assertEqual(self.label(progress="looping", prior_response_quote="I am sorry", **quotes), "unclear")
        self.assertEqual(self.label(progress="stalled", request_quote="look into it", response_quote="I am sorry"),
                         "unclear")


class EvidenceWindow(unittest.TestCase):
    def test_the_users_last_prompt_stays_in_a_long_run_of_assistant_turns(self):
        turns = [Turn(USER, "u", None, "fix it")] + [Turn(ASSISTANT, f"a{n}", None, f"step {n}") for n in range(40)]
        evidence = build_evidence(turns, "step 39", 30)
        self.assertEqual(len(evidence.trajectory), 30)
        self.assertEqual((evidence.trajectory[0].speaker, evidence.trajectory[0].text), (USER, "fix it"))
        self.assertEqual(evidence.trajectory[-1].text, "step 39")

    def test_question_results_are_kept(self):
        evidence = build_evidence([Turn(USER, "u", None, "go"), Turn(QUESTION_UNANSWERED, "q", None, "rejected")], "x", 30)
        self.assertEqual(evidence.trajectory[1], QuestionResult("rejected", answered=False))


class Transcript(unittest.TestCase):
    def test_turns_are_read_and_odd_lines_are_left_out(self):
        lines = [
            {"type": "user", "uuid": "u1", "message": {"content": "hello"}},
            "not json",
            {"type": "user", "uuid": "m", "isMeta": True, "message": {"content": "meta"}},
            {"type": "assistant", "uuid": "a1", "message": {"content": [
                {"type": "text", "text": "which?"},
                {"type": "tool_use", "id": "t1", "name": "AskUserQuestion", "input": {"questions": [
                    {"question": "A or B?", "options": [{"label": "A", "description": "a"}]}]}}]}},
            {"type": "user", "uuid": "u2", "message": {"content": [
                {"type": "tool_result", "tool_use_id": "t1", "content": "The user doesn't want to proceed with this tool use"}]}},
            {"type": "user", "uuid": "u3", "message": {"content": "[Request interrupted by user]"}},
            {"type": "user", "uuid": "u4", "message": {"content": "<task-notification>done</task-notification>"}},
            {"type": "assistant", "message": None},
        ]
        with tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False) as file:
            file.write("\n".join(line if isinstance(line, str) else json.dumps(line) for line in lines))
        self.addCleanup(os.remove, file.name)
        transcript = read_transcript(file.name)
        self.assertEqual([turn.kind for turn in transcript.turns],
                         [USER, ASSISTANT, QUESTION_UNANSWERED, INTERRUPT, ASSISTANT])
        self.assertEqual(transcript.turns[1].questions[0].question, "A or B?")
        self.assertEqual(transcript.last_user_turn().text, "hello")
        self.assertTrue(transcript.last_prompt.startswith("<task-notification>"))


class Settings(unittest.TestCase):
    def load(self, user_config):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as file:
            file.write(user_config)
        self.addCleanup(os.remove, file.name)
        original, files.CONFIG_PATH = files.CONFIG_PATH, file.name
        try:
            return settings_module.load_settings()
        finally:
            files.CONFIG_PATH = original

    def test_the_users_keys_are_laid_over_the_defaults(self):
        loaded = self.load('{"thresholds": {"warn": 5}, "project_multipliers": {"/tmp/x": 2}}')
        self.assertEqual((loaded.thresholds.warn, loaded.thresholds.lock), (5, 22))
        self.assertEqual(loaded.project_multipliers, {"default": 1.5, "/tmp/x": 2})

    def test_a_config_that_cannot_be_used_is_refused(self):
        for bad in ('{', '[]', '{"nope": 1}', '{"model": 3}', '{"enabled": 1}', '{"lock_release_factor": 1}',
                    '{"lock_minutes": 0}', '{"thresholds": {"warn": 30}}', '{"weights": {"other": 1}}'):
            with self.subTest(bad), self.assertRaises(settings_module.SettingsError):
                self.load(bad)


FAKE_CLAUDE = """#!/bin/sh
cat > /dev/null
[ -n "$FAKE_SLEEP" ] && sleep "$FAKE_SLEEP"
[ -n "$FAKE_FAIL" ] && { echo "Invalid API key" >&2; exit 1; }
printf '%s\\n' "$FAKE_REPLY"
"""


def reply(**decision):
    return json.dumps({"result": json.dumps(decision), "duration_api_ms": 1})


class Hooks(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        root = self.directory.name
        os.makedirs(os.path.join(root, "bin"))
        with open(os.path.join(root, "bin", "claude"), "w") as file:
            file.write(FAKE_CLAUDE)
        os.chmod(os.path.join(root, "bin", "claude"), 0o755)
        self.transcript = os.path.join(root, "transcript.jsonl")
        self.environment = {"PATH": os.path.join(root, "bin") + os.pathsep + os.environ["PATH"],
                            "DIALOGUE_GUARD_DIR": os.path.join(root, "data"), "CLAUDE_CODE_ENTRYPOINT": "cli",
                            "CLAUDE_PLUGIN_OPTION_ACCEPT_COST_AND_LOCK": "true", "FAKE_REPLY": reply(progress="advanced")}
        self.exchanges = 0

    def run_guard(self, command, hook_input=None, **environment):
        return subprocess.run([sys.executable, os.path.join(PLUGIN, "dialogue_guard.py"), *command],
                              input=json.dumps(hook_input) if hook_input else "", capture_output=True, text=True,
                              env={**self.environment, **environment}, timeout=60)

    def prompt(self, session="s", text="hello", **environment):
        run = self.run_guard(["prompt-hook"], {"session_id": session, "transcript_path": self.transcript,
                                               "cwd": "/tmp", "prompt": text}, **environment)
        return json.loads(run.stdout) if run.stdout.strip() else {}

    def stop(self, session="s", request="fix the bug", response="done", **environment):
        """One more exchange in the transcript, and the Stop hook for it."""
        self.exchanges += 1
        with open(self.transcript, "a") as file:
            file.write(json.dumps({"type": "user", "uuid": f"u{self.exchanges}", "message": {"content": request}}) + "\n")
            file.write(json.dumps({"type": "assistant", "uuid": f"a{self.exchanges}",
                                   "message": {"content": [{"type": "text", "text": response}]}}) + "\n")
        run = self.run_guard(["stop-hook"], {"session_id": session, "transcript_path": self.transcript,
                                             "cwd": "/tmp", "last_assistant_message": response}, **environment)
        return json.loads(run.stdout) if run.stdout.strip() else {}

    def events(self, kind):
        return [json.loads(line) for line in self.run_guard(["events", "--all", "--type", kind]).stdout.splitlines()]

    def status(self):
        return json.loads(self.run_guard(["status", "--json"]).stdout)

    def test_without_consent_nothing_runs_and_the_notice_is_shown_once(self):
        off = {"CLAUDE_PLUGIN_OPTION_ACCEPT_COST_AND_LOCK": "false"}
        self.assertIn("inactive", self.prompt(**off)["systemMessage"])
        self.assertEqual(self.prompt(**off), {})
        self.stop(**off)
        self.assertEqual(self.events("assessed"), [])

    def test_a_session_nobody_operates_is_left_alone(self):
        self.stop(CLAUDE_CODE_ENTRYPOINT="sdk-cli")
        self.assertEqual(self.events("assessed"), [])

    def test_looping_warns_then_locks_and_reset_is_the_way_out(self):
        looping = reply(progress="looping", request_quote="fix the bug", response_quote="sorry",
                        prior_response_quote="done", reason="the bug is still there")
        self.stop(response="done")
        self.stop(response="sorry", FAKE_REPLY=looping)
        warned = self.prompt()
        self.assertIn("recurring", warned["systemMessage"])
        self.assertIn("the bug is still there", warned["hookSpecificOutput"]["additionalContext"])
        for _ in range(3):
            self.stop(response="sorry", request="fix the bug " + "!" * self.exchanges, FAKE_REPLY=looping)
        self.assertEqual(self.status()["stage"], "lock")
        refused = self.prompt()
        self.assertEqual(refused["decision"], "block")
        self.assertIn("the bug is still there", refused["reason"])
        self.assertEqual(len(self.events("blocked")), 1)
        self.run_guard(["reset"])
        self.assertEqual(self.prompt(), {})

    def test_a_failing_assessor_scores_nothing_and_the_user_is_told_once(self):
        outputs = [self.stop(response=f"done {n}", FAKE_FAIL="1") for n in range(4)]
        self.assertEqual([bool(output) for output in outputs], [False, False, True, False])
        self.assertIn("Not assessing", outputs[2]["systemMessage"])
        self.assertEqual((len(self.events("error")), self.events("assessed")), (4, []))
        self.assertEqual(self.status()["assessor_failures"], 4)
        self.stop(response="done at last")
        self.assertEqual(self.status()["assessor_failures"], 0)

    def test_another_sessions_prompt_does_not_wait_for_the_assessor(self):
        self.stop(session="warm-up")  # creates the data directory
        slow = subprocess.Popen([sys.executable, os.path.join(PLUGIN, "dialogue_guard.py"), "stop-hook"],
                                stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, text=True,
                                env={**self.environment, "FAKE_SLEEP": "3"})
        slow.stdin.write(json.dumps({"session_id": "a", "transcript_path": self.transcript, "cwd": "/tmp",
                                     "last_assistant_message": "another response"}))
        slow.stdin.close()
        time.sleep(1)
        started = time.monotonic()
        self.prompt(session="b")
        waited = time.monotonic() - started
        slow.wait()
        self.assertLess(waited, 1.5)
        self.assertEqual(len(self.events("assessed")), 2)

    def test_the_stage_command_receives_the_stage_event(self):
        received = os.path.join(self.directory.name, "received.json")
        os.makedirs(self.environment["DIALOGUE_GUARD_DIR"])
        with open(os.path.join(self.environment["DIALOGUE_GUARD_DIR"], "config.json"), "w") as file:
            json.dump({"on_stage_change": f"cat > {received}"}, file)
        self.stop(response="done")
        self.stop(response="sorry", FAKE_REPLY=reply(progress="looping", request_quote="fix the bug",
                                                     response_quote="sorry", prior_response_quote="done"))
        with open(received) as file:
            self.assertEqual((json.load(file)["to"]), "warn")

    def test_an_inbox_message_is_delivered_once(self):
        self.prompt()
        with open(os.path.join(self.environment["DIALOGUE_GUARD_DIR"], "inbox", "note.txt"), "w") as file:
            file.write("take a break")
        self.assertIn("take a break", self.prompt()["hookSpecificOutput"]["additionalContext"])
        self.assertEqual(self.prompt(), {})

    def test_a_broken_config_is_reported_at_every_prompt(self):
        os.makedirs(self.environment["DIALOGUE_GUARD_DIR"])
        with open(os.path.join(self.environment["DIALOGUE_GUARD_DIR"], "config.json"), "w") as file:
            file.write('{"nope": 1}')
        for _ in range(2):
            self.assertIn('unknown key "nope"', self.prompt()["systemMessage"])


def copilot_event(kind, event_id, **data):
    return {"type": kind, "id": event_id, "timestamp": "2026-01-01T00:00:00Z", "data": data}


class CopilotTranscript(unittest.TestCase):
    def read(self, events):
        with tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False) as file:
            file.write("\n".join(event if isinstance(event, str) else json.dumps(event) for event in events))
        self.addCleanup(os.remove, file.name)
        return read_copilot_transcript(file.name)

    def test_the_conversation_is_read_out_of_the_session_log(self):
        transcript = self.read([
            copilot_event("session.start", "e0", sessionId="s"),
            copilot_event("user.message", "u1", content="hello"),
            "not json",
            copilot_event("user.message", "sub", content="a subagent's task", agentTaskId="t", source="agent-1"),
            copilot_event("assistant.message", "sa", content="a subagent's answer", parentToolCallId="c0"),
            copilot_event("assistant.message", "a1", content="which?", toolRequests=[
                {"toolCallId": "c1", "name": "ask_user", "arguments": {"message": "A or B?", "requestedSchema": {
                    "properties": {"choice": {"title": "Choice", "enum": ["A", "B"]}}}}},
                {"toolCallId": "c2", "name": "bash", "arguments": {"command": "ls"}}]),
            copilot_event("tool.execution_complete", "r2", toolCallId="c2", success=True, result={"content": "x"}),
            copilot_event("tool.execution_complete", "r1", toolCallId="c1", success=True,
                          result={"content": "The user is not available"},
                          toolTelemetry={"properties": {"elicitation_action": "decline"}}),
            copilot_event("abort", "x1", reason="user initiated"),
            copilot_event("abort", "x2", reason="remote_command"),
            copilot_event("assistant.message", "a2", content="done"),
            {"type": "assistant.message", "data": None},
        ])
        self.assertEqual([turn.kind for turn in transcript.turns],
                         [USER, ASSISTANT, QUESTION_UNANSWERED, INTERRUPT, ASSISTANT, ASSISTANT])
        question = transcript.turns[1].questions[0]
        self.assertEqual((question.question, [option.label for option in question.options]), ("A or B?", ["A", "B"]))
        self.assertEqual((transcript.last_user_turn().uuid, transcript.last_response()), ("u1", "done"))
        self.assertFalse(transcript.unattended)

    def test_a_session_or_a_prompt_without_a_person_is_unattended(self):
        typed = copilot_event("user.message", "u1", content="hello")
        self.assertTrue(self.read([typed, copilot_event(
            "system.message", "s", content="You are running in non-interactive mode.")]).unattended)
        self.assertTrue(self.read([typed, copilot_event("user.message", "u2", content="", source="autopilot")]).unattended)
        self.assertFalse(self.read([typed, copilot_event("system.message", "s", content="You are interactive.")]).unattended)


FAKE_COPILOT = """#!/bin/sh
[ -n "$FAKE_ARGS" ] && printf '%s\\n' "$@" > "$FAKE_ARGS"
[ -n "$FAKE_FAIL" ] && { echo "Not signed in" >&2; exit 1; }
printf '%s\\n' "$FAKE_REPLY"
"""


class CopilotHooks(unittest.TestCase):
    """The same hooks, run as Copilot CLI runs them: consent in config.json, the conversation in
    Copilot's session log, the completed response not handed over, the answers in Copilot's form."""

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        root = self.directory.name
        os.makedirs(os.path.join(root, "bin"))
        with open(os.path.join(root, "bin", "copilot"), "w") as file:
            file.write(FAKE_COPILOT)
        os.chmod(os.path.join(root, "bin", "copilot"), 0o755)
        self.data = os.path.join(root, "home", "dialogue-guard")
        os.makedirs(self.data)
        self.arguments = os.path.join(root, "arguments.txt")
        self.environment = {"PATH": os.path.join(root, "bin") + os.pathsep + os.environ["PATH"],
                            "COPILOT_HOME": os.path.join(root, "home"), "COPILOT_HOOK_DIR": "/plugin/hooks",
                            "FAKE_ARGS": self.arguments, "FAKE_REPLY": json.dumps({"progress": "advanced"})}
        self.consent(True)
        self.exchanges = 0

    def consent(self, given):
        with open(os.path.join(self.data, "config.json"), "w") as file:
            json.dump({"accept_cost_and_lock": given}, file)

    def log_path(self, session):
        return os.path.join(self.environment["COPILOT_HOME"], "session-state", session, "events.jsonl")

    def write_log(self, session, *events):
        os.makedirs(os.path.dirname(self.log_path(session)), exist_ok=True)
        with open(self.log_path(session), "a") as file:
            file.writelines(json.dumps(event) + "\n" for event in events)

    def run_guard(self, command, hook_input=None, **environment):
        return subprocess.run([sys.executable, os.path.join(PLUGIN, "dialogue_guard.py"), *command],
                              input=json.dumps(hook_input) if hook_input else "", capture_output=True, text=True,
                              env={**self.environment, **environment}, timeout=60)

    def prompt(self, session="s", text="hello"):
        run = self.run_guard(["prompt-hook"], {"hook_event_name": "UserPromptSubmit", "session_id": session,
                                               "cwd": "/tmp", "prompt": text})
        return json.loads(run.stdout) if run.stdout.strip() else {}

    def stop(self, session="s", request="fix the bug", response="done", **environment):
        """One more exchange in the session log, and the Stop hook for it."""
        self.exchanges += 1
        self.write_log(session, copilot_event("user.message", f"u{self.exchanges}", content=request),
                       copilot_event("assistant.message", f"a{self.exchanges}", content=response),
                       copilot_event("hook.start", f"h{self.exchanges}", hookType="agentStop"))
        run = self.run_guard(["stop-hook"], {"hook_event_name": "Stop", "session_id": session, "cwd": "/tmp",
                                             "transcript_path": self.log_path(session)}, **environment)
        return run.stdout.strip()

    def events(self, kind):
        return [json.loads(line) for line in self.run_guard(["events", "--all", "--type", kind]).stdout.splitlines()]

    def test_without_consent_nothing_runs_and_the_notice_names_the_config_file(self):
        self.consent(False)
        notice = self.prompt()["additionalContext"]
        self.assertIn("inactive", notice)
        self.assertIn(os.path.join(self.data, "config.json"), notice)
        self.assertEqual(self.prompt(), {})
        self.stop()
        self.assertEqual(self.events("assessed"), [])

    def test_the_response_is_taken_from_the_log_and_judged_by_copilot(self):
        self.stop(response="the fix is in")
        self.assertEqual(self.events("assessed")[0]["assistant_excerpt"], "the fix is in")
        with open(self.arguments) as file:
            arguments = file.read()
        self.assertIn("the fix is in", arguments)  # the evidence is in the prompt
        self.assertIn("--model\nauto\n", arguments)

    def test_looping_warns_the_agent_then_the_prompt_is_refused(self):
        looping = json.dumps({"progress": "looping", "request_quote": "fix the bug", "response_quote": "sorry",
                              "prior_response_quote": "done", "reason": "the bug is still there"})
        self.stop(response="done")
        self.stop(response="sorry", FAKE_REPLY=looping)
        warned = self.prompt()["additionalContext"]
        self.assertIn("Show it to them", warned)  # the line for the user is relayed by the agent
        self.assertIn("the bug is still there", warned)
        for _ in range(3):
            self.stop(response="sorry", request="fix the bug " + "!" * self.exchanges, FAKE_REPLY=looping)
        refused = self.prompt()
        self.assertEqual(refused["decision"], "block")
        self.assertIn("the bug is still there", refused["reason"])

    def test_the_stop_hook_waits_for_the_log_to_hold_the_response(self):
        self.write_log("s", copilot_event("user.message", "u", content="fix the bug"))
        hook = subprocess.Popen([sys.executable, os.path.join(PLUGIN, "dialogue_guard.py"), "stop-hook"],
                                stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, text=True, env=self.environment)
        hook.stdin.write(json.dumps({"session_id": "s", "cwd": "/tmp", "transcript_path": self.log_path("s")}))
        hook.stdin.close()
        time.sleep(0.5)
        self.write_log("s", copilot_event("assistant.message", "a", content="written late"),
                       copilot_event("hook.start", "h", hookType="agentStop"))
        hook.wait()
        self.assertEqual(self.events("assessed")[0]["assistant_excerpt"], "written late")

    def test_a_session_nobody_operates_is_not_assessed(self):
        self.write_log("s", copilot_event("system.message", "sys", content="You are running in non-interactive mode."))
        self.stop()
        self.assertEqual(self.events("assessed"), [])

    def test_a_failing_assessor_is_reported_with_the_next_prompt(self):
        outputs = [self.stop(response=f"done {n}", FAKE_FAIL="1") for n in range(3)]
        self.assertEqual(outputs, ["", "", ""])  # Copilot CLI shows nothing a Stop hook answers
        self.assertIn("Not assessing", self.prompt()["additionalContext"])
        self.assertEqual(self.prompt(), {})

    def test_the_consent_key_is_not_a_setting_under_claude_code(self):
        run = self.run_guard(["config"], COPILOT_HOOK_DIR="", DIALOGUE_GUARD_DIR=self.data)
        self.assertIn('unknown key "accept_cost_and_lock"', run.stderr)


if __name__ == "__main__":
    unittest.main()
