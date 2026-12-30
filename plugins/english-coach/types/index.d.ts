/**
 * One change the check found. `error` is a grammar or usage mistake and
 * `slip` a typo or a speech-recognition slip: both are fixed in the prompt.
 * `phrase` is a phrase of another language inside an English prompt: `after`
 * is a natural English way to say it, shown in the pane and never applied.
 */
export type Item = {
  before: string
  after: string
  kind: 'error' | 'slip' | 'phrase'
  category: string
}

/**
 * Why one change was made; one per item, in order. `also` says the same in
 * the second language the person asked for, '' when they asked for none.
 */
export type Note = { en: string; also: string }

/** A more natural way to say the whole message, when there is one. */
export type Natural = { text: string; en: string; also: string }

/**
 * Another way to say part of the message with the same meaning, when there
 * is one worth learning: `before` is a phrase or one sentence of the corrected
 * message, `after` what could stand in its place (a phrasal verb for a single
 * word, or the sentence built differently). `en` says what is different,
 * `also` the same in the second language. Shown only, never applied.
 */
export type Another = { before: string; after: string; en: string; also: string }

/**
 * The last checked prompt that had something to show, or whose check the
 * person asked to see: that one may have no items.
 */
export type Review = {
  id: number
  /** `code`: a prompt with a code block, of which only the prose was read. */
  source: 'prompt' | 'command' | 'code'
  original: string
  corrected: string
  isRewritten: boolean
  /** The check outlasted the wait: the prompt went as typed. */
  isLate: boolean
  /** The person put the command's name in the message: shown whatever was found. */
  isAsked: boolean
  items: Item[]
  /** What was said just before the prompt, as the check read it; '' for none. */
  context: string
  notes: Note[] | null
  natural: Natural | null
  another: Another | null
  status: 'explaining' | 'done' | 'failed'
  waitMs: number
}

/**
 * A look back over the recorded corrections: which mistakes come back, and
 * how to stop making them. `text` is markdown, '' until it is written.
 */
export type Advice = {
  id: number
  status: 'writing' | 'done' | 'failed'
  text: string
  /** How many corrections it was written from, and from how many prompts. */
  corrections: number
  prompts: number
}

/** One follow-up question asked in the pane; `a` is null while it is answered. */
export type ChatTurn = { q: string; a: string | null }

/** How long the check before sending took, over this session. */
export type Stats = {
  checks: number
  failures: number
  late: number
  totalMs: number
  maxMs: number
}

declare module 'claude-code' {
  interface PluginState {
    'english-coach': {
      enabled: boolean | null
      last: Shaped<Review | null>
      chat: Shaped<ChatTurn[]>
      advice: Shaped<Advice | null>
      stats: Shaped<Stats>
    }
  }
}
