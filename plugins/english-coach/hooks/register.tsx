import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import {
  CHECK_HARD_LIMIT_MS,
  CHECK_RULES,
  CHECK_SCHEMA,
  COMMAND,
  CONTEXT_ROWS,
  EXPLAIN_SCHEMA,
  EXPLAIN_TIMEOUT_MS,
  FOLLOW_UP_RULES,
  TITLE,
  checkPrompt,
  contextOf,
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
} from '../core/coach.mjs'
import type { Checked, Row } from '../core/coach.mjs'
import type {
  Another,
  ChatTurn,
  Natural,
  Note,
  Review,
  Stats,
} from '../types'

const PANE = 'english-coach'

// What the person can change in the settings menu (plugin.json `userConfig`).
type OpenOn = 'one error' | 'two errors' | 'never'
type Settings = {
  // Their consent to the cost: nothing runs until it is given.
  isAccepted: boolean
  isOnAtStart: boolean
  openOn: OpenOn
  // The check that holds the prompt back, and the explanation that does not.
  checkModel: string
  explainModel: string
  // How long a prompt waits for its check before it is sent as typed.
  waitLimitMs: number
  // A second language the explanations are also given in; '' for English only.
  alsoIn: string
}

let settings: Settings = {
  isAccepted: false,
  isOnAtStart: true,
  openOn: 'one error',
  checkModel: 'haiku',
  explainModel: 'sonnet',
  waitLimitMs: 8000,
  alsoIn: '',
}

const readSettings = (options: PluginOptions): Settings => {
  const word = (key: string, fallback: string): string => {
    const value = options[key]

    return typeof value === 'string' && value.trim() !== ''
      ? value.trim()
      : fallback
  }
  const amount = (key: string, fallback: number): number => {
    const value = options[key]

    return typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? value
      : fallback
  }
  const openOn = word('open_pane_on', 'one error')

  return {
    isAccepted: options.accept_cost === true,
    isOnAtStart: options.start_enabled !== false,
    openOn:
      openOn === 'two errors' || openOn === 'never' ? openOn : 'one error',
    checkModel: word('check_model', 'haiku'),
    explainModel: word('explain_model', 'sonnet'),
    waitLimitMs: Math.max(1, amount('check_timeout_seconds', 8)) * 1000,
    alsoIn: word('explain_also_in', '').slice(0, 40),
  }
}

const LOG_KEY = 'log'
const LOG_MAX = 1000
const WAITS_KEY = 'waits'
const WAITS_MAX = 2000
const NOTICED_KEY = 'inactiveNoticed'

// null until the person switches it in this session: the setting decides.
const enabled = atom({ plugin: 'english-coach', key: 'enabled' } as const, null)
const last = atom({ plugin: 'english-coach', key: 'last' } as const, null, {
  shape: 'review-6',
})
const chat = atom({ plugin: 'english-coach', key: 'chat' } as const, [], {
  shape: 'chat-1',
})
const stats = atom(
  { plugin: 'english-coach', key: 'stats' } as const,
  { checks: 0, failures: 0, late: 0, totalMs: 0, maxMs: 0 },
  { shape: 'stats-2' },
)

type Outcome = 'ok' | 'failed' | 'late'
type Engine = EngineInterface

const isOn = async ($: Engine): Promise<boolean> =>
  settings.isAccepted && ((await read($, enabled)) ?? settings.isOnAtStart)

// The messages just before the prompt; none when they cannot be read.
const rowsBefore = async ($: Engine): Promise<Row[]> => {
  try {
    const rows = await $.session.messages({ last: CONTEXT_ROWS })

    return Array.isArray(rows)
      ? rows.map(row => ({ role: row.role, text: row.text }))
      : []
  } catch {
    return []
  }
}

const count1 = async (
  $: Engine,
  waitMs: number,
  outcome: Outcome,
  chars: number,
) => {
  await update($, stats, (now: Stats) => ({
    checks: now.checks + 1,
    failures: now.failures + (outcome === 'failed' ? 1 : 0),
    late: now.late + (outcome === 'late' ? 1 : 0),
    totalMs: now.totalMs + waitMs,
    maxMs: Math.max(now.maxMs, waitMs),
  }))

  try {
    const held = (await $.store.get(WAITS_KEY)) as unknown
    const waits = Array.isArray(held) ? held : []
    waits.push({ at: await $.clock.now(), ms: waitMs, chars, outcome })
    await $.store.set(WAITS_KEY, waits.slice(-WAITS_MAX))
  } catch {
    // A wait that cannot be written is one sample fewer.
  }
}

// Starts the check and answers within the wait limit: the result, or null
// with `late`, a promise of the result the prompt did not wait for.
const check = async (
  $: Engine,
  text: string,
): Promise<{ checked: Checked | null; late?: Promise<Checked | null> }> => {
  const startedAt = await $.clock.now()
  const rows = await rowsBefore($)
  const prompt = checkPrompt(text, rows)
  let isLate = false

  const whole = (async (): Promise<Checked | null> => {
    let parsed: ReturnType<typeof parse> = null

    try {
      const reply = await $.model.complete({
        model: settings.checkModel,
        system: CHECK_RULES,
        prompt,
        schema: CHECK_SCHEMA,
        effort: 'low',
        maxTokens: Math.min(4000, 600 + Math.ceil(text.length / 2)),
        timeoutMs: CHECK_HARD_LIMIT_MS,
      })

      parsed = reply.isAnswered ? parse(reply.text) : null
    } catch {
      parsed = null
    }

    const waitMs = (await $.clock.now()) - startedAt
    await count1(
      $,
      waitMs,
      parsed === null ? 'failed' : isLate ? 'late' : 'ok',
      text.length,
    )

    return parsed === null
      ? null
      : { ...parsed, waitMs, context: contextOf(rows) }
  })()

  const limit = new Promise<'limit'>(resolve => {
    $.clock.after(settings.waitLimitMs, () => resolve('limit'))
  })
  const first = await Promise.race([whole, limit])

  if (first === 'limit') {
    isLate = true

    return { checked: null, late: whole }
  }

  return { checked: first }
}

const record = async ($: Engine, review: Review) => {
  try {
    const held = (await $.store.get(LOG_KEY)) as unknown
    const log = Array.isArray(held) ? held : []
    log.push(recordOf(review))
    await $.store.set(LOG_KEY, log.slice(-LOG_MAX))
  } catch {
    // The record is a convenience: a store that cannot be written loses one entry.
  }
}

const explain = async ($: Engine, review: Review) => {
  let found: {
    notes: Note[]
    natural: Natural | null
    another: Another | null
  } | null = null

  try {
    const reply = await $.model.complete({
      model: settings.explainModel,
      system: explainRules(settings.alsoIn),
      prompt: explainPrompt(review),
      schema: EXPLAIN_SCHEMA,
      maxTokens: 2500,
      timeoutMs: EXPLAIN_TIMEOUT_MS,
    })

    found = reply.isAnswered
      ? parseNotes(reply.text, review.items.length, settings.alsoIn)
      : null
  } catch {
    found = null
  }

  // A newer prompt may have taken the pane meanwhile: its review stays.
  await update($, last, (now: Review | null) =>
    now === null || now.id !== review.id
      ? now
      : found === null
        ? { ...now, status: 'failed' as const }
        : {
            ...now,
            notes: found.notes,
            natural: found.natural,
            another: found.another,
            status: 'done' as const,
          },
  )
}

const show = async ($: Engine, review: Review) => {
  await update($, last, () => review)
  await update($, chat, () => [])
  void record($, review)

  const notice = () =>
    $.ui.toast(
      `${TITLE}: ${review.items.length} correction(s). /${COMMAND} shows them.`,
    )
  const worth = isWorthShowing(review, settings.openOn)

  if (worth === true) {
    void $.ui
      .open({ id: PANE, title: TITLE })
      .then(opened => (opened.isPlaced ? undefined : notice()))
      .catch(() => undefined)
  } else if (worth === 'notice') {
    notice()
  }

  $.clock.after(0, () => void explain($, review))
}

// Shows a check the prompt did not wait for, once it ends.
const showLater = (
  $: Engine,
  text: string,
  source: Review['source'],
  result: Promise<Checked | null>,
  isLate: boolean,
) => {
  void result
    .then(async checked =>
      reviewOf({ id: await $.clock.now(), text, source, checked, isLate }),
    )
    .then(found => (found === null ? undefined : show($, found)))
    .catch(() => undefined)
}

const answer = async ($: Engine, question: string) => {
  const asked = question.trim()
  const about = await read($, last)

  if (asked === '' || about === null) {
    return
  }

  const before = await read($, chat)
  await update($, chat, (turns: ChatTurn[]) => [
    ...turns,
    { q: asked, a: null },
  ])
  let text = 'No answer came back. Please ask again.'

  try {
    const reply = await $.model.complete({
      model: settings.explainModel,
      system: FOLLOW_UP_RULES,
      prompt: followUpPrompt(about, before, asked),
      maxTokens: 1500,
      timeoutMs: EXPLAIN_TIMEOUT_MS,
    })

    if (reply.isAnswered && reply.text.trim() !== '') {
      text = reply.text.trim()
    }
  } catch {
    // The fallback text above is shown.
  }

  await update($, chat, (turns: ChatTurn[]) =>
    turns.map(turn =>
      turn.q === asked && turn.a === null ? { ...turn, a: text } : turn,
    ),
  )
}

const LABEL = { error: 'error', slip: 'slip', phrase: 'expression' } as const

export const register: Register = (on, options) => {
  settings = readSettings(options)

  on('session.start', async ($, e, next) => {
    // Without consent the coach adds nothing but one notice, said once.
    if (!settings.isAccepted) {
      try {
        if ((await $.store.get(NOTICED_KEY)) !== true) {
          await $.store.set(NOTICED_KEY, true)
          $.ui.toast(
            `${TITLE} is inactive: turn on "Accept the usage cost" in its settings to use it.`,
            { timeoutMs: 15000 },
          )
        }
      } catch {
        // The notice is a courtesy.
      }

      return next(e)
    }

    await $.store.set(NOTICED_KEY, false).catch(() => undefined)
    await $.command.register({
      name: COMMAND,
      description:
        'Show the last English correction in a pane, or ask the coach a question about it; "on" / "off" switches the coach for this session, "stats" shows how long the checks took',
      argumentHint: '[on|off|stats|<question>]',
    })

    if (await isOn($)) {
      $.ui.status('on')
    }

    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const word = e.args.trim().toLowerCase()

    if (word === 'off') {
      await update($, enabled, () => false)
      $.ui.status(undefined)

      return {
        text: `${TITLE} is off for this session.`,
        isTextDisplayOnly: true as const,
      }
    }

    if (word === 'on') {
      await update($, enabled, () => true)
      $.ui.status('on')

      return { text: `${TITLE} is on.`, isTextDisplayOnly: true as const }
    }

    if (word === 'stats') {
      const now = await read($, stats)
      const mean = now.checks === 0 ? 0 : Math.round(now.totalMs / now.checks)
      const held = (await $.store
        .get(LOG_KEY)
        .catch(() => undefined)) as unknown
      const recorded = Array.isArray(held) ? held.length : 0
      return {
        text: `${TITLE}: this session ${now.checks} check(s), ${now.failures} failed, ${now.late} past the ${settings.waitLimitMs / 1000} s limit, mean ${mean} ms, longest ${now.maxMs} ms. Corrections recorded so far: ${recorded}.`,
        isTextDisplayOnly: true as const,
      }
    }

    // Anything else after the name is a question about the last correction.
    if (word !== '') {
      const question = e.args.trim()

      if ((await read($, last)) === null) {
        return {
          text: `${TITLE}: there is no correction to ask about yet.`,
          isTextDisplayOnly: true as const,
        }
      }

      $.clock.after(0, () => void answer($, question))
      void $.ui.open({ id: PANE, title: TITLE }).catch(() => undefined)

      return {
        text: `${TITLE}: the answer is on its way to the pane.`,
        isTextDisplayOnly: true as const,
      }
    }

    const opened = await $.ui.open({ id: PANE, title: TITLE, focus: true })

    return {
      text: opened.isPlaced
        ? `${TITLE} pane opened.`
        : `${TITLE} pane could not be shown here.`,
      isTextDisplayOnly: true as const,
    }
  })

  on('prompt.submit', async ($, e, next) => {
    const isTyped = e.origin.kind === 'composer' || e.origin.kind === 'bridge'

    if (!isTyped || e.isMeta === true || !(await isOn($))) {
      return next(e)
    }

    // A slash command's line is not rewritten: its arguments are only read,
    // after the command went on, so a skill gets them as typed.
    if (e.command !== undefined) {
      const args = e.command.args

      if (e.command.name !== COMMAND && kindOf(args) !== 'skip') {
        $.clock.after(0, () => {
          void check($, args)
            .then(({ checked, late }) =>
              showLater(
                $,
                args,
                'command',
                late ?? Promise.resolve(checked),
                false,
              ),
            )
            .catch(() => undefined)
        })
      }

      return next(e)
    }

    // A prompt with a code block goes as typed, for what is quoted from it
    // to stay the person's own: the prose around the code is only read.
    if (hasCode(e.text)) {
      const prose = proseOf(e.text)

      if (kindOf(prose) !== 'skip') {
        $.clock.after(0, () => {
          void check($, prose)
            .then(({ checked, late }) =>
              showLater(
                $,
                prose,
                'code',
                late ?? Promise.resolve(checked),
                false,
              ),
            )
            .catch(() => undefined)
        })
      }

      return next(e)
    }

    if (kindOf(e.text) === 'skip') {
      return next(e)
    }

    const text = e.text
    const { checked, late } = await check($, text).catch(() => ({
      checked: null,
      late: undefined,
    }))

    // Past the wait limit the prompt goes as typed; the check ends by
    // itself and its corrections reach the pane.
    if (late !== undefined) {
      showLater($, text, 'prompt', late, true)

      return next(e)
    }

    const found = reviewOf({
      id: await $.clock.now(),
      text,
      source: 'prompt',
      checked,
      isLate: false,
    })

    if (found === null) {
      return next(e)
    }

    await show($, found)

    if (!found.isRewritten) {
      return next(e)
    }

    return next({
      ...e,
      text: found.corrected,
      context: [...(e.context ?? []), noteFor(found.original)],
    })
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Markdown, Input } = $.ui.resolve(e)
    const shown = await read($, last)
    const turns = await read($, chat)
    const isCoachOn = await isOn($)

    // One line of a fixed label column and the text beside it, so the
    // before and after phrases and both explanations start at one edge.
    const row = (
      label: string,
      labelColor: string,
      body: string,
      style: { color?: string; bold?: boolean; dimColor?: boolean } = {},
    ) => (
      <Box flexDirection="row">
        <Box width={5} flexShrink={0}>
          <Text color={labelColor} bold>
            {label}
          </Text>
        </Box>
        <Box flexShrink={1} flexGrow={1}>
          <Text {...style}>{body}</Text>
        </Box>
      </Box>
    )

    const heading = (words: string) => (
      <Text color="claude" bold>
        {words}
      </Text>
    )

    if (shown === null) {
      return (
        <Box flexDirection="column" gap={1}>
          {heading('ENGLISH COACH')}
          <Text dimColor>
            {!settings.isAccepted
              ? 'The coach is inactive: turn on "Accept the usage cost" in its settings.'
              : isCoachOn
                ? 'No corrections yet. Send a prompt in English.'
                : `The coach is off. /${COMMAND} on turns it on.`}
          </Text>
        </Box>
      )
    }

    const seconds = (shown.waitMs / 1000).toFixed(1)
    const state =
      shown.source === 'command'
        ? 'Slash command: sent as typed'
        : shown.source === 'code'
          ? 'Prompt with code: sent as typed'
          : shown.isLate
          ? `Sent as typed: the check took ${seconds} s`
          : shown.isRewritten
            ? `Sent corrected (checked in ${seconds} s)`
            : 'Sent as typed'

    // The Box that scrolls takes the rows the reply field leaves, so the
    // field stays at the foot of the pane however long the corrections are.
    return (
      <Box flexDirection="column">
        <Box flexDirection="column" gap={1} overflowY="scroll" paddingRight={3}>
          <Box flexDirection="column">
            {heading(`CORRECTIONS (${shown.items.length})`)}
            <Text dimColor>{state}</Text>
          </Box>
          {shown.items.map((item, at) => {
            const note = shown.notes?.[at]
            const isPhrase = item.kind === 'phrase'

            return (
              <Box flexDirection="column">
                <Box flexDirection="row" gap={1}>
                  <Text bold>{at + 1}.</Text>
                  <Text
                    color={item.kind === 'error' ? 'warning' : 'suggestion'}
                    bold
                  >
                    {LABEL[item.kind]}
                  </Text>
                  <Text dimColor>{item.category}</Text>
                </Box>
                {row(isPhrase ? ' ·' : ' ✗', 'error', item.before, {
                  color: 'error',
                })}
                {row(isPhrase ? ' EN' : ' ✓', 'success', item.after, {
                  color: 'success',
                  bold: true,
                })}
                {note !== undefined &&
                  note.en !== '' &&
                  row('', 'text', note.en)}
                {note !== undefined &&
                  note.also !== '' &&
                  row('', 'text', note.also, { dimColor: true })}
              </Box>
            )
          })}
          {shown.status === 'explaining' && (
            <Text dimColor>Writing the explanation...</Text>
          )}
          {shown.status === 'failed' && (
            <Text color="warning">The explanation could not be written.</Text>
          )}
          {shown.natural !== null && (
            <Box flexDirection="column">
              {heading('MORE NATURAL')}
              {row(' ★', 'suggestion', shown.natural.text, {
                color: 'suggestion',
                bold: true,
              })}
              {shown.natural.en !== '' && row('', 'text', shown.natural.en)}
              {shown.natural.also !== '' &&
                row('', 'text', shown.natural.also, { dimColor: true })}
            </Box>
          )}
          {shown.another !== null && (
            <Box flexDirection="column">
              {heading('ANOTHER WAY')}
              {row(' ·', 'text', shown.another.before, { dimColor: true })}
              {row(' ↔', 'suggestion', shown.another.after, {
                color: 'suggestion',
                bold: true,
              })}
              {shown.another.en !== '' && row('', 'text', shown.another.en)}
              {shown.another.also !== '' &&
                row('', 'text', shown.another.also, { dimColor: true })}
            </Box>
          )}
          {turns.length > 0 && (
            <Box flexDirection="column">
              {heading('QUESTIONS')}
              {turns.map(turn => (
                <Box flexDirection="column">
                  {row(' Q', 'suggestion', turn.q, { bold: true })}
                  {turn.a === null ? (
                    row(' A', 'success', 'Thinking...', { dimColor: true })
                  ) : (
                    <Box flexDirection="row">
                      <Box width={5} flexShrink={0}>
                        <Text color="success" bold>
                          {' A'}
                        </Text>
                      </Box>
                      <Box flexShrink={1} flexGrow={1}>
                        <Markdown text={turn.a} />
                      </Box>
                    </Box>
                  )}
                </Box>
              ))}
            </Box>
          )}
        </Box>
        <Box flexDirection="column" marginTop={1}>
          {heading('ASK THE COACH')}
          <Input
            key="ask"
            label=">"
            placeholder="Why is that wrong?"
            submitLabel="ask"
            autoFocus
            onSubmit={value => answer($, value)}
          />
          <Text dimColor>
            {e.props.isFocused
              ? 'Enter asks. Esc goes back to the prompt.'
              : `Click here or press ctrl+x tab to type, or send /${COMMAND} <question>.`}
          </Text>
        </Box>
      </Box>
    )
  })
}
