"""The two hooks, as the sequence of steps each one takes.

  stop_hook    after a completed response: score interruptions, have the response assessed, update the stage
  prompt_hook  before a prompt: refuse it during a lock; otherwise pass it with any warning and inbox messages
"""
from __future__ import annotations

import hashlib
from dataclasses import dataclass

from . import events, files, host, messages
from .assessor import Evidence, ask_assessor, build_evidence
from .copilot_transcript import read_copilot_transcript
from .bypass import consent_given, inside_assessor_run, session_is_guarded, written_by_user
from .hook_io import pass_prompt, read_hook_input, refuse_prompt, show_user
from .inbox import take_inbox
from .interruptions import score_interruptions
from .scoring import apply_assessment
from .sessions import Standing, open_sessions
from .settings import SettingsError, load_settings
from .stage import LOCK, move_to, release_expired_lock, stage_for
from .stage_command import run_stage_command
from .transcript import read_transcript
from .verdict import judge

ASSESSOR_FAILURES_BEFORE_NOTICE = 3  # failures in a row after which the user is told, once


@dataclass(frozen=True)
class PendingAssessment:
    """A completed response that has not been assessed yet."""
    key: str           # identifies the response, so that it is assessed once
    request_text: str  # the user's prompt it answers
    response: str
    evidence: Evidence


def stop_hook():
    if inside_assessor_run():
        return
    hook = read_hook_input()
    try:
        settings = load_settings()
    except SettingsError:
        return  # the prompt hook tells the user
    if not consent_given(settings) or not session_is_guarded(settings):
        return
    transcript = _read_transcript(hook.transcript_path, completed_response=True)
    # A response to a prompt the user did not write is not the user's activity. An interruption in
    # it is scored by the next prompt hook.
    if transcript is None or transcript.unattended or not written_by_user(settings, transcript.last_prompt):
        return
    response = hook.response or transcript.last_response()
    with open_sessions() as store:
        session = _resume_session(store, hook, settings, files.now())
        _score_interruptions(session, transcript, settings, found_by="stop")
        pending = _pending_assessment(session, transcript, response, settings)
    # The assessor takes seconds. It runs without the state lock, so that the hooks of other
    # sessions do not wait for it.
    reply = ask_assessor(pending.evidence, settings) if pending else None
    notice = None
    with open_sessions() as store:
        session = _resume_session(store, hook, settings, files.now())
        if pending:
            notice = _apply_reply(store, session, pending, reply, settings)
        _, stage_event = _update_stage(session, settings, files.now())
        if notice and host.HOST == host.COPILOT:
            # Copilot CLI shows nothing a Stop hook answers: the notice waits for the next prompt.
            store.pending_notice, notice = notice, None
    run_stage_command(settings.on_stage_change, stage_event)
    if notice:
        show_user(notice)


def prompt_hook():
    if inside_assessor_run():
        return
    try:
        settings = load_settings()
    except SettingsError as problem:
        show_user(messages.not_running(problem))
        return
    hook = read_hook_input()
    if not session_is_guarded(settings) or not written_by_user(settings, hook.prompt):
        return
    if not consent_given(settings):
        _show_inactive_notice_once()
        return
    now = files.now()
    with open_sessions() as store:
        store.inactive_notice_shown = False  # so that the notice appears again if consent is ever withdrawn
        notice, store.pending_notice = store.pending_notice, None
        session = _resume_session(store, hook, settings, now)
        # Stop does not run for a response the user interrupted: catch up on what it did not see.
        transcript = _read_transcript(hook.transcript_path)
        if transcript is not None:
            _score_interruptions(session, transcript, settings, found_by="prompt-catchup")
        trigger, stage_event = _update_stage(session, settings, now)
        locked = session.standing.stage == LOCK
        if locked:
            events.blocked(session, hook.prompt)
        else:
            inbox = take_inbox()  # a refused prompt leaves the inbox for the next one
    run_stage_command(settings.on_stage_change, stage_event)
    if locked:
        refuse_prompt(messages.locked(session.standing, settings, now))
    else:
        for_user, for_agent = messages.for_passed_prompt(session.standing, trigger, inbox, settings, now)
        pass_prompt(([notice] if notice else []) + for_user, for_agent)


# ----------------------------------------------------------------------------- the steps

def _read_transcript(path, completed_response=False):
    """The session's conversation, read from the file the host keeps it in. The Stop hook asks for
    the completed response: Claude Code hands it over, Copilot CLI's log may not hold it yet."""
    if host.HOST == host.COPILOT:
        return read_copilot_transcript(path, completed_response)
    return read_transcript(path)


def _show_inactive_notice_once():
    """Tell the user, at the first prompt only, that the guard is installed but waiting for consent."""
    with open_sessions() as store:
        already_shown, store.inactive_notice_shown = store.inactive_notice_shown, True
    if not already_shown:
        show_user(messages.inactive_notice())


def _resume_session(store, hook, settings, now):
    """The hook's session with this moment of activity recorded. A session idle too long starts over."""
    session = store.session(hook.session_id)
    idle_hours = session.standing.idle_hours(now)
    if idle_hours is not None and idle_hours >= settings.idle_reset_hours:
        events.idle_reset(session, idle_hours)
        session.standing = Standing()
    session.standing.touch(now, settings.continuous.gap_minutes)
    session.project = hook.project
    session.updated_at = now
    store.last_session_id = session.id
    return session


def _score_interruptions(session, transcript, settings, found_by):
    for turn, change in score_interruptions(session, transcript.turns, settings):
        events.interrupted(session, turn, change, source=found_by)


def _pending_assessment(session, transcript, response, settings):
    """The completed response with the evidence to judge it on; None when there is nothing to assess
    or it has been assessed already."""
    request = transcript.last_user_turn()
    if not response.strip() or request is None:
        return None
    key = f"{request.uuid}:{hashlib.sha256(response.encode()).hexdigest()[:16]}"
    if session.last_assessed == key:
        return None
    evidence = build_evidence(transcript.turns, response, settings.progress_context_events)
    return PendingAssessment(key, request.text, response, evidence)


def _apply_reply(store, session, pending, reply, settings):
    """Apply the assessor's reply to the session. Return a notice for the user, or None.

    A run that gave no usable reply changes nothing in the session and is recorded as an error.
    When that keeps happening the guard is not guarding, so the user is told."""
    session.last_assessed = pending.key
    if reply.decision is None:
        events.error("assessor", reply.output)
        store.assessor_failures += 1
        if store.assessor_failures == ASSESSOR_FAILURES_BEFORE_NOTICE:
            return messages.assessor_failing(store.assessor_failures, reply.output)
        return None
    store.assessor_failures = 0
    assessment = judge(reply, pending.evidence)
    change = apply_assessment(session.standing, assessment, settings, session.project)
    events.assessed(session, assessment, change, pending.request_text, pending.response)
    return None


def _update_stage(session, settings, now):
    """Bring the session's stage up to date and record a change.

    Return (what the stage rests on, the stage event or None). The caller hands the event to the
    user's on_stage_change command after it has let go of the state lock."""
    release_expired_lock(session.standing, settings, now)
    stage, trigger = stage_for(session.standing, settings, now)
    change = move_to(session.standing, stage, trigger, settings, now)
    return trigger, (events.stage_changed(session, change, now) if change else None)
