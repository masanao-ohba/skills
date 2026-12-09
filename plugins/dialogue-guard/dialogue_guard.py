#!/usr/bin/env python3
"""dialogue-guard: detects exhausting agent dialogue and intervenes.

Hooks (run by Claude Code or GitHub Copilot CLI):
  stop-hook      after a completed response: assess it, update the session's score and stage
  prompt-hook    before a prompt: refuse it during a lock; otherwise pass it with any warning

Terminal commands:
  status [--session ID] [--json]                        one session's score and stage
  events [--since ISO] [--type T] [--limit N | --all]   records of the event log
  reset                                                 emergency: clear every session's score, stage and lock
  config                                                the user config's path and the effective settings

The guard keeps its files in the dialogue-guard/ directory of the host it runs under:
~/.claude/dialogue-guard/ (CLAUDE_CONFIG_DIR) for Claude Code, ~/.copilot/dialogue-guard/
(COPILOT_HOME) for Copilot CLI. DIALOGUE_GUARD_DIR names another place. A terminal command works
on the files of the host this copy of the plugin is installed for; `config` prints which.
"""
# This file only dispatches; the code is in the guard/ package beside it (see guard/__init__.py).
import sys

from guard import cli, events, hooks

HOOKS = {"stop-hook": hooks.stop_hook, "prompt-hook": hooks.prompt_hook}


def main(arguments):
    if arguments and arguments[0] in HOOKS:
        run_hook(arguments[0])
        return 0
    return cli.main(arguments, description=__doc__)


def run_hook(name):
    """Run one hook. A hook must never break the user's session: whatever goes wrong in it is recorded
    as an error event, and the hook ends normally."""
    try:
        HOOKS[name]()
    except Exception as failure:
        record_failure(name, failure)


def record_failure(hook_name, failure):
    try:
        events.error(hook_name, repr(failure))
    except OSError:
        pass  # the log cannot be written either: there is nowhere left to report to


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
