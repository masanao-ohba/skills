// What the coach is, apart from the agent it runs in: what it asks the model, and how it reads the
// answer. The Claude Code mod (hooks/register.tsx) and the Copilot CLI extension (copilot/) both use it.

export const TITLE = 'AI fluency coach'
export const COMMAND = 'ai-fluency-coach'
export const ASSESS_TIMEOUT_MS = 60000

// How much of the conversation one assessment reads.
export const ROWS = 14
const PROMPT_CHARS = 1500
const REPLY_CHARS = 900

// Earlier suggestions the assessment is told about, so it does not repeat them.
const EARLIER = 5

const DIMENSIONS = ['delegation', 'description', 'discernment', 'diligence']

const SKILLS = `The four skills, and the parts of each ("aspect"):
- "delegation": deciding what to hand to the assistant and what to keep. Aspects: "goal" (knowing what they want before asking), "capability" (asking for what this assistant can and cannot do well), "split" (dividing the work between themselves and the assistant on purpose).
- "description": telling the assistant what is needed. Aspects: "result" (what should come back: its content, form, reader), "approach" (how to go about it: steps, sources, limits), "behaviour" (how the assistant should act while working: how brief, how cautious, when to ask).
- "discernment": judging what came back. Aspects: "result" (is it right and fit for the purpose), "reasoning" (does the way the assistant got there hold), "behaviour" (does the way it works suit them), and saying exactly what is off instead of only that something is.
- "diligence": owning the outcome. Aspects: "verification" (checking work before it is committed, published or sent to others), "openness" (being clear about the assistant's part to those it concerns), "choice" (deciding with care what to use the assistant for).`

// `also` is the second language the person asked for, or '' for none.
export const assessRules = also => `You watch a person work with an AI coding assistant, and you coach the PERSON on how they work with it. You never judge the assistant's work for its own sake: a weak response matters only as evidence of what the person could have done differently.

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

export const ASSESS_SCHEMA = {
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

export const FOLLOW_UP_RULES = `You coach a person on how they work with an AI coding assistant, along four skills: delegation (what to hand over), description (how to ask), discernment (how to judge what comes back) and diligence (owning the outcome). They are asking a follow-up question about a suggestion you gave them. Answer in the language of the question, briefly and concretely, with an example prompt when it helps. Write markdown with no preamble.`

const words = value => (typeof value === 'string' ? value.trim() : '')

const cut = (text, size) =>
  text.length > size ? `${text.slice(0, size)}...` : text

// The model's reply as a suggestion: null when it is not one, 'none' when
// it says there is nothing to suggest.
export const parse = (reply, also) => {
  const start = reply.indexOf('{')
  const end = reply.lastIndexOf('}')

  if (start < 0 || end <= start) {
    return null
  }

  try {
    const data = JSON.parse(reply.slice(start, end + 1))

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
      translation: also === '' ? '' : words(data.translation),
      example: words(data.example),
    }
  } catch {
    return null
  }
}

// The end of the conversation as the assessment reads it; '' when the
// person has said nothing in it that could be coached.
export const conversationOf = rows => {
  const parts = []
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

    const note = row.tools > 0 ? `\n[used ${row.tools} tool(s)]` : ''

    if (text !== '' || row.tools > 0) {
      parts.push(`<assistant>\n${cut(text, REPLY_CHARS)}${note}\n</assistant>`)
    }
  }

  return said === 0 ? '' : parts.join('\n')
}

export const assessPrompt = (conversation, given) => {
  const earlier = given
    .slice(-EARLIER)
    .map(one => `- (${one.dimension}) ${one.suggestion}`)
    .join('\n')

  return `<conversation>\n${conversation}\n</conversation>\n<already_suggested>\n${earlier}\n</already_suggested>`
}

export const followUpPrompt = (conversation, about, turns, question) => {
  const history = turns
    .filter(turn => turn.a !== null)
    .map(turn => `Q: ${turn.q}\nA: ${turn.a}`)
    .join('\n\n')

  return `<conversation>\n${conversation}\n</conversation>\n<suggestion>\n${JSON.stringify(about)}\n</suggestion>\n<earlier>\n${history}\n</earlier>\n<question>\n${question}\n</question>`
}

// What is kept of a suggestion in the record on this machine.
export const recordOf = advice => ({
  at: advice.id,
  dimension: advice.dimension,
  aspect: advice.aspect,
  quote: advice.quote,
  suggestion: advice.suggestion,
  example: advice.example,
})
