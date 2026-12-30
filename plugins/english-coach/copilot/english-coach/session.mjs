// The coach in one Copilot CLI session: which prompts it checks, what it shows, and what its command
// does. Everything it needs from outside is handed in, so the tests run it without a CLI.
import {
  CHECK_HARD_LIMIT_MS,
  CHECK_RULES,
  COMMAND,
  CONTEXT_ROWS,
  contextOf,
  EXPLAIN_TIMEOUT_MS,
  FOLLOW_UP_RULES,
  TITLE,
  adviceOf,
  adviceRules,
  askedIn,
  checkPrompt,
  explainPrompt,
  explainRules,
  followUpPrompt,
  hasCode,
  isWorthShowing,
  kindOf,
  noteFor,
  parse,
  parseNotes,
  proseOf,
  recordOf,
  reviewOf,
} from '../../core/coach.mjs'
import { conversationIn, plain, typedIn } from './host.mjs'

export const DEFAULTS = {
  accept_cost: false,
  start_enabled: true,
  explain_also_in: '',
  show_on: 'one error',
  check_model: 'claude-haiku-5.5',
  explain_model: 'auto',
  check_timeout_seconds: 8,
}

const SHOW_ON = ['one error', 'two errors', 'never']
const LABEL = { error: 'error', slip: 'slip', phrase: 'expression' }

// After this many failed checks in a row the person is told, once.
const FAILURES_TOLD = 3

const seconds = ms => `${(ms / 1000).toFixed(1)} s`

const outcomeOf = review =>
  review.isRewritten
    ? `sent corrected (checked in ${seconds(review.waitMs)})`
    : review.isLate
      ? `sent as typed: the check took ${seconds(review.waitMs)}`
      : review.source === 'command'
        ? 'slash command, sent as typed'
        : review.source === 'code'
          ? 'prompt with code, sent as typed'
          : 'sent as typed'

const shown = review =>
  [
    `**${TITLE}** · ${outcomeOf(review)}`,
    ...(review.items.length === 0 ? ['No mistakes found.'] : []),
    ...review.items.map((item, at) => {
      const note = review.notes?.[at]

      return [
        `${at + 1}\\. **${LABEL[item.kind]}** ${plain(item.category)}`,
        `✗ ${plain(item.before)}`,
        `✓ **${plain(item.after)}**`,
        ...(note?.en ? [plain(note.en)] : []),
        ...(note?.also ? [plain(note.also)] : []),
      ].join('\n')
    }),
    ...(review.natural === null
      ? []
      : [
          [
            `★ More natural: **${plain(review.natural.text)}**`,
            ...(review.natural.en === '' ? [] : [plain(review.natural.en)]),
            ...(review.natural.also === '' ? [] : [plain(review.natural.also)]),
          ].join('\n'),
        ]),
    ...(review.another === null
      ? []
      : [
          [
            `↔ Another way: ${plain(review.another.before)} → **${plain(review.another.after)}**`,
            ...(review.another.en === '' ? [] : [plain(review.another.en)]),
            ...(review.another.also === '' ? [] : [plain(review.another.also)]),
          ].join('\n'),
        ]),
    ...(review.status === 'failed' && review.items.length > 0
      ? ['The explanation could not be fetched.']
      : []),
  ].join('\n\n')

/**
 * @param settings  () => { config, problem }: the settings as they are now
 * @param complete  one model call, as in model.mjs
 * @param events    () => the session's events
 * @param say       shows markdown to the person, in the conversation
 * @param log       the record on this machine
 */
export const createCoach = ({ settings, complete, events, say, log, path, now = Date.now }) => {
  const stats = { checks: 0, failures: 0, late: 0, totalMs: 0, maxMs: 0 }
  let last = null
  let turns = []
  // null until the person switches it in this session: the setting decides.
  let switched = null
  let failures = 0

  const current = () => {
    const { config, problem } = settings()
    const wrong =
      problem ??
      (SHOW_ON.includes(config.show_on)
        ? null
        : `${path}: "show_on" must be one of ${SHOW_ON.map(one => `"${one}"`).join(', ')}`)

    return {
      problem: wrong,
      isAccepted: wrong === null && config.accept_cost === true,
      isOn: switched ?? config.start_enabled,
      alsoIn: config.explain_also_in.trim().slice(0, 40),
      showOn: config.show_on,
      checkModel: config.check_model.trim() || DEFAULTS.check_model,
      explainModel: config.explain_model.trim() || DEFAULTS.explain_model,
      waitLimitMs: Math.max(1, config.check_timeout_seconds) * 1000,
    }
  }

  const whyInactive = ({ problem }) =>
    problem === null
      ? `${TITLE} is inactive: every English prompt waits for one extra model call and is replaced by its corrected text. To accept that, write \`{ "accept_cost": true }\` in \`${path}\`.`
      : `${TITLE} is inactive: its settings cannot be used. ${plain(problem)}`

  const tally = async (outcome, waitMs, reason) => {
    stats.checks += 1
    stats.failures += outcome === 'failed' ? 1 : 0
    stats.late += outcome === 'late' ? 1 : 0
    stats.totalMs += waitMs
    stats.maxMs = Math.max(stats.maxMs, waitMs)
    failures = outcome === 'failed' ? failures + 1 : 0

    if (failures === FAILURES_TOLD) {
      await say(
        `${TITLE}: the last ${FAILURES_TOLD} checks failed (${plain(reason)}), and the prompts were sent as typed. /${COMMAND} off turns the coach off.`,
      )
    }
  }

  // Starts the check and answers within the wait limit: the result, or null with `late`, a promise of
  // the result the prompt did not wait for.
  const check = async text => {
    const { checkModel, waitLimitMs } = current()
    const startedAt = now()
    let isLate = false

    const whole = (async () => {
      let parsed = null
      let reason = 'the answer was not in the form asked for'
      let before = []

      try {
        before = conversationIn(await events()).rows.slice(-CONTEXT_ROWS)
        parsed = parse(
          await complete({
            model: checkModel,
            system: CHECK_RULES,
            prompt: checkPrompt(text, before),
            // The prompt waits for this call.
            effort: 'low',
            timeoutMs: CHECK_HARD_LIMIT_MS,
          }),
        )
      } catch (error) {
        reason = String(error?.message ?? error)
      }

      const waitMs = now() - startedAt
      await tally(parsed === null ? 'failed' : isLate ? 'late' : 'ok', waitMs, reason).catch(
        () => undefined,
      )

      return parsed === null ? null : { ...parsed, waitMs, context: contextOf(before) }
    })()

    let timer
    const limit = new Promise(resolve => {
      timer = setTimeout(() => resolve('limit'), waitLimitMs)
    })
    const first = await Promise.race([whole, limit])
    clearTimeout(timer)

    if (first === 'limit') {
      isLate = true

      return { checked: null, late: whole }
    }

    return { checked: first, late: null }
  }

  const explain = async review => {
    const { explainModel, alsoIn } = current()
    let found = null

    try {
      found = parseNotes(
        await complete({
          model: explainModel,
          system: explainRules(alsoIn),
          prompt: explainPrompt(review),
          timeoutMs: EXPLAIN_TIMEOUT_MS,
        }),
        review.items.length,
        alsoIn,
      )
    } catch {
      // The review is then shown without explanations.
    }

    return found === null
      ? { ...review, status: 'failed' }
      : { ...review, ...found, status: 'done' }
  }

  // Keeps a review as the last one and shows it. The person's screen keeps the prompt as typed, so a
  // corrected text that was sent in its place is shown at once, whatever the settings say.
  const show = async review => {
    last = review
    turns = []

    if (review.items.length > 0) {
      log.add(recordOf(review))
    }

    if (review.isRewritten) {
      await say(`**${TITLE}** · sent as: ${plain(review.corrected)}`)
    }

    const worth = isWorthShowing(review, current().showOn)

    if (worth === 'notice') {
      await say(`${TITLE}: ${review.items.length} correction(s). \`/${COMMAND}\` shows them.`)
    }

    // The explanation is fetched while the agent already works.
    void explain(review)
      .then(async explained => {
        // A newer prompt may have been corrected meanwhile: that review stays the last one.
        if (last?.id === review.id) {
          last = explained
        }

        if (worth === true) {
          await say(`${shown(explained)}\n\nAsk about it: \`/${COMMAND} <question>\``)
        }
      })
      .catch(() => undefined)
  }

  // Shows a check the prompt did not wait for, once it ends.
  const showLater = (text, source, result, isLate, isAsked) =>
    void result
      .then(checked => reviewOf({ id: now(), text, source, checked, isLate, isAsked }))
      .then(review => (review !== null ? show(review) : isAsked ? tellFailed() : undefined))
      .catch(() => undefined)

  // A check the person asked to see has no result to show.
  const tellFailed = () => say(`${TITLE}: the check failed, so there is nothing to show.`)

  /** What the prompt hook answers for a prompt: its replacement, or undefined to leave it as typed. */
  const onPrompt = async prompt => {
    const { isAccepted, isOn } = current()

    if (!isAccepted) {
      return undefined
    }

    // The command's name in the message asks for this check to be shown: it is made with the coach off
    // and for a prompt it would pass over, and the prompt goes on without the name.
    const typed = typedIn(prompt)
    const { isOwn } = typed
    const { text, isAsked } = isOwn ? askedIn(typed.text) : { text: typed.text, isAsked: false }

    if (!isAsked && !isOn) {
      return undefined
    }

    const asTyped = isAsked ? { modifiedPrompt: text } : undefined
    const isRead = words => (isAsked ? words.trim() !== '' : kindOf(words) !== 'skip')

    // What follows a skill's name, and a prompt with a code block, go as typed: their English is only
    // read, after the prompt went on.
    if (!isOwn || hasCode(text)) {
      const prose = isOwn ? proseOf(text) : text

      if (isRead(prose)) {
        showLater(
          prose,
          isOwn ? 'code' : 'command',
          check(prose).then(({ checked, late }) => late ?? checked),
          false,
          isAsked,
        )
      }

      return asTyped
    }

    if (!isRead(text)) {
      return asTyped
    }

    const { checked, late } = await check(text)

    // Past the wait limit the prompt goes as typed; the check ends by itself and is shown then.
    if (late !== null) {
      showLater(text, 'prompt', late, true, isAsked)

      return asTyped
    }

    const review = reviewOf({ id: now(), text, source: 'prompt', checked, isLate: false, isAsked })

    if (review === null) {
      if (isAsked) {
        await tellFailed()
      }

      return asTyped
    }

    await show(review)

    return review.isRewritten
      ? { modifiedPrompt: review.corrected, additionalContext: noteFor(review.original) }
      : asTyped
  }

  const answer = async question => {
    const about = last

    if (about === null) {
      return `${TITLE}: there is no correction to ask about yet.`
    }

    try {
      const reply = await complete({
        model: current().explainModel,
        system: FOLLOW_UP_RULES,
        prompt: followUpPrompt(about, turns, question),
        timeoutMs: EXPLAIN_TIMEOUT_MS,
      })

      if (reply.trim() !== '') {
        turns = [...turns, { q: question, a: reply.trim() }]

        return `**${TITLE}** · ${plain(question)}\n\n${reply.trim()}`
      }
    } catch {
      // The sentence below says it.
    }

    return `${TITLE}: no answer came back. Please ask again.`
  }

  // A look back over the record: which mistakes keep coming back.
  const advise = async () => {
    const about = adviceOf(log.entries())

    if (about === null) {
      return `${TITLE}: no corrections are recorded yet, so there is nothing to look back on.`
    }

    try {
      const reply = await complete({
        model: current().explainModel,
        system: adviceRules(current().alsoIn),
        prompt: about.prompt,
        timeoutMs: EXPLAIN_TIMEOUT_MS,
      })

      if (reply.trim() !== '') {
        return `**${TITLE}** · what keeps coming back, from ${about.corrections} correction(s) in ${about.prompts} prompt(s)\n\n${reply.trim()}`
      }
    } catch {
      // The sentence below says it.
    }

    return `${TITLE}: the advice could not be written. Please ask again.`
  }

  /** What the command shows for what was typed after its name. */
  const command = async args => {
    const word = args.trim().toLowerCase()
    const state = current()

    if (!state.isAccepted) {
      return whyInactive(state)
    }

    if (word === 'off' || word === 'on') {
      switched = word === 'on'

      return switched ? `${TITLE} is on.` : `${TITLE} is off for this session.`
    }

    if (word === 'stats') {
      const mean = stats.checks === 0 ? 0 : Math.round(stats.totalMs / stats.checks)

      return `${TITLE}: this session ${stats.checks} check(s), ${stats.failures} failed, ${stats.late} past the ${state.waitLimitMs / 1000} s limit, mean ${mean} ms, longest ${stats.maxMs} ms. Corrections recorded so far: ${log.count()}.`
    }

    if (word === 'review') {
      return advise()
    }

    if (word !== '') {
      return answer(args.trim())
    }

    if (last !== null) {
      return shown(last)
    }

    return state.isOn
      ? `${TITLE}: no corrections yet.`
      : `${TITLE} is off. /${COMMAND} on turns it on.`
  }

  return {
    onPrompt,
    command,
    isAccepted: () => current().isAccepted,
    whyInactive: () => whyInactive(current()),
  }
}
