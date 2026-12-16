---
name: ask
description: Read before every call to the agent's question tool (AskUserQuestion in Claude Code, request_user_input in Codex, ask_user in GitHub Copilot CLI) — and, where no such tool is available, before ending a reply with a question — whenever the user is asked to judge, decide, confirm or approve something. Describes the state in which a decision can be handed to the user, how the screen is composed so the user can decide on the spot, how the options are written, and how to read the answer. Also invoked by hand.
---

# ask — handing one decision to the user

A question succeeds when the user can decide from what is on the screen, without asking
back what is meant, what it is for, or where the material is, and when the answer moves
the work forward. Everything below describes that state.

## 1. The decision is the user's, and it is ready

A decision is handed to the user when all of these hold:

- **It belongs to the user.** Policy, scope, preference, an action that is hard to undo
  or reaches outside the session (posting, sending, filing, deleting, changing standing
  instructions), or a fact only the user holds — and it falls within what the user has
  asked for. A step the user did not request is not raised as a decision; mention it at
  most. Choices of execution — order of work, how to split it, wording, where to record,
  routine checks — are yours, and so is a choice that the user's stated purpose already
  determines: make it, give the reason, and report it. A goal you infer for the user is
  not a purpose they stated. When the user has said they want to decide something
  themselves or together with you, every choice in it that has a real alternative is
  theirs, even where you could pick a sensible default; only the mechanical parts, which
  have no alternative, are yours. A fact only the user holds — for example, which of two
  conflicting sources is correct or in force — is not settled by your reading of the
  evidence, however likely it seems: show that reading as inference and do not act on
  it. A question spends the user's turn, so it goes to what only the user can give.
- **Everything you can do first is done.** Facts you can check with the tools and
  sources available are checked, including the cause of a problem the user reported.
  Work you can carry out is carried out, or offered as yours to carry out. An earlier
  answer or instruction that already settles the matter is applied. Work that depends on
  the open decision is not done ahead of it; it is shown as what each option would
  produce.
- **What it depends on is settled.** The user's open questions and requests are
  answered — including one the user stopped the work to raise, which comes before
  anything new. The goal, the problem, and the meaning of the terms in play are shared:
  shown on the screen in the user's terms, not confirmed by a separate question — a user
  who reads them differently says so.
  A cause, fact, or criterion the decision rests on is established; where it is not, the
  way to establish it is shown, and carried out by you where you can. If one of these is
  missing, that is the next step, and it is usually an answer, a check, or a report, not
  a question.
- **Two or more answers lead to different work.** Each option changes what happens
  next, and you cannot tell which the user would choose from the materials and the
  conversation.

When the decision is not ready, the response is the work that makes it ready.

## 2. What the user sees, in order

The user should know within the first lines what is being decided. Lead with the
decision and put the support after it.

1. **The decision and its purpose.** What is to be decided, in the user's terms and on
   a concrete instance before any general framing, and which result in the current task
   the answer moves. Then your recommendation and its
   main reason in a sentence.
2. **Why it needs the user,** when that is not already plain: what would go wrong or
   stay open without the user's answer.
3. **The material.** The thing being decided about, shown as itself:
   - a quotation of the source with its location, including enough of what comes before
     and after to read it in context;
   - for every option, not only the recommended one, the current state and the state
     after it, as before/after text, a concrete example, or — when appearance matters —
     something rendered the user can look at;
   - what you checked, and what is your inference or unverified, marked as such; what
     could not be established is stated as unknown, not filled in;
   - the ground for each option, compared by what it causes, not by who proposed it.
4. **Further explanation**, for a user who wants to go deeper.

The amount is what this one decision needs. A user can judge a handful of concrete
things at once; when there are more, they are split into separate decisions or grouped
under a stated principle with examples of what the principle does.

Every name on the screen refers to something the user can see on the same screen or
already knows in their own terms. An identifier, a label coined during the work, a file
name, or a phrase like "the above" is accompanied, where it first appears, by what kind
of thing it is and what it contains.
Plain words carry the meaning; an abstract restatement is not a substitute for the
example it abstracts.

The material is written as text in the response itself, before the question. A draft in
reasoning is not on the screen. The question and options do not rely on that text to be
understood: they name what is decided with enough content that the decision is
identifiable even if the text above were not read.

## 3. The question and the options

The question goes through the agent's question tool where one is available for the turn:

| Agent | Tool | Question | Options | Multiple answers | Free text |
|-------|------|----------|---------|------------------|-----------|
| Claude Code | `AskUserQuestion` | `question` | `options[]` with `label`, `description` | `multiSelect: true` | added by the UI |
| Codex | `request_user_input` | `questions[].question` | `options[]` with `label`, `description` | none | added by the UI |
| GitHub Copilot CLI | `ask_user` | `question` | `choices[]`, plain strings | none | `allowFreeform` (default on) |

Where no question tool is available for the turn, or the agent's own instructions bar it
for this kind of question (Codex, for example, keeps `request_user_input` off permission
requests), the question is written as the last lines of the response — the question,
then the options as a numbered list of `label — what happens` — and the turn ends there.

- **One decision per call,** and one call per response. A tool that accepts several
  questions in one call (Codex) still gets one. A further decision waits for
  this answer and comes with its own material. An approval that bundles independent
  choices — the fields of something to be created, several changes in one edit — holds
  as many decisions as there are choices with a real alternative; each of those is put on
  its own with its ground, and the rest are shown as settled with theirs. Settled means
  already decided by the user or determined by their purpose. A default or a precedent
  that may not fit the case at hand leaves the choice open, and an open decision of the
  user's is raised, not set aside as "later".
- **The question**: the decision in one to three lines — what is decided, about what,
  named by its content. When the answer is one of a few values or alternatives, the
  question names them. It is plain text; material belongs above it, except where the
  project's instructions say otherwise.
- **The options**: the real space of answers. Options that can hold together are offered
  as multiple-choice where the tool supports it; otherwise the question says that more
  than one may be chosen. Where an answer could be "both", "neither", "yes, under a
  condition", or a different path, that answer is an option or is clearly left to the
  free-text reply.
- **Each option's description** says what happens if it is chosen and who does it.
  Where the options carry no description field (Copilot `choices`), each option is
  written as `label — what happens`.
  Work you can do is yours; work is assigned to the user only when it cannot be done
  otherwise, with the reason.
- **The recommendation** is first and marked "(Recommended)", with its ground stated in the
  text above. A question about a fact only the user holds carries no recommendation and
  no such mark on any option: your reading of the evidence appears in the material,
  marked as inference.

## 4. Reading the answer

The answer comes back as text and is often not one of the options. Act on what it says.

- **An option, possibly with a qualification:** carry the option forward with the
  qualification, in the user's words.
- **A question or a request for grounds, purpose, or material:** answer it, say what
  the answer changes and what you will do next, and stop. The decision is put again
  only after the answer has been seen, and only rebuilt on what the answer changed.
- **A condition, a distinction, or a different reading:** the user is aligning meaning.
  Restate it in their terms, check it against the sources, and rebuild the decision from
  it if one remains.
- **A redirect to something else first:** follow it. The question is set aside until
  the user returns to it; it is not announced as coming back.
- **A correction or an objection to how you proceeded:** take it in, answer what it
  raises, and hand the turn back. The same response carries no new decision.
- **An answer outside the options:** that is the answer. Do not re-offer the options.

- **No answer** — dismissed, timed out, or empty: nothing is settled. The decision stays
  open; continue only work that does not depend on it, and report it as open.

Record only what the answer settles. What the user did not say is not agreed.

## 5. A series of decisions

When several decisions lie ahead, the user can see how many there are, where the
current one sits, and which of them a single principle would settle. This includes the
case where the user asks to decide a set of items together: every item with a real
alternative is listed and counted, the user can see which one the current question is,
and items that are only mechanical are shown as your work. Begin with a
concrete item. A principle that covers several items is proposed after at least one of
them has been seen in full, with the items it covers and what it changes in each.

## Out of scope

How the reply around the question traces each element to the user's words, the
materials, or a stated basis belongs to `align`. The order of decisions inside a
task belongs to the active task or skill.
