/** The four skills of working with AI the coach looks at. */
export type Dimension =
  | 'delegation'
  | 'description'
  | 'discernment'
  | 'diligence'

/** One suggestion about how the person works with the assistant. */
export type Advice = {
  id: number
  dimension: Dimension
  /** Which part of the skill, in a word or two. */
  aspect: string
  /** The person's own words the suggestion is about; '' when it is about something left unsaid. */
  quote: string
  suggestion: string
  /** The same suggestion in the second language; '' when none was asked for. */
  translation: string
  /** How the prompt could have been put; '' when the suggestion is not about wording. */
  example: string
}

export type ChatTurn = { q: string; a: string | null }

export type Stats = { assessed: number; advised: number; failed: number }

declare module 'claude-code' {
  interface PluginState {
    'ai-fluency-coach': {
      /** null until the person switches it in this session. */
      enabled: boolean | null
      /** This session's suggestions, the newest last. */
      given: Shaped<Advice[]>
      chat: Shaped<ChatTurn[]>
      stats: Shaped<Stats>
    }
  }
}
