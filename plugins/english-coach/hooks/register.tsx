import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import type { ChatTurn, Item, Natural, Note, Review, Stats } from '../types'

const PANE = 'english-coach'
const COMMAND = 'english-coach'
const TITLE = 'English coach'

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

// A check that outlasts the wait still ends: its result goes to the pane.
const CHECK_HARD_LIMIT_MS = 30000
const EXPLAIN_TIMEOUT_MS = 60000

// How much of the conversation just before the prompt the check reads.
const CONTEXT_ROWS = 8
const CONTEXT_REPLY_CHARS = 1200
const CONTEXT_PROMPT_CHARS = 600

// A longer prompt is most likely pasted material, not spoken English.
const MAX_CHARS = 4000
const MIN_WORDS = 4
const LOG_KEY = 'log'
const LOG_MAX = 1000
const WAITS_KEY = 'waits'
const WAITS_MAX = 2000
const NOTICED_KEY = 'inactiveNoticed'

// null until the person switches it in this session: the setting decides.
const enabled = atom({ plugin: 'english-coach', key: 'enabled' } as const, null)
const last = atom({ plugin: 'english-coach', key: 'last' } as const, null, {
  shape: 'review-4',
})
const chat = atom({ plugin: 'english-coach', key: 'chat' } as const, [], {
  shape: 'chat-1',
})
const stats = atom(
  { plugin: 'english-coach', key: 'stats' } as const,
  { checks: 0, failures: 0, late: 0, totalMs: 0, maxMs: 0 },
  { shape: 'stats-2' },
)

const CHECK_RULES = `You check one message that a learner of English wrote or dictated to a coding assistant. Return JSON only, with no code fence and no other text:
{"corrected": string, "items": [{"before": string, "after": string, "kind": "error" | "slip" | "phrase", "category": string}]}

What to change in "corrected":
- "error": a real grammar or usage mistake (articles, tense, agreement, word form, prepositions, word order, wrong word). Fix it.
- "slip": a typo, or a word that speech recognition clearly misheard (a homophone that makes no sense here). Fix it.

What to leave exactly as written:
- Anything that is correct but merely stiff, plain or wordy. Do not improve style.
- Informal English, contractions, slang, "gonna", "wanna", sentence fragments, and American or British spelling.
- Code, commands, file paths, URLs, identifiers, quoted text, numbers and names.
- Text in a language other than English. Never translate it inside "corrected".
- Line breaks, punctuation style and formatting.

Keep the meaning and the request exactly the same. Never add, remove or answer anything.

You may also get <context>: what the assistant and the writer said just before this message. Use it for one thing only: to notice a word in the message that is grammatical but is plainly not the word the writer means, given what the conversation is about (for example "interpret with the coach" where they are talking about interacting with it). Fix such a word as kind "error" with category "word choice", and only when the context makes the intended word clear; when in doubt, leave it. Never correct, quote or answer the context itself.

"items" lists every change, each as the shortest phrase that shows it ("before" as written, "after" as fixed). "category" is a short English label such as "article", "tense", "agreement", "preposition", "word choice", "word form", "word order", "spelling", "misheard word".
If the message mixes phrases of another language into English sentences, add one item of kind "phrase" for each such phrase: "before" is the phrase as written, "after" is the natural English for it in this sentence, "category" is "expression". These items do not change "corrected".
If the message is not mainly English, or there is nothing to change, "corrected" is the message exactly as written and "items" is [].`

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
          kind: { type: 'string', enum: ['error', 'slip', 'phrase'] },
          category: { type: 'string' },
        },
      },
    },
  },
}

// `also` is the second language the person asked for, or '' for none.
const explainRules = (
  also: string,
): string => `You are a friendly English coach for someone who is practising English while working with a coding assistant. You get their original message, the corrected message, and the list of changes already made.

Return JSON only, with no code fence and no other text:
{"notes": [{"en": string, "also": string}], "natural_text": string, "natural_en": string, "natural_also": string}

- "notes" has exactly one entry per change, in the order given. "en" says why in one or two sentences of simple English. Do not repeat the before and after phrases as a heading: they are shown beside your note.
- For a change of kind "phrase", "en" explains the English expression and gives one or two other ways to say it.
- If the corrected message is correct but a native speaker would phrase it more naturally, "natural_text" is one rewritten version of the whole message and "natural_en" one sentence on what makes it more natural. If it already reads naturally, both are "".
- ${also === '' ? 'Every "also" and "natural_also" is "".' : `Every "also" says the same as its "en" in natural ${also}, and "natural_also" the same as "natural_en"; "" where the English one is "".`}

Be encouraging and brief. Plain text only, no markdown.`

const EXPLAIN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['notes', 'natural_text', 'natural_en', 'natural_also'],
  properties: {
    notes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['en', 'also'],
        properties: { en: { type: 'string' }, also: { type: 'string' } },
      },
    },
    natural_text: { type: 'string' },
    natural_en: { type: 'string' },
    natural_also: { type: 'string' },
  },
}

const FOLLOW_UP_RULES = `You are a friendly English coach. A learner of English is asking a follow-up question about a correction of their English. Answer in the language of the question, briefly, with an example sentence when it helps. Write markdown with no preamble.`

type Kind = 'skip' | 'english' | 'mixed'
type Checked = { corrected: string; items: Item[]; waitMs: number }
type Outcome = 'ok' | 'failed' | 'late'
type Engine = EngineInterface

const count = (text: string, pattern: RegExp): number =>
  text.match(pattern)?.length ?? 0

const hasCode = (text: string): boolean => text.includes('```')

// A prompt with code in it, without the code: the fenced blocks (one left
// open runs to the end) and the image marks, so only the prose is read.
const proseOf = (text: string): string =>
  text
    .replace(/```[\s\S]*?(```|$)/g, '\n')
    .replace(/\[Image #\d+\]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

// What is worth a model call: enough English words, no pasted block, and
// another script only as phrases inside English.
const kindOf = (text: string): Kind => {
  if (text.length > MAX_CHARS || hasCode(text)) {
    return 'skip'
  }

  if (count(text, /[A-Za-z][A-Za-z']+/g) < MIN_WORDS) {
    return 'skip'
  }

  const other = count(text, /(?!\p{Script=Latin})\p{L}/gu)

  if (other === 0) {
    return 'english'
  }

  return count(text, /[A-Za-z]/g) >= other * 2 ? 'mixed' : 'skip'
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
    (item.kind === 'error' || item.kind === 'slip' || item.kind === 'phrase')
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

// The second language's text, kept only when one was asked for.
const also = (value: unknown): string =>
  settings.alsoIn === '' ? '' : text(value)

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
      notes.push({ en: text(one.en), also: also(one.also) })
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
              also: also(data.natural_also),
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

// The check sometimes lists its fixes and returns the text as typed. Each
// listed fix is then put in here, at the place its phrase has in the text as
// typed. Left out: a fix whose phrase is not there, one whose place an
// earlier fix already took, and one that would delete its phrase.
const applied = (text: string, items: Item[]): string => {
  const spans: { from: number; to: number; after: string }[] = []

  for (const item of items) {
    const from =
      item.kind === 'phrase' || item.before === '' || item.after === ''
        ? -1
        : text.indexOf(item.before)
    const to = from + item.before.length

    if (from >= 0 && spans.every(span => to <= span.from || from >= span.to)) {
      spans.push({ from, to, after: item.after })
    }
  }

  // From the end, so that the places before a fix stay where they were.
  return spans
    .sort((a, b) => b.from - a.from)
    .reduce(
      (now, span) => now.slice(0, span.from) + span.after + now.slice(span.to),
      text,
    )
}

const isOn = async ($: Engine): Promise<boolean> =>
  settings.isAccepted && ((await read($, enabled)) ?? settings.isOnAtStart)

const tail = (words: string, size: number): string =>
  words.length > size ? `...${words.slice(-size)}` : words

// The last thing each side said, for the check to judge word choice by.
const contextOf = async ($: Engine): Promise<string> => {
  try {
    const rows = await $.session.messages({ last: CONTEXT_ROWS })

    if (!Array.isArray(rows)) {
      return ''
    }

    const said = (role: 'user' | 'assistant'): string =>
      [...rows]
        .reverse()
        .find(row => row.role === role && row.text.trim() !== '')?.text ?? ''
    const reply = tail(said('assistant').trim(), CONTEXT_REPLY_CHARS)
    const prompt = tail(said('user').trim(), CONTEXT_PROMPT_CHARS)

    if (reply === '' && prompt === '') {
      return ''
    }

    return `<context>\n<writer_before>\n${prompt}\n</writer_before>\n<assistant_before>\n${reply}\n</assistant_before>\n</context>\n`
  } catch {
    return ''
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
  const context = await contextOf($)
  let isLate = false

  const whole = (async (): Promise<Checked | null> => {
    let parsed: { corrected: string; items: Item[] } | null = null

    try {
      const reply = await $.model.complete({
        model: settings.checkModel,
        system: CHECK_RULES,
        prompt: `${context}<message>\n${text}\n</message>`,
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

    return parsed === null ? null : { ...parsed, waitMs }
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
    log.push({
      at: review.id,
      source: review.source,
      items: review.items,
      sent: review.isRewritten ? 'corrected' : 'typed',
    })
    await $.store.set(LOG_KEY, log.slice(-LOG_MAX))
  } catch {
    // The record is a convenience: a store that cannot be written loses one entry.
  }
}

const explain = async ($: Engine, review: Review) => {
  let found: { notes: Note[]; natural: Natural | null } | null = null

  try {
    const reply = await $.model.complete({
      model: settings.explainModel,
      system: explainRules(settings.alsoIn),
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

  const errors = review.items.filter(item => item.kind === 'error').length
  const phrases = review.items.filter(item => item.kind === 'phrase').length
  const notice = () =>
    $.ui.toast(
      `${TITLE}: ${review.items.length} correction(s). /${COMMAND} shows them.`,
    )
  const isWorthOpening =
    settings.openOn === 'one error'
      ? errors + phrases > 0
      : settings.openOn === 'two errors'
        ? errors >= 2 || phrases > 0
        : false

  if (isWorthOpening) {
    void $.ui
      .open({ id: PANE, title: TITLE })
      .then(opened => (opened.isPlaced ? undefined : notice()))
      .catch(() => undefined)
  } else if (settings.openOn === 'two errors' && errors === 1) {
    notice()
  }

  $.clock.after(0, () => void explain($, review))
}

const reviewOf = async (
  $: Engine,
  text: string,
  source: Review['source'],
  checked: Checked | null,
  isLate: boolean,
): Promise<Review | null> => {
  if (checked === null || checked.items.length === 0) {
    return null
  }

  const hasFix = checked.items.some(item => item.kind !== 'phrase')
  const corrected =
    hasFix && checked.corrected === text
      ? applied(text, checked.items)
      : checked.corrected
  const isRewritten =
    source === 'prompt' &&
    !isLate &&
    hasFix &&
    corrected !== text &&
    isCloseTo(text, corrected)

  return {
    id: await $.clock.now(),
    source,
    original: text,
    corrected: hasFix ? corrected : text,
    isRewritten,
    isLate,
    items: checked.items,
    notes: null,
    natural: null,
    status: 'explaining',
    waitMs: checked.waitMs,
  }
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
    .then(checked => reviewOf($, text, source, checked, isLate))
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
    const history = before
      .filter(turn => turn.a !== null)
      .map(turn => `Q: ${turn.q}\nA: ${turn.a}`)
      .join('\n\n')
    const reply = await $.model.complete({
      model: settings.explainModel,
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

    const found = await reviewOf($, text, 'prompt', checked, false).catch(
      () => null,
    )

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
