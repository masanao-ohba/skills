"""on_stage_change: the user's own command, told about every change of stage."""
import json
import subprocess

from . import events

TIMEOUT_SEC = 20
STDERR_CHARS = 200


def run_stage_command(command, stage_event):
    """Hand the stage event, as JSON on stdin, to the command, if there is an event and a command is set.

    The command is the user's and can fail; a failure is recorded and the hook goes on."""
    if stage_event is None or not command.strip():
        return
    try:
        run = subprocess.run(command, shell=True, input=json.dumps(stage_event, ensure_ascii=False), text=True,
                             timeout=TIMEOUT_SEC, capture_output=True)
    except subprocess.TimeoutExpired:
        events.error("on_stage_change", f"timed out after {TIMEOUT_SEC} s: {command}")
    except OSError as problem:
        events.error("on_stage_change", f"{problem}: {command}")
    else:
        if run.returncode != 0:
            events.error("on_stage_change", f"exit {run.returncode}: {command}: {run.stderr.strip()[:STDERR_CHARS]}")
