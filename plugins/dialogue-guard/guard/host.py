"""Which agent CLI the guard is running under: Claude Code or GitHub Copilot CLI.

Both load the same plugin and run the same two hooks. They differ in where they keep their files,
how they write a transcript, what a hook may answer, how the user's consent arrives and which
command the assessor runs. Every module that differs asks here which host this is.
"""
import os

CLAUDE = "claude"
COPILOT = "copilot"

# Copilot CLI passes a hook the folder of its hook file under this name. Claude Code does not set it.
COPILOT_HOOK_ENV = "COPILOT_HOOK_DIR"

# Names a host outright, for a set-up the detection below does not recognise.
HOST_ENV = "DIALOGUE_GUARD_HOST"

PLUGIN_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def claude_dir():
    """Claude Code's configuration directory."""
    return os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(os.path.expanduser("~"), ".claude")


def copilot_dir():
    """Copilot CLI's configuration directory."""
    return os.environ.get("COPILOT_HOME") or os.path.join(os.path.expanduser("~"), ".copilot")


def _detect():
    """A hook is told by the host that runs it. A terminal command has no host, so it goes by where
    this copy of the plugin is installed: under Copilot CLI's directory, or anywhere else."""
    named = os.environ.get(HOST_ENV)
    if named in (CLAUDE, COPILOT):
        return named
    if os.environ.get(COPILOT_HOOK_ENV):
        return COPILOT
    installed_in = os.path.realpath(PLUGIN_DIR)
    if installed_in.startswith(os.path.realpath(copilot_dir()) + os.sep):
        return COPILOT
    return CLAUDE


HOST = _detect()
CONFIG_DIR = copilot_dir() if HOST == COPILOT else claude_dir()
