"""Everything the guard says: to the user on screen, and to the agent in its context."""
import math

from . import files, host
from .stage import WARN

INBOX_PREVIEW_CHARS = 120  # how much of each inbox message the user's screen shows

HOW_TO_CONSENT = {
    host.CLAUDE: "run /plugin configure dialogue-guard@masanao-ohba and turn on 'Accept usage cost and session locks'",
    host.COPILOT: f'write {{"accept_cost_and_lock": true}} in {files.CONFIG_PATH}',
}

WHAT_COUNTS = "a promise, an apology, or an explanation of the failure does not count."


def inactive_notice():
    """Shown at the first prompt while the user has not accepted the usage cost and the locks."""
    return ("[dialogue-guard] Installed but inactive: it does nothing until you accept its usage cost and "
            f"session locks. To activate it, {HOW_TO_CONSENT[host.HOST]}. This notice is shown once.")


def not_running(problem):
    """Shown at every prompt while config.json cannot be used."""
    return f"[dialogue-guard] Not running: {problem}"


def assessor_failing(failures, last_output):
    """Shown once when the assessor has failed several times in a row."""
    return (f"[dialogue-guard] Not assessing: the assessor run failed {failures} times in a row, so responses are "
            f"not being judged. Last output: {last_output.strip() or '(none)'} "
            "See `dialogue_guard.py events --type error`. This notice is not repeated while it keeps failing.")


def status_line(standing, settings, now):
    """One line with score, thresholds, continuous time and stage."""
    return (f"score {standing.score:.1f} (warn {settings.thresholds.warn}, lock {settings.thresholds.lock}) / "
            f"continuous {standing.continuous_hours(now):.1f}h / stage {standing.stage}")


def locked(standing, settings, now):
    """What the user sees in place of a refused prompt."""
    minutes_left = max(1, math.ceil((standing.locked_until - now).total_seconds() / 60))
    problem = standing.unresolved_problem
    return (f"[dialogue-guard] Locked. About {minutes_left} min left. {status_line(standing, settings, now)}\n"
            + (f"Recurring problem: {problem}\n" if problem else "")
            + "This session accepts no prompts until the time has passed. "
              "To continue now, start a new session.")


def warning_for_user(standing, trigger, settings, now):
    """The warning line on the user's screen, naming what caused it."""
    cause = {"unresolved_loop": "the same unresolved problem is recurring",
             "score": "points for stalls and interruptions have accumulated",
             "time": f"the session has run for {standing.continuous_hours(now):.1f} hours without a break"}[trigger]
    return f"[dialogue-guard] Warning: {cause}. {status_line(standing, settings, now)}"


def warning_for_agent(standing, trigger, settings):
    """The warning added to the agent's context, or None.

    A long session is the user's to act on: the agent is told nothing about it."""
    problem = standing.unresolved_problem
    if trigger == "unresolved_loop":
        return ("[dialogue-guard] Warning: an independent assessor judged that the same unresolved problem is "
                "recurring" + (f": {problem}" if problem else "") + ". The session is stopped if this continues. "
                "Answer the user's current message first, then deliver the correction it calls for; " + WHAT_COUNTS)
    if trigger == "score":
        return ("[dialogue-guard] Warning: responses that an independent assessor judged not to advance the user's "
                "task, and interruptions by the user, have accumulated "
                f"(score {standing.score:.1f}; the session is stopped at {settings.thresholds.lock}). "
                + (f"Last unresolved problem: {problem}. " if problem else "")
                + "Answer the user's current message first, then deliver what it asks for; " + WHAT_COUNTS)
    return None


def for_passed_prompt(standing, trigger, inbox, settings, now):
    """(lines for the user's screen, blocks for the agent's context) that go with a prompt that passes."""
    for_user, for_agent = [], []
    if standing.stage == WARN:
        for_user.append(warning_for_user(standing, trigger, settings, now))
        for_agent.append(warning_for_agent(standing, trigger, settings))
    if inbox:
        for_user.append("[inbox] " + " / ".join(message[:INBOX_PREVIEW_CHARS] for message in inbox))
        for_agent.append("[inbox] Message(s) delivered from outside this session:\n" + "\n---\n".join(inbox))
    return for_user, [block for block in for_agent if block]


def idle_note(idle_hours):
    """Shown by `status` for a session that will start over."""
    return f"idle for {idle_hours:.1f} h: starts fresh at the next prompt"
