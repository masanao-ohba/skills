import type { Advice, ChatTurn } from '../types'

/** One message of the conversation, as every agent's adapter hands it over. */
export type Row = { role: 'user' | 'assistant'; text: string; tools: number }

export const TITLE: string
export const COMMAND: 'ai-fluency-coach'
export const ASSESS_TIMEOUT_MS: number
export const ROWS: number
export const ASSESS_SCHEMA: Record<string, unknown>
export const FOLLOW_UP_RULES: string
export const assessRules: (also: string) => string
export const parse: (
  reply: string,
  also: string,
) => Omit<Advice, 'id'> | 'none' | null
export const conversationOf: (rows: Row[]) => string
export const assessPrompt: (conversation: string, given: Advice[]) => string
export const followUpPrompt: (
  conversation: string,
  about: Advice,
  turns: ChatTurn[],
  question: string,
) => string
export const recordOf: (advice: Advice) => Record<string, unknown>
