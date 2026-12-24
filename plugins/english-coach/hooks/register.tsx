import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ChatTurn, Item, Natural, Note, Review, Stats } from '../types'

const PANE = 'english-coach'
const COMMAND = 'english-coach'
const TITLE = 'English coach'

// The check that holds the prompt back, and the explanation that does not.
const CHECK_MODEL = 'haiku'
const EXPLAIN_MODEL = 'sonnet'
const CHECK_TIMEOUT_MS = 8000
const EXPLAIN_TIMEOUT_MS = 60000

// A longer prompt is most likely pasted material, not spoken English.
const MAX_CHARS = 4000
const MIN_WORDS = 4
const LOG_KEY = 'log'
const LOG_MAX = 1000

const enabled = atom({ plugin: 'english-coach', key: 'enabled' } as const, true)
const last = atom({ plugin: 'english-coach', key: 'last' } as const, null, {
  shape: 'review-2',
})
const chat = atom({ plugin: 'english-coach', key: 'chat' } as const, [], {
  shape: 'chat-1',
})
const stats = atom(
  { plugin: 'english-coach', key: 'stats' } as const,
  { checks: 0, failures: 0, totalMs: 0, maxMs: 0 },
  { shape: 'stats-1' },
)

const CHECK_RULES = `You check one message that a Japanese learner of English wrote or dictated to a coding assistant. Return JSON only, with no code fence and no other text:
{"corrected": string, "items": [{"before": string, "after": string, "kind": "error" | "slip" | "japanese", "category": string}]}

What to change in "corrected":
- "error": a real grammar or usage mistake (articles, tense, agreement, word form, prepositions, word order, wrong word). Fix it.
- "slip": a typo, or a word that speech recognition clearly misheard (a homophone that makes no sense here). Fix it.

What to leave exactly as written:
- Anything that is correct but merely stiff, plain or wordy. Do not improve style.
- Informal English, contractions, slang, "gonna", "wanna", sentence fragments, and American or British spelling.
- Code, commands, file paths, URLs, identifiers, quoted text, numbers and names.
- Japanese text. Never translate it inside "corrected".
- Line breaks, punctuation style and formatting.

Keep the meaning and the request exactly the same. Never add, remove or answer anything.

"items" lists every change, each as the shortest phrase that shows it ("before" as written, "after" as fixed). "category" is a short English label such as "article", "tense", "agreement", "preposition", "word choice", "word form", "word order", "spelling", "misheard word".
If the message mixes Japanese phrases into English sentences, add one item of kind "japanese" for each such phrase: "before" is the Japanese phrase, "after" is the natural English for it in this sentence, "category" is "expression". These items do not change "corrected".
If there is nothing to change, "corrected" is the message exactly as written and "items" is [].`

const CHECK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['corrected', 'items'],
  properties: {
    corrected: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['before', 'after', 'kind', 'category'],
        properties: {
          before: { type: 'string' },
          after: { type: 'string' },
          kind: { type: 'string', enum: ['error', 'slip', 'japanese'] },
          category: { type: 'string' },
        },
      },
    },
  },
}

const EXPLAIN_RULES = `You are a friendly English coach for a Japanese speaker who is practising English while working with a coding assistant. You get their original message, the corrected message, and the list of changes already made.

Return JSON only, with no code fence and no other text:
{"notes": [{"en": string, "ja": string}], "natural_text": string, "natural_en": string, "natural_ja": string}

- "notes" has exactly one entry per change, in the order given. "en" says why in one or two sentences of simple English; "ja" says the same in Japanese. Do not repeat the before and after phrases as a heading: they are shown beside your note.
- For a change of kind "japanese", "en" explains the English expression and gives one or two other ways to say it; "ja" says the same in Japanese.
- If the corrected message is correct but a native speaker would phrase it more naturally, "natural_text" is one rewritten version of the whole message, "natural_en" one sentence on what makes it more natural, and "natural_ja" the same in Japanese. If it already reads naturally, all three are "".

Be encouraging and brief. Plain text only, no markdown.`

const EXPLAIN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['notes', 'natural_text', 'natural_en', 'natural_ja'],
  properties: {
    notes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['en', 'ja'],
        properties: { en: { type: 'string' }, ja: { type: 'string' } },
      },
    },
    natural_text: { type: 'string' },
    natural_en: { type: 'string' },
    natural_ja: { type: 'string' },
  },
}

const FOLLOW_UP_RULES = `You are a friendly English coach for a Japanese speaker. They are asking a follow-up question about a correction of their English. Answer in the language of the question, briefly, with an example sentence when it helps. Write markdown with no preamble.`

type Kind = 'skip' | 'english' | 'mixed'
type Checked = { corrected: string; items: Item[]; waitMs: number }
type Engine = EngineInterface

const count = (text: string, pattern: RegExp): number =>
  text.match(pattern)?.length ?? 0

// What is worth a model call: enough English words, no pasted block, and
// Japanese only as phrases inside English.
const kindOf = (text: string): Kind => {
  if (text.length > MAX_CHARS || text.includes('```')) {
    return 'skip'
  }

  if (count(text, /[A-Za-z][A-Za-z']+/g) < MIN_WORDS) {
    return 'skip'
  }

  const japanese = count(text, /[\u3040-\u30ff\u3400-\u9fff]/g)

  if (japanese === 0) {
    return 'english'
  }

  return count(text, /[A-Za-z]/g) >= japanese * 2 ? 'mixed' : 'skip'
}

const isItem = (value: unknown): value is Item => {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const item = value as Record<string, unknown>

  return (
    typeof item.before === 'string' &&
    typeof item.after === 'string' &&
    typeof item.category === 'string' &&
    (item.kind === 'error' || item.kind === 'slip' || item.kind === 'japanese')
  )
}

const parse = (text: string): { corrected: string; items: Item[] } | null => {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')

  if (start < 0 || end <= start) {
    return null
  }

  try {
    const data = JSON.parse(text.slice(start, end + 1)) as Record<
      string,
      unknown
    >

    if (typeof data.corrected !== 'string' || !Array.isArray(data.items)) {
      return null
    }

    return {
      corrected: data.corrected,
      items: data.items
        .filter(isItem)
        .filter(item => item.before !== item.after),
    }
  } catch {
    return null
  }
}

const text = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : ''

const parseNotes = (
  reply: string,
  size: number,
): { notes: Note[]; natural: Natural | null } | null => {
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
    const given: unknown[] = Array.isArray(data.notes) ? data.notes : []
    const notes: Note[] = []

    for (let at = 0; at < size; at += 1) {
      const one = (given[at] ?? {}) as Record<string, unknown>
      notes.push({ en: text(one.en), ja: text(one.ja) })
    }

    const natural = text(data.natural_text)

    return {
      notes,
      natural:
        natural === ''
          ? null
          : {
              text: natural,
              en: text(data.natural_en),
              ja: text(data.natural_ja),
            },
    }
  } catch {
    return null
  }
}

// A correction that changes the length a lot has rewritten, not corrected.
const isCloseTo = (original: string, corrected: string): boolean => {
  const ratio = corrected.length / Math.max(1, original.length)

  return ratio > 0.7 && ratio < 1.4
}

const count1 = async ($: Engine, waitMs: number, isFailure: boolean) => {
  await update($, stats, (now: Stats) => ({
    checks: now.checks + 1,
    failures: now.failures + (isFailure ? 1 : 0),
    totalMs: now.totalMs + waitMs,
    maxMs: Math.max(now.maxMs, waitMs),
  }))
}

const check = async ($: Engine, text: string): Promise<Checked | null> => {
  const startedAt = await $.clock.now()
  let parsed: { corrected: string; items: Item[] } | null = null

  try {
    const reply = await $.model.complete({
      model: CHECK_MODEL,
      system: CHECK_RULES,
      prompt: `<message>\n${text}\n</message>`,
      schema: CHECK_SCHEMA,
      effort: 'low',
      maxTokens: Math.min(4000, 600 + Math.ceil(text.length / 2)),
      timeoutMs: CHECK_TIMEOUT_MS,
    })

    parsed = reply.isAnswered ? parse(reply.text) : null
  } catch {
    parsed = null
  }

  const waitMs = (await $.clock.now()) - startedAt
  await count1($, waitMs, parsed === null)

  return parsed === null ? null : { ...parsed, waitMs }
}

const record = async ($: Engine, review: Review) => {
  try {
    const held = (await $.store.get(LOG_KEY)) as unknown
    const log = Array.isArray(held) ? held : []
    log.push({ at: review.id, source: review.source, items: review.items })
    await $.store.set(LOG_KEY, log.slice(-LOG_MAX))
  } catch {
    // The record is a convenience: a store that cannot be written loses one entry.
  }
}

const explain = async ($: Engine, review: Review) => {
  let found: { notes: Note[]; natural: Natural | null } | null = null

  try {
    const reply = await $.model.complete({
      model: EXPLAIN_MODEL,
      system: EXPLAIN_RULES,
      prompt: `<original>\n${review.original}\n</original>\n<corrected>\n${review.corrected}\n</corrected>\n<changes>\n${JSON.stringify(review.items)}\n</changes>`,
      schema: EXPLAIN_SCHEMA,
      maxTokens: 2500,
      timeoutMs: EXPLAIN_TIMEOUT_MS,
    })

    found = reply.isAnswered
      ? parseNotes(reply.text, review.items.length)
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
            status: 'done' as const,
          },
  )
}

const show = async ($: Engine, review: Review) => {
  await update($, last, () => review)
  await update($, chat, () => [])
  void record($, review)

  const isWorthOpening = review.items.some(item => item.kind !== 'slip')

  if (isWorthOpening) {
    void $.ui
      .open({ id: PANE, title: TITLE })
      .then(opened => {
        if (!opened.isPlaced) {
          $.ui.toast(
            `${TITLE}: ${review.items.length} correction(s). /${COMMAND} shows them.`,
          )
        }
      })
      .catch(() => undefined)
  }

  $.clock.after(0, () => void explain($, review))
}

const review = async (
  $: Engine,
  text: string,
  source: Review['source'],
): Promise<Review | null> => {
  const checked = await check($, text)

  if (checked === null || checked.items.length === 0) {
    return null
  }

  const hasFix = checked.items.some(item => item.kind !== 'japanese')
  const isRewritten =
    source === 'prompt' &&
    hasFix &&
    checked.corrected !== text &&
    isCloseTo(text, checked.corrected)

  return {
    id: await $.clock.now(),
    source,
    original: text,
    corrected: hasFix ? checked.corrected : text,
    isRewritten,
    items: checked.items,
    notes: null,
    natural: null,
    status: 'explaining',
    waitMs: checked.waitMs,
  }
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
    const history = before
      .filter(turn => turn.a !== null)
      .map(turn => `Q: ${turn.q}\nA: ${turn.a}`)
      .join('\n\n')
    const reply = await $.model.complete({
      model: EXPLAIN_MODEL,
      system: FOLLOW_UP_RULES,
      prompt: `<original>\n${about.original}\n</original>\n<corrected>\n${about.corrected}\n</corrected>\n<changes>\n${JSON.stringify(about.items)}\n</changes>\n<explanation>\n${JSON.stringify({ notes: about.notes, natural: about.natural })}\n</explanation>\n<earlier>\n${history}\n</earlier>\n<question>\n${asked}\n</question>`,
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

const LABEL = { error: 'error', slip: 'slip', japanese: 'expression' } as const

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description:
        'Show the last English correction in a pane, or ask the coach a question about it; "on" / "off" switches the coach for this session, "stats" shows how long the checks took',
      argumentHint: '[on|off|stats|<question>]',
    })

    if (await read($, enabled)) {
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

      return {
        text: `${TITLE}: ${now.checks} check(s), ${now.failures} failed or timed out, mean wait ${mean} ms, longest ${now.maxMs} ms.`,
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

    if (!isTyped || e.isMeta === true || !(await read($, enabled))) {
      return next(e)
    }

    // A slash command's line is not rewritten: its arguments are only read,
    // after the command went on, so a skill gets them as typed.
    if (e.command !== undefined) {
      const args = e.command.args

      if (e.command.name !== COMMAND && kindOf(args) !== 'skip') {
        $.clock.after(0, () => {
          void review($, args, 'command')
            .then(found => (found === null ? undefined : show($, found)))
            .catch(() => undefined)
        })
      }

      return next(e)
    }

    if (kindOf(e.text) === 'skip') {
      return next(e)
    }

    const found = await review($, e.text, 'prompt').catch(() => null)

    if (found === null) {
      return next(e)
    }

    await show($, found)

    if (!found.isRewritten) {
      return next(e)
    }

    const note = `The user's message above was corrected for English grammar by a writing aid before you read it. Their original wording was:\n${found.original}\nIf the corrected text and the original differ in meaning, follow the original. Do not mention the correction.`

    return next({
      ...e,
      text: found.corrected,
      context: [...(e.context ?? []), note],
    })
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Markdown, Input } = $.ui.resolve(e)
    const shown = await read($, last)
    const turns = await read($, chat)
    const isOn = await read($, enabled)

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
            {isOn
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
            const isPhrase = item.kind === 'japanese'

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
                {row(isPhrase ? ' JA' : ' ✗', 'error', item.before, {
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
                  note.ja !== '' &&
                  row('', 'text', note.ja, { dimColor: true })}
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
              {shown.natural.ja !== '' &&
                row('', 'text', shown.natural.ja, { dimColor: true })}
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
