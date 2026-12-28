// The coach in one Copilot CLI session: when it reads the conversation, what it shows, and what its
// command does. Everything it needs from outside is handed in, so the tests run it without a CLI.
import {
  ASSESS_TIMEOUT_MS,
  COMMAND,
  FOLLOW_UP_RULES,
  ROWS,
  TITLE,
  assessPrompt,
  assessRules,
  conversationOf,
  followUpPrompt,
  parse,
  recordOf,
} from '../../core/coach.mjs'
import { conversationIn, plain } from './host.mjs'

export const DEFAULTS = {
  accept_cost: false,
  suggest_also_in: '',
  assess_model: 'auto',
}

// After this many failed calls in a row the person is told, once.
const FAILURES_TOLD = 3

const shown = advice =>
  [
    `**${TITLE}** · ${advice.dimension}${advice.aspect === '' ? '' : ` (${plain(advice.aspect)})`}`,
    ...(advice.quote === '' ? [] : [`" ${plain(advice.quote)}`]),
    `✎ **${plain(advice.suggestion)}**`,
    ...(advice.translation === '' ? [] : [`✎ ${plain(advice.translation)}`]),
    ...(advice.example === '' ? [] : [`★ ${plain(advice.example)}`]),
  ].join('\n\n')

/**
 * @param settings  () => { config, problem }: the settings as they are now
 * @param complete  one model call, as in model.mjs
 * @param events    () => the session's events
 * @param say       shows markdown to the person, in the conversation
 * @param log       the record on this machine
 */
export const createCoach = ({ settings, complete, events, say, log, path, now = Date.now }) => {
  const stats = { assessed: 0, advised: 0, failed: 0 }
  let given = []
  let turns = []
  let isSwitchedOn = true
  let isAssessing = false
  let failures = 0

  const current = () => {
    const { config, problem } = settings()

    return {
      problem,
      isAccepted: problem === null && config.accept_cost === true,
      alsoIn: config.suggest_also_in.trim().slice(0, 40),
      model: config.assess_model.trim() || DEFAULTS.assess_model,
    }
  }

  const whyInactive = ({ problem }) =>
    problem === null
      ? `${TITLE} is inactive: it makes one extra model call after every completed response. To accept that cost, write \`{ "accept_cost": true }\` in \`${path}\`.`
      : `${TITLE} is inactive: its settings cannot be used. ${plain(problem)}`

  const failed = async error => {
    stats.failed += 1
    failures += 1

    if (failures === FAILURES_TOLD) {
      await say(
        `${TITLE}: the last ${FAILURES_TOLD} readings failed (${plain(String(error?.message ?? error))}). /${COMMAND} off turns the coach off.`,
      )
    }
  }

  // One reading at a time: a response that ends while the last one is still being read is covered by
  // the next.
  const assess = async () => {
    const { isAccepted, alsoIn, model } = current()

    if (!isAccepted || !isSwitchedOn || isAssessing) {
      return
    }

    isAssessing = true

    try {
      const { rows, isTyped } = conversationIn(await events())
      const conversation = conversationOf(rows.slice(-ROWS))

      if (!isTyped || conversation === '') {
        return
      }

      const reply = await complete({
        model,
        system: assessRules(alsoIn),
        prompt: assessPrompt(conversation, given),
        timeoutMs: ASSESS_TIMEOUT_MS,
      })
      const found = parse(reply, alsoIn)
      stats.assessed += 1

      if (found === null) {
        await failed('the answer was not in the form asked for')

        return
      }

      failures = 0

      if (found === 'none' || !isSwitchedOn) {
        return
      }

      const advice = { id: now(), ...found }
      given = [...given, advice].slice(-20)
      turns = []
      stats.advised += 1
      log.add(recordOf(advice))
      await say(`${shown(advice)}\n\nAsk about it: \`/${COMMAND} <question>\``)
    } catch (error) {
      stats.assessed += 1
      await failed(error).catch(() => undefined)
    } finally {
      isAssessing = false
    }
  }

  const answer = async question => {
    const about = given.at(-1)

    if (about === undefined) {
      return `${TITLE}: there is no suggestion to ask about yet.`
    }

    try {
      const { rows } = conversationIn(await events())
      const reply = await complete({
        model: current().model,
        system: FOLLOW_UP_RULES,
        prompt: followUpPrompt(conversationOf(rows.slice(-ROWS)), about, turns, question),
        timeoutMs: ASSESS_TIMEOUT_MS,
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

  /** What the command shows for what was typed after its name. */
  const command = async args => {
    const word = args.trim().toLowerCase()
    const now = current()

    if (!now.isAccepted) {
      return whyInactive(now)
    }

    if (word === 'off' || word === 'on') {
      isSwitchedOn = word === 'on'

      return isSwitchedOn ? `${TITLE} is on.` : `${TITLE} is off for this session.`
    }

    if (word === 'stats') {
      return `${TITLE}: this session ${stats.assessed} response(s) read, ${stats.advised} suggestion(s), ${stats.failed} failed. Suggestions recorded so far: ${log.count()}.`
    }

    if (word !== '') {
      return answer(args.trim())
    }

    const last = given.at(-1)

    if (last !== undefined) {
      return shown(last)
    }

    return isSwitchedOn
      ? `${TITLE}: no suggestions yet. The coach speaks up only when it sees something worth changing.`
      : `${TITLE} is off. /${COMMAND} on turns it on.`
  }

  return {
    assess,
    command,
    isAccepted: () => current().isAccepted,
    whyInactive: () => whyInactive(current()),
  }
}
