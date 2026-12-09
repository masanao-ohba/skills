"""When the hooks do nothing: the conditions under which the guard stands aside."""
import os

from . import host

# Set by the assessor for its own `claude -p` or `copilot -p` run. That run fires the plugin's hooks too.
ASSESSOR_RUN_ENV = "DIALOGUE_GUARD_INNER"

# Claude Code passes the plugin's userConfig option "accept_cost_and_lock" to hook processes under this name.
CONSENT_ENV = "CLAUDE_PLUGIN_OPTION_ACCEPT_COST_AND_LOCK"

# Claude Code passes its entrypoint to hooks: "cli" when interactive, "sdk-cli" under `claude -p`,
# even when that was started from an interactive session's shell.
ENTRYPOINT_ENV = "CLAUDE_CODE_ENTRYPOINT"


def inside_assessor_run():
    """True inside the assessor's own run, where the guard must not assess the assessor."""
    return os.environ.get(ASSESSOR_RUN_ENV) == "1"


def consent_given(settings):
    """True once the user has accepted the usage cost and the locks.

    Under Claude Code that is the plugin's option. Copilot CLI passes a plugin no option, so there
    it is the key "accept_cost_and_lock" the user writes in config.json."""
    if host.HOST == host.COPILOT:
        return settings.accept_cost_and_lock
    return os.environ.get(CONSENT_ENV, "").strip().lower() in ("true", "1", "yes", "on")


def session_is_guarded(settings):
    """True when the guard is switched on and a person operates the session.

    Copilot CLI does not tell a hook whether anyone operates the session; a session nobody operates
    is recognised there from its transcript (Transcript.unattended)."""
    if host.HOST == host.COPILOT:
        return settings.enabled
    return settings.enabled and os.environ.get(ENTRYPOINT_ENV, "") not in settings.exclude_entrypoints


def written_by_user(settings, prompt):
    """False for a prompt the host submitted itself (Claude Code's <task-notification> from a background task)."""
    prompt = (prompt or "").lstrip()
    return not any(prompt.startswith(prefix) for prefix in settings.exclude_prompt_prefixes if prefix)
