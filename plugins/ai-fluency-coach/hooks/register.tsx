import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import {
  ASSESS_SCHEMA,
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
} from '../core/coach.mjs'
import type { Advice, ChatTurn, Stats } from '../types'

const PANE = 'ai-fluency-coach'

// What the person can change in the settings menu (plugin.json `userConfig`).
type Settings = {
  // Their consent to the cost: nothing runs until it is given.
  isAccepted: boolean
  // A second language the suggestions are also given in; '' for English only.
  alsoIn: string
  model: string
}

let settings: Settings = { isAccepted: false, alsoIn: '', model: 'sonnet' }

const readSettings = (options: PluginOptions): Settings => {
  const model = options.assess_model
  const also = options.suggest_also_in

  return {
    isAccepted: options.accept_cost === true,
    alsoIn: typeof also === 'string' ? also.trim().slice(0, 40) : '',
    model:
      typeof model === 'string' && model.trim() !== '' ? model.trim() : 'sonnet',
  }
}

const SHOWN_EARLIER = 4
const LOG_KEY = 'log'
const LOG_MAX = 1000
const NOTICED_KEY = 'inactiveNoticed'

// null until the person switches it in this session.
const enabled = atom({ plugin: 'ai-fluency-coach', key: 'enabled' } as const, null)
const given = atom({ plugin: 'ai-fluency-coach', key: 'given' } as const, [], {
  shape: 'given-1',
})
const chat = atom({ plugin: 'ai-fluency-coach', key: 'chat' } as const, [], {
  shape: 'chat-1',
})
const stats = atom(
  { plugin: 'ai-fluency-coach', key: 'stats' } as const,
  { assessed: 0, advised: 0, failed: 0 },
  { shape: 'stats-1' },
)

type Engine = EngineInterface

const isOn = async ($: Engine): Promise<boolean> =>
  settings.isAccepted && ((await read($, enabled)) ?? true)

const talkOf = async ($: Engine): Promise<string> => {
  const rows = await $.session.messages({ last: ROWS })

  return Array.isArray(rows)
    ? conversationOf(
        rows.map(row => ({
          role: row.role,
          text: row.text,
          tools: row.role === 'user' ? 0 : row.toolUses.length,
        })),
      )
    : ''
}

const record = async ($: Engine, advice: Advice) => {
  try {
    const held = (await $.store.get(LOG_KEY)) as unknown
    const log = Array.isArray(held) ? held : []
    log.push(recordOf(advice))
    await $.store.set(LOG_KEY, log.slice(-LOG_MAX))
  } catch {
    // The record is a convenience: a store that cannot be written loses one entry.
  }
}

const tally = ($: Engine, outcome: 'none' | 'advised' | 'failed') =>
  update($, stats, (now: Stats) => ({
    assessed: now.assessed + 1,
    advised: now.advised + (outcome === 'advised' ? 1 : 0),
    failed: now.failed + (outcome === 'failed' ? 1 : 0),
  }))

// One assessment at a time: a turn that ends while the last one is still
// being read is covered by the next.
let isAssessing = false

const assess = async ($: Engine) => {
  if (isAssessing) {
    return
  }

  isAssessing = true

  try {
    const conversation = await talkOf($)

    if (conversation === '') {
      return
    }

    const before = await read($, given)
    const reply = await $.model.complete({
      model: settings.model,
      system: assessRules(settings.alsoIn),
      prompt: assessPrompt(conversation, before),
      schema: ASSESS_SCHEMA,
      maxTokens: 1500,
      timeoutMs: ASSESS_TIMEOUT_MS,
    })
    const found = reply.isAnswered
      ? parse(reply.text, settings.alsoIn)
      : null

    if (found === null || found === 'none') {
      await tally($, found === null ? 'failed' : 'none')

      return
    }

    const advice: Advice = { id: await $.clock.now(), ...found }
    await update($, given, (list: Advice[]) => [...list, advice].slice(-20))
    await update($, chat, () => [])
    await tally($, 'advised')
    void record($, advice)

    const opened = await $.ui.open({ id: PANE, title: TITLE })

    if (!opened.isPlaced) {
      $.ui.toast(
        `${TITLE}: a suggestion on ${advice.dimension}. /${COMMAND} shows it.`,
      )
    }
  } catch {
    await tally($, 'failed').catch(() => undefined)
  } finally {
    isAssessing = false
  }
}

const answer = async ($: Engine, question: string) => {
  const asked = question.trim()
  const about = (await read($, given)).at(-1)

  if (asked === '' || about === undefined) {
    return
  }

  const before = await read($, chat)
  await update($, chat, (turns: ChatTurn[]) => [
    ...turns,
    { q: asked, a: null },
  ])
  let text = 'No answer came back. Please ask again.'

  try {
    const conversation = await talkOf($).catch(() => '')
    const reply = await $.model.complete({
      model: settings.model,
      system: FOLLOW_UP_RULES,
      prompt: followUpPrompt(conversation, about, before, asked),
      maxTokens: 1500,
      timeoutMs: ASSESS_TIMEOUT_MS,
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
        'Show the coach\'s last suggestion on how you work with the assistant, or ask about it; "on" / "off" switches the coach for this session, "stats" counts what it did',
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
      const held = (await $.store
        .get(LOG_KEY)
        .catch(() => undefined)) as unknown
      const recorded = Array.isArray(held) ? held.length : 0

      return {
        text: `${TITLE}: this session ${now.assessed} response(s) read, ${now.advised} suggestion(s), ${now.failed} failed. Suggestions recorded so far: ${recorded}.`,
        isTextDisplayOnly: true as const,
      }
    }

    // Anything else after the name is a question about the last suggestion.
    if (word !== '') {
      const question = e.args.trim()

      if ((await read($, given)).length === 0) {
        return {
          text: `${TITLE}: there is no suggestion to ask about yet.`,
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

  // The end of the person's own turn is when the exchange can be read: a
  // subagent's turn, an interrupted one and a failed one are not.
  on('turn.complete', async ($, e, next) => {
    const isWhole =
      e.agentId === undefined && e.reason === 'answer' && e.answer.trim() !== ''

    if (isWhole && (await isOn($).catch(() => false))) {
      $.clock.after(0, () => void assess($))
    }

    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Markdown, Input } = $.ui.resolve(e)
    const list = await read($, given)
    const turns = await read($, chat)
    const isCoachOn = await isOn($)
    const shown = list.at(-1)

    // One line of a fixed label column and the text beside it.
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

    const heading = (text: string) => (
      <Text color="claude" bold>
        {text}
      </Text>
    )

    if (shown === undefined) {
      return (
        <Box flexDirection="column" gap={1}>
          {heading('AI FLUENCY COACH')}
          <Text dimColor>
            {!settings.isAccepted
              ? 'The coach is inactive: turn on "Accept the usage cost" in its settings.'
              : isCoachOn
                ? 'No suggestions yet. The coach speaks up only when it sees something worth changing.'
                : `The coach is off. /${COMMAND} on turns it on.`}
          </Text>
        </Box>
      )
    }

    const earlier = list.slice(0, -1).slice(-SHOWN_EARLIER).reverse()

    // The Box that scrolls takes the rows the reply field leaves, so the
    // field stays at the foot of the pane however long the suggestion is.
    return (
      <Box flexDirection="column">
        <Box flexDirection="column" gap={1} overflowY="scroll" paddingRight={3}>
          <Box flexDirection="column">
            <Box flexDirection="row" gap={1}>
              {heading(shown.dimension.toUpperCase())}
              {shown.aspect !== '' && <Text dimColor>{shown.aspect}</Text>}
            </Box>
            {shown.quote !== '' &&
              row(' "', 'warning', shown.quote, { color: 'warning' })}
            {row(' ✎', 'success', shown.suggestion, { bold: true })}
            {shown.translation !== '' &&
              row('', 'text', shown.translation, { dimColor: true })}
          </Box>
          {shown.example !== '' && (
            <Box flexDirection="column">
              {heading('FOR EXAMPLE')}
              {row(' ★', 'suggestion', shown.example, { color: 'suggestion' })}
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
          {earlier.length > 0 && (
            <Box flexDirection="column">
              {heading('EARLIER IN THIS SESSION')}
              {earlier.map(one =>
                row(` ${one.dimension.slice(0, 3)}`, 'text', one.suggestion, {
                  dimColor: true,
                }),
              )}
            </Box>
          )}
        </Box>
        <Box flexDirection="column" marginTop={1}>
          {heading('ASK THE COACH')}
          <Input
            key="ask"
            label=">"
            placeholder="How would I do that here?"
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
