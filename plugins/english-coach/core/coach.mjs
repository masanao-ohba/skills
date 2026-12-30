// What the coach is, apart from the agent it runs in: which prompts it reads, what it asks the model,
// and how it reads the answer. The Claude Code mod (hooks/register.tsx) and the Copilot CLI extension
// (copilot/) both use it.

export const TITLE = 'English coach'
export const COMMAND = 'english-coach'

// A check that outlasts the wait still ends: its result is shown later.
export const CHECK_HARD_LIMIT_MS = 30000
export const EXPLAIN_TIMEOUT_MS = 60000

// How much of the conversation just before the prompt the check reads.
export const CONTEXT_ROWS = 8
const CONTEXT_REPLY_CHARS = 1200
const CONTEXT_PROMPT_CHARS = 600

// A longer prompt is most likely pasted material, not spoken English.
const MAX_CHARS = 4000
const MIN_WORDS = 4

export const CHECK_RULES = `You check one message that a learner of English wrote or dictated to a coding assistant. Return JSON only, with no code fence and no other text:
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

export const CHECK_SCHEMA = {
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
export const explainRules = also => `You are a friendly English coach for someone who is practising English while working with a coding assistant. You get their original message, the corrected message, and the list of changes already made. You may also get <context>: what the assistant and the writer said just before the message.

Return JSON only, with no code fence and no other text:
{"notes": [{"en": string, "also": string}], "natural_text": string, "natural_en": string, "natural_also": string, "another_before": string, "another_after": string, "another_en": string, "another_also": string}

- "notes" has exactly one entry per change, in the order given. "en" says why in one or two sentences of simple English. Do not repeat the before and after phrases as a heading: they are shown beside your note.
- For a change of kind "phrase", "en" explains the English expression and gives one or two other ways to say it.
- If the corrected message is correct but a native speaker would phrase it more naturally, "natural_text" is one rewritten version of the whole message and "natural_en" one sentence on what makes it more natural. If it already reads naturally, both are "".
- "another" is optional: one other way to say part of the corrected message with the same meaning and the same tone, in English a native speaker would really use. Give it only when it teaches an expression or a pattern the writer may not know yet; a shorter or more casual form of the same words ("Thank you" to "Thanks"), a contraction or a plain one-word synonym teaches nothing. When there is none, or in doubt, "another_before", "another_after" and "another_en" are all "". Prefer a small one: "another_before" is a word or phrase exactly as it stands in the corrected message and "another_after" what could stand in its place, such as a phrasal verb or a common idiom for a single word ("investigate" to "look into", "remove" to "get rid of"). When the better lesson is how a sentence is built (a statement as a question, active as passive, the thing as the subject in place of "I"), "another_before" is that one sentence as it stands and "another_after" the sentence built the other way, never more than about 25 words. Never the whole of a longer message.
- "another" is not a correction and not the same change as "natural_text": the corrected message is already right as it is. Code, commands, file paths, identifiers and names stay as written.
- Use <context> only to understand what the message refers to, so that "another_after" means the same. Never correct, quote or answer the context.
- "another_en" says in one short sentence what is different, naming the phrasal verb or the pattern.
- ${also === '' ? 'Every "also", "natural_also" and "another_also" is "".' : `Every "also" says the same as its "en" in natural ${also}, "natural_also" the same as "natural_en" and "another_also" the same as "another_en"; "" where the English one is "".`}

Be encouraging and brief. Plain text only, no markdown.`

export const EXPLAIN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'notes',
    'natural_text',
    'natural_en',
    'natural_also',
    'another_before',
    'another_after',
    'another_en',
    'another_also',
  ],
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
    another_before: { type: 'string' },
    another_after: { type: 'string' },
    another_en: { type: 'string' },
    another_also: { type: 'string' },
  },
}

export const FOLLOW_UP_RULES = `You are a friendly English coach. A learner of English is asking a follow-up question about a correction of their English. Answer in the language of the question, briefly, with an example sentence when it helps. Write markdown with no preamble.`

// `also` is the second language the person asked for, or '' for none.
export const adviceRules = also => `You are a friendly English coach. A learner of English writes to a coding assistant, and each message was checked before it was sent. You get <counts>, how many corrections were made in each category, and <corrections>, the corrections themselves, oldest first, one per line: [kind, category] the phrase as written → the phrase as fixed. Kind "error" is a grammar or usage mistake, "slip" a typo or a misheard word, "phrase" a phrase of another language with natural English for it.

Say which mistakes this learner keeps making and how to stop making them.

- Give at most five patterns, the most frequent first. A pattern is one underlying cause that several corrections share ("no article before a singular countable noun"), not just the name of a category. Leave out what happened once or twice.
- For each pattern: a short name as a heading, the rule in one or two sentences of simple English, two or three of the learner's own corrections quoted from the list as written → as fixed, and one tip for noticing it while writing.
- Mention slips only when the same word comes back, and phrases only when the learner reaches for the same kind of expression again.
- End with one line that says which pattern to practise first.
- Use only what is in the list. Invent no example and no number.
- ${also === '' ? 'Write in simple English only.' : `Write in simple English, and after each rule, each tip and the last line say the same in natural ${also}.`}

Be encouraging and brief. Write markdown with no preamble.`

// The most recent corrections a look back reads.
const ADVICE_ITEMS = 400

const count = (text, pattern) => text.match(pattern)?.length ?? 0

// The command's name inside a message, after its first word, asks for that
// message's check to be shown whatever it finds. (At the start of a message
// it is the command itself.) The mark is taken out of what is sent.
const ASKED = new RegExp(`[ \t]*(?<!\S)/${COMMAND}(?!\S)`, 'g')

export const askedIn = text => {
  const rest = text.replace(ASKED, '')

  return rest === text
    ? { text, isAsked: false }
    : { text: rest.trim(), isAsked: true }
}

export const hasCode = text => text.includes('```')

// A prompt with code in it, without the code: the fenced blocks (one left
// open runs to the end) and the image marks, so only the prose is read.
export const proseOf = text =>
  text
    .replace(/```[\s\S]*?(```|$)/g, '\n')
    .replace(/\[Image #\d+\]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

// What is worth a model call: enough English words, no pasted block, and
// another script only as phrases inside English.
export const kindOf = text => {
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

const isItem = item =>
  typeof item === 'object' &&
  item !== null &&
  typeof item.before === 'string' &&
  typeof item.after === 'string' &&
  typeof item.category === 'string' &&
  (item.kind === 'error' || item.kind === 'slip' || item.kind === 'phrase')

// The JSON object in a model's reply, or null.
const objectIn = reply => {
  const start = reply.indexOf('{')
  const end = reply.lastIndexOf('}')

  if (start < 0 || end <= start) {
    return null
  }

  try {
    return JSON.parse(reply.slice(start, end + 1))
  } catch {
    return null
  }
}

export const parse = reply => {
  const data = objectIn(reply)

  if (typeof data?.corrected !== 'string' || !Array.isArray(data.items)) {
    return null
  }

  return {
    corrected: data.corrected,
    items: data.items.filter(isItem).filter(item => item.before !== item.after),
  }
}

// `also` is the second language: its text is kept only when one was asked for.
export const parseNotes = (reply, size, also) => {
  const data = objectIn(reply)

  if (data === null) {
    return null
  }

  const text = value => (typeof value === 'string' ? value.trim() : '')
  const second = value => (also === '' ? '' : text(value))
  const given = Array.isArray(data.notes) ? data.notes : []
  const notes = []

  for (let at = 0; at < size; at += 1) {
    const one = given[at] ?? {}
    notes.push({ en: text(one.en), also: second(one.also) })
  }

  const natural = text(data.natural_text)
  const before = text(data.another_before)
  const after = text(data.another_after)

  return {
    notes,
    natural:
      natural === ''
        ? null
        : {
            text: natural,
            en: text(data.natural_en),
            also: second(data.natural_also),
          },
    // Without both sides, or with the same on both, there is nothing to learn.
    another:
      before === '' || after === '' || before === after
        ? null
        : {
            before,
            after,
            en: text(data.another_en),
            also: second(data.another_also),
          },
  }
}

// A correction that changes the length a lot has rewritten, not corrected.
const isCloseTo = (original, corrected) => {
  const ratio = corrected.length / Math.max(1, original.length)

  return ratio > 0.7 && ratio < 1.4
}

// The check sometimes lists its fixes and returns the text as typed. Each
// listed fix is then put in here, at the place its phrase has in the text as
// typed. Left out: a fix whose phrase is not there, one whose place an
// earlier fix already took, and one that would delete its phrase.
const applied = (text, items) => {
  const spans = []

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

const tail = (words, size) =>
  words.length > size ? `...${words.slice(-size)}` : words

// The last thing each side said: the check judges word choice by it, and the
// explanation reads it to say the message another way without changing it.
export const contextOf = rows => {
  const said = role =>
    [...rows].reverse().find(row => row.role === role && row.text.trim() !== '')
      ?.text ?? ''
  const reply = tail(said('assistant').trim(), CONTEXT_REPLY_CHARS)
  const prompt = tail(said('user').trim(), CONTEXT_PROMPT_CHARS)

  return reply === '' && prompt === ''
    ? ''
    : `<context>\n<writer_before>\n${prompt}\n</writer_before>\n<assistant_before>\n${reply}\n</assistant_before>\n</context>\n`
}

export const checkPrompt = (text, rows) =>
  `${contextOf(rows)}<message>\n${text}\n</message>`

const changesOf = review =>
  `<original>\n${review.original}\n</original>\n<corrected>\n${review.corrected}\n</corrected>\n<changes>\n${JSON.stringify(review.items)}\n</changes>`

export const explainPrompt = review => `${review.context}${changesOf(review)}`

export const followUpPrompt = (review, turns, question) => {
  const history = turns
    .filter(turn => turn.a !== null)
    .map(turn => `Q: ${turn.q}\nA: ${turn.a}`)
    .join('\n\n')

  return `${changesOf(review)}\n<explanation>\n${JSON.stringify({ notes: review.notes, natural: review.natural, another: review.another })}\n</explanation>\n<earlier>\n${history}\n</earlier>\n<question>\n${question}\n</question>`
}

// What a check found, as it is shown and explained; null when there is nothing to show.
// A check the person asked for is shown also when it found nothing.
export const reviewOf = ({ id, text, source, checked, isLate, isAsked = false }) => {
  if (checked === null || (checked.items.length === 0 && !isAsked)) {
    return null
  }

  const hasFix = checked.items.some(item => item.kind !== 'phrase')
  const corrected =
    hasFix && checked.corrected === text
      ? applied(text, checked.items)
      : checked.corrected

  return {
    id,
    source,
    original: text,
    corrected: hasFix ? corrected : text,
    isRewritten:
      source === 'prompt' &&
      !isLate &&
      hasFix &&
      corrected !== text &&
      isCloseTo(text, corrected),
    isLate,
    isAsked,
    items: checked.items,
    context: checked.context ?? '',
    notes: null,
    natural: null,
    another: null,
    status: 'explaining',
    waitMs: checked.waitMs,
  }
}

// Whether a review is shown without being asked for (`true`), only announced ('notice'), or neither.
export const isWorthShowing = (review, openOn) => {
  if (review.isAsked) {
    return true
  }

  const errors = review.items.filter(item => item.kind === 'error').length
  const phrases = review.items.filter(item => item.kind === 'phrase').length

  if (openOn === 'one error') {
    return errors + phrases > 0
  }

  if (openOn === 'two errors') {
    return errors >= 2 || phrases > 0 ? true : errors === 1 ? 'notice' : false
  }

  return false
}

// What a look back over the record asks the model, with how much it is asked about; null when the
// record has no correction. `entries` are what `recordOf` kept, oldest first.
export const adviceOf = entries => {
  const items = []
  let prompts = 0

  // From the newest back, whole prompts, until there are enough.
  for (const entry of [...(Array.isArray(entries) ? entries : [])].reverse()) {
    const found = Array.isArray(entry?.items) ? entry.items.filter(isItem) : []

    if (found.length > 0 && items.length < ADVICE_ITEMS) {
      items.unshift(...found)
      prompts += 1
    }
  }

  if (items.length === 0) {
    return null
  }

  const counts = {}

  for (const item of items) {
    const name = item.kind === 'error' ? item.category : `${item.kind}: ${item.category}`
    counts[name] = (counts[name] ?? 0) + 1
  }

  const one = words => words.replace(/\s+/g, ' ').trim()
  const lines = items.map(
    item => `[${item.kind}, ${one(item.category)}] ${one(item.before)} → ${one(item.after)}`,
  )

  return {
    prompts,
    corrections: items.length,
    prompt: `<counts>\n${JSON.stringify(counts)}\n</counts>\n<corrections>\n${lines.join('\n')}\n</corrections>`,
  }
}

// What the agent is told beside a corrected prompt.
export const noteFor = original =>
  `The user's message above was corrected for English grammar by a writing aid before you read it. Their original wording was:\n${original}\nIf the corrected text and the original differ in meaning, follow the original. Do not mention the correction.`

// What is kept of a review in the record on this machine.
export const recordOf = review => ({
  at: review.id,
  source: review.source,
  items: review.items,
  sent: review.isRewritten ? 'corrected' : 'typed',
})
