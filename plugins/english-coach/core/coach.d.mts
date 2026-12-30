import type {
  Another,
  ChatTurn,
  Item,
  Natural,
  Note,
  Review,
} from '../types'

/** One message of the conversation, as every agent's adapter hands it over. */
export type Row = { role: 'user' | 'assistant'; text: string }

/**
 * What the check answered, how long the prompt waited for it, and the
 * conversation just before the prompt as the check read it (`contextOf`).
 */
export type Checked = {
  corrected: string
  items: Item[]
  waitMs: number
  context: string
}

export const TITLE: string
export const COMMAND: 'english-coach'
export const CHECK_HARD_LIMIT_MS: number
export const EXPLAIN_TIMEOUT_MS: number
export const CONTEXT_ROWS: number
export const CHECK_RULES: string
export const CHECK_SCHEMA: Record<string, unknown>
export const EXPLAIN_SCHEMA: Record<string, unknown>
export const FOLLOW_UP_RULES: string
export const explainRules: (also: string) => string
export const hasCode: (text: string) => boolean
export const proseOf: (text: string) => string
export const askedIn: (text: string) => { text: string; isAsked: boolean }
export const kindOf: (text: string) => 'skip' | 'english' | 'mixed'
export const parse: (
  reply: string,
) => { corrected: string; items: Item[] } | null
export const parseNotes: (
  reply: string,
  size: number,
  also: string,
) => {
  notes: Note[]
  natural: Natural | null
  another: Another | null
} | null
export const contextOf: (rows: Row[]) => string
export const checkPrompt: (text: string, rows: Row[]) => string
export const explainPrompt: (review: Review) => string
export const followUpPrompt: (
  review: Review,
  turns: ChatTurn[],
  question: string,
) => string
export const reviewOf: (found: {
  id: number
  text: string
  source: Review['source']
  checked: Checked | null
  isLate: boolean
  isAsked?: boolean
}) => Review | null
export const isWorthShowing: (
  review: Review,
  openOn: 'one error' | 'two errors' | 'never',
) => boolean | 'notice'
export const adviceRules: (also: string) => string
export const adviceOf: (
  entries: unknown,
) => { prompts: number; corrections: number; prompt: string } | null
export const noteFor: (original: string) => string
export const recordOf: (review: Review) => Record<string, unknown>
