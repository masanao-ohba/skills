# dialogue-guard

![version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fmasanao-ohba%2Fskills%2Fmain%2Fplugins%2Fdialogue-guard%2F.claude-plugin%2Fplugin.json&query=%24.version&label=version&color=blue)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](../../LICENSE)
![Claude Code | Copilot CLI](https://img.shields.io/badge/Claude%20Code%20%7C%20Copilot%20CLI-supported-d97757)
![macOS | Linux](https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey)
![Python: standard library only](https://img.shields.io/badge/python-standard%20library%20only-3776ab)

Stops a Claude Code or GitHub Copilot CLI session that keeps going in circles. An independent assessor judges whether
each completed response moved your task forward; when the same unresolved problem keeps
recurring, the guard warns you and the agent, and then locks the session.

> [!WARNING]
> **Read this before installing.** The plugin does three things you must want:
>
> - **It costs usage and a little time.** After every completed response in an interactive
>   session it runs one extra call of the CLI you are in: `claude -p` (default model `opus`) under
>   Claude Code, `copilot -p` (default model `auto`) under Copilot CLI. That call counts against
>   your Claude usage or your Copilot AI credits like any other, and the response is not finished
>   until the call returns: usually a few seconds under Claude Code and around ten under Copilot
>   CLI, at most `assessor_timeout_sec` (default 45).
> - **It can block you.** When the agent repeatedly fails to make progress, every prompt in that
>   session is blocked for `lock_minutes` (default 20). A lock is not released from inside the
>   session: you wait, or you start a new session.
> - **It keeps excerpts of your conversation.** Its log on your disk quotes the start of each
>   assessed prompt and response. Nothing is sent anywhere except to the assessor's `claude -p`
>   or `copilot -p` call.
>
> **It does nothing until you accept this**: by turning on its one option under Claude Code, by
> writing one setting under Copilot CLI.

## Install

The guard runs under the CLI you install it in, and has that CLI judge the responses: Claude
under Claude Code, Copilot under Copilot CLI. Installed in both, it works in each on its own, with
separate settings, scores and logs.

### Claude Code

```bash
claude plugin marketplace add masanao-ohba/skills
claude plugin install dialogue-guard@masanao-ohba --config accept_cost_and_lock=true
```

The option `accept_cost_and_lock` ("Accept usage cost and session locks") is your consent. If you
install without it, the hooks assess nothing, bill nothing and block nothing, and your first
prompt shows a notice that the guard is inactive (once; again if the option is turned off later).
Turn it on afterwards with `/plugin configure dialogue-guard@masanao-ohba`.

### GitHub Copilot CLI

```bash
copilot plugin marketplace add masanao-ohba/skills
copilot plugin install dialogue-guard@masanao-ohba
```

Copilot CLI does not pass a plugin's options to it, so your consent is a setting you write
yourself, in `~/.copilot/dialogue-guard/config.json`:

```json
{
  "accept_cost_and_lock": true
}
```

Until that key is `true` the hooks assess nothing, bill nothing and block nothing, and the reply
to your first prompt starts with a notice that the guard is inactive (once; again if the key is
turned off later).

### Requirements

- Claude Code with `claude` on `PATH`, or Copilot CLI with `copilot` on `PATH`: the assessor runs
  `claude -p` or `copilot -p`.
- `python3` on `PATH`. Standard library only; nothing to install.
- macOS or Linux. The state lock uses `fcntl`, which Windows does not have.
- Under Copilot CLI, a sign-in that a second `copilot` process finds without your settings: the
  system keychain, or a token in `COPILOT_GITHUB_TOKEN`, `GH_TOKEN` or `GITHUB_TOKEN`. The
  assessor runs with an empty `COPILOT_HOME` of its own.

The plugin registers its two hooks itself. Do not also register `dialogue_guard.py` by hand in
`settings.json` or in a hooks file: with both in place every response is assessed, and billed,
twice.

## What you will see

Most of the time, nothing. When the assessor finds the same unresolved problem recurring, your
next prompt passes with a warning, and the agent is told the cause too:

```
[dialogue-guard] Warning: the same unresolved problem is recurring. score 6.0 (warn 10, lock 22) / continuous 0.4h / stage warn
```

Responses that then make progress lower the score and end the warning. If the problem keeps
recurring instead, the session is locked and every prompt in it is refused:

```
[dialogue-guard] Locked. About 20 min left. score 24.0 (warn 10, lock 22) / continuous 1.2h / stage lock
Recurring problem: the login test still fails after three attempts
This session accepts no prompts until the time has passed. To continue now, start a new session.
```

A long session without a break (2 hours by default) also gets a warning. Time alone never locks.

Copilot CLI gives a hook no line of its own on your screen. There the guard hands each line that
is meant for you to the agent, which shows it at the start of its reply; a refused prompt is the
exception, which Copilot CLI shows itself.

## What it judges

Each completed response gets one label, from the recent conversation and nothing else.

| label | meaning | score |
|---|---|---|
| `advanced` | the agent took a useful step in your task | −1 (floor 0) |
| `stalled` | an isolated failure with no demonstrated recurrence | +1 |
| `looping` | the same unresolved problem recurred after an earlier attempt or correction | +4 |
| `resolved` | the agent visibly corrected a previously identified failure | −4 (floor 0); clears recent loop judgments |
| `unclear` | progress cannot be established from visible evidence | 0 |
| `interrupt` | you interrupted a response (counted mechanically, not by the assessor) | +1 |

Positive scores are multiplied by 1.5 by default. A warning comes at 10 points or at one
`looping` among the last five assessments; a lock comes at 22 points.

- **Your messages are never scored.** Repeating yourself, correcting the agent, rejecting a
  question or answering "yes" does not count against the session. Only the agent's responses do.
- **The assessor must show its grounds.** `stalled`, `looping` and `resolved` are accepted only
  with exact quotes from the conversation, which the guard checks mechanically. Anything it
  cannot verify becomes `unclear` and scores nothing.
- **A promise is not progress.** An apology, a diagnosis or a plan does not count while the
  correction you asked for is still undone.

## Turning it off

| To | Claude Code | Copilot CLI |
|---|---|---|
| pause it | set `"enabled": false` in `~/.claude/dialogue-guard/config.json` | the same key in `~/.copilot/dialogue-guard/config.json` |
| withdraw consent | turn the option off with `/plugin configure dialogue-guard@masanao-ohba` | set `"accept_cost_and_lock": false`, or remove the key |
| remove it | `claude plugin uninstall dialogue-guard` | `copilot plugin uninstall dialogue-guard` |
| update it | `/plugin marketplace update masanao-ohba`, then `/reload-plugins` (or a new session) | `copilot plugin update dialogue-guard` |

Under Claude Code the option you accepted is kept across updates. Uninstalling removes it, so a
later reinstall starts inactive again. Under Copilot CLI your consent is in `config.json`, which an
uninstall does not remove: delete the key if you uninstall for good. The files in
`~/.claude/dialogue-guard/` and `~/.copilot/dialogue-guard/` are not removed by an uninstall.

### In an emergency: `reset`

A lock is not released early in normal operation, also when the assessment was wrong: nothing
inside the session can release it, and a lock is meant to be waited out. For a guard that has
gone wrong, such as a lock that keeps returning on wrong assessments, one command run from a
terminal gives every session a fresh state, which also ends every lock:

```bash
python3 ~/.claude/plugins/cache/masanao-ohba/dialogue-guard/<version>/dialogue_guard.py reset
```

Under Copilot CLI the script is in the plugin's directory below `~/.copilot/installed-plugins/`
(`find ~/.copilot/installed-plugins -name dialogue_guard.py` prints it). Each copy resets the
sessions of the CLI it is installed for.

The event log is kept and the reset is logged. Nothing in the guard calls `reset`.

## Configuration

`config.json` is not created for you. It is `~/.claude/dialogue-guard/config.json` under Claude Code
and `~/.copilot/dialogue-guard/config.json` under Copilot CLI; each CLI reads only its own. Write
only the keys you change; they are laid over the defaults. For example, under Claude Code, a
cheaper assessor and a shorter lock:

```json
{
  "model": "sonnet",
  "lock_minutes": 10
}
```

If the file is not valid JSON, has an unknown key or a value of the wrong type, the guard does
not run and says so at every prompt.

<details>
<summary><b>All settings</b></summary>

| key | default | meaning |
|---|---|---|
| `accept_cost_and_lock` | `false` | Copilot CLI only: your consent. Under Claude Code the key does not exist; consent is the plugin's option |
| `enabled` | `true` | `false` pauses the guard |
| `model` | `"opus"`; `"auto"` under Copilot CLI | the assessor's model, as `claude --model` or `copilot --model` takes it |
| `assessor_timeout_sec` | `45` | how long one assessment may take |
| `progress_context_events` | `30` | how many recent events the assessor is shown |
| `weights` | see the table above | score change per label; `object_dropped` is `0` (recorded only) |
| `project_multipliers` | `{"default": 1.5}` | multiplier of positive score changes; add a project path with its own value to make the guard more or less strict there |
| `thresholds.warn` / `thresholds.lock` | `10` / `22` | scores at which the session is warned and locked |
| `lock_minutes` | `20` | how long a lock lasts |
| `lock_release_factor` | `0.3333` | the score is multiplied by this when a lock ends (at least 0, less than 1) |
| `continuous.gap_minutes` | `30` | a pause longer than this starts a new continuous run |
| `continuous.warn_hours` | `2` | a continuous run this long is warned |
| `idle_reset_hours` | `3` | a session idle this long starts over |
| `exclude_entrypoints` | `["sdk-cli"]` | Claude Code only: `CLAUDE_CODE_ENTRYPOINT` values of sessions nobody operates |
| `exclude_prompt_prefixes` | `["<task-notification>"]` | what a prompt starts with when you did not write it |
| `on_stage_change` | `""` | shell command that receives each stage event as JSON on stdin |

`dialogue_guard.py config` prints the path of the `config.json` it reads and the effective settings.

</details>

## Reference

<details>
<summary><b>How it works</b></summary>

```
UserPromptSubmit ──► prompt-hook ─┬─ stage == lock? → block
                                  ├─ stage == warn? → warning, pass
                                  ├─ inbox/ has files → deliver once, delete
                                  └─ catch-up: count mechanical interruptions Stop never saw

Stop ─────────────► stop-hook ──── assess latest completed agent response against task context,
                                   update score / stage, append evidence, run on_stage_change
```

**What is not assessed**

- **Sessions no user operates.** When `CLAUDE_CODE_ENTRYPOINT` is listed in `exclude_entrypoints`
  (default `["sdk-cli"]`: `claude -p`, including runs that scripts start from inside an
  interactive session), both hooks return before touching state. Such sessions are not assessed,
  do not extend continuous time, receive no warning, and do not consume the inbox. Under Copilot
  CLI a `copilot -p` run is recognised from its session log once the run has started: its
  responses are not assessed, but its prompt goes through the prompt hook like any other.
- **Prompts the user did not write.** A prompt starting with one of `exclude_prompt_prefixes`
  (default `["<task-notification>"]`, the completion notice of a background agent or command)
  passes through the prompt-hook untouched, even during a lock. The stop-hook skips the
  exchange such a prompt started. Under Copilot CLI the session log marks the prompts Copilot
  submits itself (an autopilot continuation, for one), and the stop-hook skips their exchanges.

</details>

<details>
<summary><b>Assessment in detail</b></summary>

The assessor receives an ordered trajectory of up to `progress_context_events` recent events
(default 30) — user and assistant messages, the content of question dialogs (`AskUserQuestion`,
or Copilot CLI's `ask_user`), and their results — plus the latest completed agent response.
Claude Code hands that response to the `Stop` hook; under Copilot CLI it is read from the session
log. It decides whether the
exchange advanced the user's pending task, failed once, repeated an unresolved failure, resolved
a previous failure, or lacks enough visible evidence.

- A short answer such as "yes" is read against the assistant's preceding question and the
  pending task; it is not itself evidence of failure.
- A promise or diagnosis alone is not progress while the requested correction remains undone.
- `stalled`, `looping` and `resolved` must quote a user request and the latest response;
  `looping` must also quote an earlier assistant response, and a question from the latest
  exchange must be quoted when one was asked. Each quote is checked for exact presence in the
  input. An isolated failure is `stalled`, not `looping`.
- Missing or unverifiable quotes or an invalid label yield `unclear`, which adds no points.
- An assessor run that fails (a timeout, an authentication error, a model that is not available
  to you) changes nothing and is logged as an `error` event. After three failures in a row the
  guard tells you once that it is not assessing; `status` shows the count until a run succeeds.
- In a long run of agent turns the user's last message can fall outside the recent events. It is
  then put first in the trajectory, so the response is still judged against the request.
- The assessor does not see the rendered question screen, attached image contents, or tool
  results other than the question tool's, so it cannot verify claims that depend on them.
- Beside the progress label the assessor records `object_dropped`: the user only asked about a
  word, question, or claim of the agent, and the response withdrew or replaced it. It scores 0
  by default; raise `weights.object_dropped` to score it.

The assessor runs `claude -p` with `--setting-sources ""`, no tools or MCP, and
`DIALOGUE_GUARD_INNER=1` so that nested hooks exit immediately. Under Copilot CLI it runs
`copilot -p` with no tools, plugins, custom instructions or built-in MCP servers, in an empty
directory and with a `COPILOT_HOME` of its own that is deleted afterwards, so the run loads none
of your settings and does not appear among your sessions. Copilot CLI's own system prompt cannot
be replaced, so the assessor's instructions travel in the prompt, after it. The state lock is not held while
it runs, so other sessions' hooks do not wait for it. `assessor_prompt.txt` is its system prompt.

</details>

<details>
<summary><b>Score, stages and locks in detail</b></summary>

The score moves only on judgments of the agent's responses and on interruptions. The last five
assessments also form a recent window: one `looping` in it causes a warning. The window clears
on a `resolved` judgment, when a lock expires, and on an idle reset.

Score, recent window, lock, and continuous activity time are kept per session. A session idle
for `idle_reset_hours` (default 3) gets a fresh guard state at its next hook invocation; a new
session starts with one. There is no daily reset and no time-based score decay.

| stage | trigger | effect |
|---|---|---|
| `warn` | score ≥ `thresholds.warn`, one `looping` in the recent window, or continuous ≥ `continuous.warn_hours` | message to the user naming the cause; for a score or `looping` warning the agent is told the cause too, and that the session stops if it continues (a warning for continuous time is shown to the user only); the prompt passes. Responses judged `advanced` or `resolved` lower the score and end the warning |
| `lock` | score ≥ `thresholds.lock` | every prompt in the session is blocked for `lock_minutes`; the block message names the recurring problem |

Continuous time is activity in the same session without a gap of `continuous.gap_minutes`; on its
own it never causes a lock.

A lock ends when `lock_minutes` have passed: the score is multiplied by `lock_release_factor`
and the recent window is cleared. If the score is then still at `thresholds.lock`, a new lock of
`lock_minutes` starts. Blocked prompts do not consume the inbox.

</details>

<details>
<summary><b>Files and the event log</b></summary>

State lives in `~/.claude/dialogue-guard/` (under `CLAUDE_CONFIG_DIR` when that is set) for Claude
Code and in `~/.copilot/dialogue-guard/` (under `COPILOT_HOME`) for Copilot CLI;
`DIALOGUE_GUARD_DIR` overrides both. It is not removed when the plugin is uninstalled.

| path | role |
|---|---|
| `state.json` | current state (atomic write). Each entry in `sessions` holds its own guard score/stage/lock/activity time and processed transcript markers |
| `events.jsonl` | append-only log. `type` ∈ `assessed`, `interrupted`, `stage`, `blocked`, `inbox_delivered`, `idle_reset`, `manual_reset`, `error`. Records quote up to 200 characters of the prompt and the response they are about. Past 5 MB the log becomes `events.jsonl.1`, replacing the previous one, and a new log starts |
| `config.json` | your settings; see [Configuration](#configuration) |
| `inbox/*` | drop a text file here; its content is delivered once at the next prompt (to the user and the agent) and the file is removed |

Every record carries `schema_version`. Readers must ignore unknown fields.

Each `assessed` record holds the label, quotes and reason (truncated), excerpts, score change,
the `object_dropped` flag, and the API time. The full model input is not kept. Use the log to
tune `weights` and `thresholds`.

</details>

<details>
<summary><b>Command line</b></summary>

`dialogue_guard.py` is in the plugin's install directory:
`~/.claude/plugins/cache/masanao-ohba/dialogue-guard/<version>/` under Claude Code, a directory
below `~/.copilot/installed-plugins/` under Copilot CLI. A copy below Copilot CLI's directory works
on Copilot CLI's files, any other copy on Claude Code's; `DIALOGUE_GUARD_HOST=claude` or `=copilot`
names the host outright.

```
python3 <install dir>/dialogue_guard.py status [--json] [--session ID]
python3 <install dir>/dialogue_guard.py events [--since ISO] [--type T] [--limit N | --all]
python3 <install dir>/dialogue_guard.py config
python3 <install dir>/dialogue_guard.py reset      # emergency only, see above
```

</details>

<details>
<summary><b>Integration with other tools</b></summary>

- Pull: read `state.json`, tail `events.jsonl`, or call `status --json` / `events --since`.
- Push: set `on_stage_change` in `config.json` to a shell command; it receives the stage event as
  JSON on stdin whenever the stage changes.
- Reverse: write a file into `inbox/` to have a message delivered at the user's next prompt.

The guard does not know who reads it and works with no reader at all. A file in `inbox/` reaches
the agent's context as written, so let only what you trust write there.

</details>

<details>
<summary><b>Compatibility with Claude Code and Copilot CLI versions</b></summary>

The guard reads Claude Code's transcript and a few things Claude Code does not document (the
`CLAUDE_CODE_ENTRYPOINT` variable, the wording of an interrupted request and of an unanswered
question dialog). It was last checked against Claude Code 2.1.340; a later version can change
them, and the guard then assesses less, not more.

Under Copilot CLI it relies on Copilot CLI running a Claude Code plugin's hooks as they are, and
on things Copilot CLI does not document: the events of its session log (`events.jsonl`), the
wording that marks a non-interactive run in the system prompt, and the `COPILOT_HOOK_DIR`
variable, by which a hook knows it runs under Copilot CLI. It was last checked against Copilot CLI
1.0.121, where a prompt hook can refuse a prompt and add context to it although the hooks
documentation says otherwise. A later version can change any of this.

</details>

<details>
<summary><b>Code layout and tests</b></summary>

`dialogue_guard.py` only dispatches the subcommands. The code is in the `guard/` package beside it,
one module per responsibility:

| module | responsibility |
|---|---|
| `host` | which CLI runs the guard: Claude Code or Copilot CLI |
| `files` | where the guard keeps its files; JSON, the state lock, stored times |
| `events` | `events.jsonl`: every record the guard logs |
| `settings` | `config.default.json`, the host's `config.default.<host>.json` and the user's `config.json`, checked |
| `stage` | `none` / `warn` / `lock`, decided from a session's standing |
| `sessions` | `state.json`: each session and its standing (score, stage, lock, activity) |
| `transcript` | a Claude Code transcript read into turns |
| `copilot_transcript` | a Copilot CLI session log read into the same turns |
| `scoring` | what happened → a change of the score |
| `interruptions` | the user's interruptions, each scored once |
| `bypass` | when the hooks do nothing |
| `assessor` | the evidence, and the isolated model's reply to it (`claude -p` or `copilot -p`) |
| `verdict` | whether the reply is believed: the quotes checked |
| `messages` | everything the guard says to the user and to the agent |
| `hook_io` | the hook's input from stdin and its answer on stdout |
| `inbox` | messages dropped in `inbox/` |
| `stage_command` | the user's `on_stage_change` command |
| `hooks` | the Stop and UserPromptSubmit hooks, step by step |
| `cli` | `status`, `events`, `reset`, `config` |

The tests are in the repository's `tests/` directory, outside the plugin:
`python3 -m unittest discover tests`.

</details>

## License

[MIT](../../LICENSE)
