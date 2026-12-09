"""Turning what happened into a change of the session's score."""
from __future__ import annotations

import os
from dataclasses import dataclass

from .stage import RECENT_WINDOW

REASON_CHARS = 200  # how much of the assessor's reason is kept as the session's unresolved problem


@dataclass(frozen=True)
class ScoreChange:
    delta: float       # what was added to the score
    multiplier: float  # the project's multiplier
    score: float       # the score afterwards


def add_weight(standing, label, settings, project):
    """Add the label's weight to the score, which never goes below 0. Return the ScoreChange.

    A positive weight is multiplied by the project's multiplier. A label without a weight adds 0."""
    multiplier = project_multiplier(settings.project_multipliers, project)
    weight = settings.weights.get(label, 0.0)
    if weight > 0:
        weight *= multiplier
    before = standing.score
    after = max(0.0, before + weight)
    standing.score = round(after, 3)
    return ScoreChange(delta=round(after - before, 3), multiplier=multiplier, score=standing.score)


def apply_assessment(standing, assessment, settings, project):
    """Apply one assessment of a response: its weight, the weight of a dropped object if the assessor
    reported one, and its place among the recent assessments. Return the ScoreChange of the response."""
    change = add_weight(standing, assessment.label, settings, project)
    if assessment.object_dropped:
        extra = add_weight(standing, "object_dropped", settings, project)
        change = ScoreChange(delta=round(change.delta + extra.delta, 3), multiplier=change.multiplier,
                             score=extra.score)
    _remember(standing, assessment)
    return change


def _remember(standing, assessment):
    """Keep the recent assessments and the unresolved problem up to date.

    "looping" names the problem that remains; "resolved" clears it and the assessments before it."""
    if assessment.label == "looping":
        standing.unresolved_problem = assessment.reason[:REASON_CHARS]
    if assessment.label == "resolved":
        standing.unresolved_problem = None
        standing.recent_labels.clear()
    standing.recent_labels.append(assessment.label)
    del standing.recent_labels[:-RECENT_WINDOW]


def project_multiplier(multipliers, project):
    """The multiplier of the first configured path the project is at or under; otherwise the default."""
    if project:
        project = _real_path(project)
        for path, multiplier in multipliers.items():
            if path != "default" and (project == _real_path(path) or project.startswith(_real_path(path) + os.sep)):
                return float(multiplier)
    return float(multipliers["default"])


def _real_path(path):
    return os.path.realpath(os.path.expanduser(path))
