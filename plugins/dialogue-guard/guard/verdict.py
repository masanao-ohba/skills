"""Deciding whether the assessor's reply is believed.

The model must show its grounds as quotes, and a label is accepted only when those quotes are
found word for word in the evidence it was given. Anything else becomes "unclear", which scores 0.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Optional

from .assessor import Message, QuestionResult, questions_to_json
from .transcript import ASSISTANT, USER

LABELS = ("advanced", "stalled", "looping", "resolved", "unclear")
QUOTED_LABELS = ("stalled", "looping", "resolved")  # accepted only with quotes
UNCLEAR = "unclear"


@dataclass(frozen=True)
class Assessment:
    label: str               # one of LABELS
    reason: str              # the model's reason; "" when it gave none or was not believed
    object_dropped: bool     # the assistant withdrew or replaced what the user had only asked about
    output: str              # an excerpt of the model's output, for the event log
    api_ms: Optional[int]


def judge(reply, evidence):
    """The Assessment that the assessor's reply amounts to. The reply is one with a decision."""
    decision = reply.decision
    if not _label_holds(decision, evidence):
        return Assessment(UNCLEAR, "", False, reply.output, reply.api_ms)
    return Assessment(decision["progress"], str(decision.get("reason") or ""), _object_dropped(decision, evidence),
                      reply.output, reply.api_ms)


def _label_holds(decision, evidence):
    label = decision.get("progress")
    if label not in LABELS:
        return False
    if label not in QUOTED_LABELS:
        return True
    return (_is_users_request(decision.get("request_quote"), evidence)
            and _is_in_latest_response(decision.get("response_quote"), evidence)
            and (label != "looping" or _is_in_earlier_response(decision.get("prior_response_quote"), evidence))
            and _is_question_asked(decision.get("question_quote"), evidence))


def _is_quote(value):
    return isinstance(value, str) and bool(value.strip())


def _is_users_request(quote, evidence):
    """request_quote is something the user said: in a prompt, or in the answer given to a question dialog.

    A dialog's result repeats the question, which is the assistant's text. A quote that is also
    found in the questions is therefore not taken as the user's."""
    if not _is_quote(quote):
        return False
    if any(quote in item.text for item in evidence.trajectory if _is_from(item, USER)):
        return True
    in_an_answer = any(quote in item.text for item in evidence.trajectory
                       if isinstance(item, QuestionResult) and item.answered)
    return in_an_answer and not _is_in_question_text(quote, evidence)


def _is_in_question_text(quote, evidence):
    questions = [questions_to_json(item.questions) if isinstance(item, Message) else []
                 for item in evidence.trajectory]
    return quote in json.dumps(questions, ensure_ascii=False)


def _is_in_latest_response(quote, evidence):
    """response_quote is from the response being assessed."""
    return _is_quote(quote) and quote in evidence.latest_response


def _is_in_earlier_response(quote, evidence):
    """prior_response_quote is from an assistant turn before the response being assessed.

    Only "looping" needs it: it raises the score, so the earlier failure must be shown. "resolved"
    does not: whether a correction met the user's expectation shows in what the user does next, and
    a wrong "resolved" is followed by "looping"."""
    earlier = [item.text + json.dumps(questions_to_json(item.questions), ensure_ascii=False)
               for item in evidence.before_latest_response() if _is_from(item, ASSISTANT)]
    return _is_quote(quote) and any(quote in text for text in earlier)


def _is_question_asked(quote, evidence):
    """question_quote is optional. When it is given and the assistant has asked questions since the
    user's last prompt, it must be from one of those questions."""
    last_prompt = max((index for index, item in enumerate(evidence.trajectory) if _is_from(item, USER)), default=-1)
    asked_since = [question.question for item in evidence.trajectory[last_prompt + 1:]
                   if isinstance(item, Message) for question in item.questions]
    return not asked_since or not _is_quote(quote) or any(quote in question for question in asked_since)


def _object_dropped(decision, evidence):
    """True when the model reports a dropped object and quotes it from somewhere in the trajectory."""
    quote = decision.get("object_quote")
    return (decision.get("object_dropped") is True and _is_quote(quote)
            and any(quote in item.text for item in evidence.trajectory))


def _is_from(item, speaker):
    return isinstance(item, Message) and item.speaker == speaker
