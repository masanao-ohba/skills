"""Scoring the user's interruptions: the one thing that changes the score without the assessor.

Both hooks read the same transcript again and again, so the session keeps a marker for every turn
already examined and each interruption is scored once.
"""
from .scoring import add_weight
from .transcript import ASSISTANT, INTERRUPT, USER

MAX_MARKERS = 400  # the newest markers are kept


def score_interruptions(session, turns, settings):
    """Add the interruption weight for each interruption not examined before, and mark what was examined.

    Return [(turn, ScoreChange)] for the interruptions scored."""
    examined = set(session.processed)
    scored = []
    for turn in turns[_first_unexamined(turns, examined):]:
        marker = _marker(turn)
        if marker is None or marker in examined:
            continue
        if turn.kind == INTERRUPT:
            scored.append((turn, add_weight(session.standing, INTERRUPT, settings, session.project)))
        examined.add(marker)
        session.processed.append(marker)
    del session.processed[:-MAX_MARKERS]
    return scored


def _marker(turn):
    """What identifies a turn in a later run; None for turns that are not marked.

    Assistant turns are not marked, because nothing in them is scored here, and a turn whose
    transcript entry has no uuid cannot be recognised again."""
    if turn.kind == ASSISTANT or not turn.uuid:
        return None
    return f"{turn.uuid}:{turn.kind}"


def _first_unexamined(turns, examined):
    """Where to start: after the last examined turn. In a session the guard sees for the first time,
    at its last prompt or interruption, so that an old history is never scored in one go."""
    last_examined = max((index for index, turn in enumerate(turns) if _marker(turn) in examined), default=None)
    if last_examined is not None:
        return last_examined + 1
    return max((index for index, turn in enumerate(turns) if turn.kind in (USER, INTERRUPT)), default=len(turns))
