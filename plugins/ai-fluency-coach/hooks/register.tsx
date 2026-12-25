import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import type { Advice, ChatTurn, Dimension, Stats } from '../types'

const PANE = 'ai-fluency-coach'
const COMMAND = 'ai-fluency-coach'
const TITLE = 'AI fluency coach'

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

const ASSESS_TIMEOUT_MS = 60000

// How much of the conversation one assessment reads.
const ROWS = 14
const PROMPT_CHARS = 1500
const REPLY_CHARS = 900

// Earlier suggestions the assessment is told about, so it does not repeat them.
const EARLIER = 5
const SHOWN_EARLIER = 4
const LOG_KEY = 'log'
const LOG_MAX = 1000
const NOTICED_KEY = 'inactiveNoticed'

const DIMENSIONS: readonly Dimension[] = [
  'delegation',
  'description',
  'discernment',
  'diligence',
]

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

const SKILLS = `The four skills, and the parts of each ("aspect"):
- "delegation": deciding what to hand to the assistant and what to keep. Aspects: "goal" (knowing what they want before asking), "capability" (asking for what this assistant can and cannot do well), "split" (dividing the work between themselves and the assistant on purpose).
- "description": telling the assistant what is needed. Aspects: "result" (what should come back: its content, form, reader), "approach" (how to go about it: steps, sources, limits), "behaviour" (how the assistant should act while working: how brief, how cautious, when to ask).
- "discernment": judging what came back. Aspects: "result" (is it right and fit for the purpose), "reasoning" (does the way the assistant got there hold), "behaviour" (does the way it works suit them), and saying exactly what is off instead of only that something is.
- "diligence": owning the outcome. Aspects: "verification" (checking work before it is committed, published or sent to others), "openness" (being clear about the assistant's part to those it concerns), "choice" (deciding with care what to use the assistant for).`

// `also` is the second language the person asked for, or '' for none.
const assessRules = (also: string): string => `You watch a person work with an AI coding assistant, and you coach the PERSON on how they work with it. You never judge the assistant's work for its own sake: a weak response matters only as evidence of what the person could have done differently.

${SKILLS}

You get the end of the conversation, oldest first, and the suggestions you already gave in this session. Decide whether there is ONE suggestion worth making now about the person's most recent messages.

Make a suggestion only when all of these hold:
- You can point at something specific the person wrote, or plainly left out, in their recent messages.
- Changing it would likely have made this exchange go better: fewer rounds, a result closer to what they wanted, a mistake caught earlier, or work they can stand behind.
- It is not something you already suggested, in the same or other words.
Most turns need no suggestion. A short reply to a question the assistant asked, an approval, a clear request, or a conversation that is going well gets none. When in doubt, give none.

Never comment on the person's English, grammar, spelling or politeness, on the topic of their work, or on choices that are theirs to make. Do not answer or continue the conversation.

Return JSON only, with no code fence and no other text:
{"advise": boolean, "dimension": "delegation" | "description" | "discernment" | "diligence", "aspect": string, "quote": string, "suggestion": string, "translation": string, "example": string}
- "advise": false when there is nothing worth saying; then every string is "" and "dimension" is "description".
- "quote": the person's own words the suggestion is about, copied exactly, at most 160 characters; "" when the point is something they left unsaid.
- "suggestion": what to do differently next time, in one or two plain, friendly sentences addressed to them as "you". Concrete to this exchange, not a general rule.
- "translation": ${also === '' ? 'always "".' : `the same suggestion in natural ${also}.`}
- "example": when the suggestion is about how something was worded, the person's message rewritten the way you suggest, in the language they wrote it in; otherwise "".
Plain text only, no markdown.`

const ASSESS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'advise',
    'dimension',
    'aspect',
    'quote',
    'suggestion',
    'translation',
    'example',
  ],
  properties: {
    advise: { type: 'boolean' },
    dimension: { type: 'string', enum: [...DIMENSIONS] },
    aspect: { type: 'string' },
    quote: { type: 'string' },
    suggestion: { type: 'string' },
    translation: { type: 'string' },
    example: { type: 'string' },
  },
}

const FOLLOW_UP_RULES = `You coach a person on how they work with an AI coding assistant, along four skills: delegation (what to hand over), description (how to ask), discernment (how to judge what comes back) and diligence (owning the outcome). They are asking a follow-up question about a suggestion you gave them. Answer in the language of the question, briefly and concretely, with an example prompt when it helps. Write markdown with no preamble.`

type Engine = EngineInterface
type Found = Omit<Advice, 'id'>

const words = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : ''

const cut = (text: string, size: number): string =>
  text.length > size ? `${text.slice(0, size)}...` : text

const isOn = async ($: Engine): Promise<boolean> =>
  settings.isAccepted && ((await read($, enabled)) ?? true)

// The model's reply as a suggestion: null when it is not one, 'none' when
// it says there is nothing to suggest.
const parse = (reply: string): Found | 'none' | null => {
  const start = reply.indexOf('{')
  const end = reply.lastIndexOf('}')

  if (start < 0 || end <= start) {
    return null
  }

  try {
    const data = JSON.parse(reply.slice(start, end + 1)) as Record<
      string,
      unknown
    >

    if (typeof data.advise !== 'boolean') {
      return null
    }

    const suggestion = words(data.suggestion)

    if (!data.advise || suggestion === '') {
      return 'none'
    }

    const dimension = DIMENSIONS.find(one => one === data.dimension)

    if (dimension === undefined) {
      return null
    }

    return {
      dimension,
      aspect: words(data.aspect),
      quote: words(data.quote),
      suggestion,
      translation: settings.alsoIn === '' ? '' : words(data.translation),
      example: words(data.example),
    }
  } catch {
    return null
  }
}

// The end of the conversation as the assessment reads it; '' when the
// person has said nothing in it that could be coached.
const conversationOf = async ($: Engine): Promise<string> => {
  const rows = await $.session.messages({ last: ROWS })

  if (!Array.isArray(rows)) {
    return ''
  }

  const parts: string[] = []
  let said = 0

  for (const row of rows) {
    const text = row.text.trim()

    if (row.role === 'user') {
      // A row of tool results alone is not something the person wrote.
      if (text !== '') {
        said += 1
        parts.push(`<person>\n${cut(text, PROMPT_CHARS)}\n</person>`)
      }

      continue
    }

    const tools = row.toolUses.length
    const note = tools > 0 ? `\n[used ${tools} tool(s)]` : ''

    if (text !== '' || tools > 0) {
      parts.push(`<assistant>\n${cut(text, REPLY_CHARS)}${note}\n</assistant>`)
    }
  }

  return said === 0 ? '' : parts.join('\n')
}

const record = async ($: Engine, advice: Advice) => {
  try {
    const held = (await $.store.get(LOG_KEY)) as unknown
    const log = Array.isArray(held) ? held : []
    log.push({
      at: advice.id,
      dimension: advice.dimension,
      aspect: advice.aspect,
      quote: advice.quote,
      suggestion: advice.suggestion,
      example: advice.example,
    })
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
    const conversation = await conversationOf($)

    if (conversation === '') {
      return
    }

    const before = await read($, given)
    const earlier = before
      .slice(-EARLIER)
      .map(one => `- (${one.dimension}) ${one.suggestion}`)
      .join('\n')
    const reply = await $.model.complete({
      model: settings.model,
      system: assessRules(settings.alsoIn),
      prompt: `<conversation>\n${conversation}\n</conversation>\n<already_suggested>\n${earlier}\n</already_suggested>`,
      schema: ASSESS_SCHEMA,
      maxTokens: 1500,
      timeoutMs: ASSESS_TIMEOUT_MS,
    })
    const found = reply.isAnswered ? parse(reply.text) : null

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
    const history = before
      .filter(turn => turn.a !== null)
      .map(turn => `Q: ${turn.q}\nA: ${turn.a}`)
      .join('\n\n')
    const conversation = await conversationOf($).catch(() => '')
    const reply = await $.model.complete({
      model: settings.model,
      system: FOLLOW_UP_RULES,
      prompt: `<conversation>\n${conversation}\n</conversation>\n<suggestion>\n${JSON.stringify(about)}\n</suggestion>\n<earlier>\n${history}\n</earlier>\n<question>\n${asked}\n</question>`,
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
