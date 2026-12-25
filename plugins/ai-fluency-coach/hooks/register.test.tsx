import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const USAGE = {
  input_tokens: 0,
  output_tokens: 0,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
}

const ADVICE = JSON.stringify({
  advise: true,
  dimension: 'description',
  aspect: 'result',
  quote: 'Fix the previous one.',
  suggestion: 'Name the file and the behaviour you want changed.',
  translation: 'どのファイルのどの挙動を変えたいかを書きましょう。',
  example: 'In parser.ts, make parse() return null for an empty string.',
})

const NONE = JSON.stringify({
  advise: false,
  dimension: 'description',
  aspect: '',
  quote: '',
  suggestion: '',
  translation: '',
  example: '',
})

const PANE = {
  plugin: 'ai-fluency-coach',
  component: 'Pane',
  requestId: 'ai-fluency-coach',
  props: {
    title: 'AI fluency coach',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const ON = { options: { accept_cost: true } }
const TURN = {
  answer: 'I changed the other function.',
  durationMs: 1000,
  isAborted: false,
  turnId: 't1',
  reason: 'answer',
} as const

// Stands for the engine beneath the mod: answers the mod's own calls.
const engine = (on: On, reply: () => string | null) => {
  const prompts: string[] = []
  const systems: string[] = []
  const toasts: string[] = []
  const opened: string[] = []
  const commands: string[] = []
  const clock = mock.clock(on)
  const kept: Record<string, unknown> = {}

  on('store.get', (_, e) => ({ value: kept[e.key] }))
  on('store.set', (_, e) => {
    kept[e.key] = e.value

    return { value: undefined }
  })

  on('command.register', (_, e) => {
    commands.push(e.name)

    return { value: { command: e.name } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(JSON.stringify(e))

    return { value: undefined }
  })
  on('session.messages', () => ({
    value: [
      { role: 'user', text: 'Add a null check to parse().', toolUses: [] },
      { role: 'assistant', text: 'Done.', toolUses: [] },
      { role: 'user', text: 'Fix the previous one.', toolUses: [] },
      { role: 'assistant', text: TURN.answer, toolUses: [] },
    ],
  }))
  on('ui.open', (_, e) => {
    opened.push(e.id)

    return { value: { isPlaced: true } }
  })
  on('model.complete', (_, e) => {
    prompts.push(
      typeof e.prompt === 'string' ? e.prompt : JSON.stringify(e.prompt),
    )
    systems.push(
      typeof e.system === 'string' ? e.system : JSON.stringify(e.system),
    )

    const text = reply()

    return {
      value:
        text === null
          ? { isAnswered: false, reason: 'aborted', usage: USAGE }
          : { isAnswered: true, text, usage: USAGE },
    }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))

  return { prompts, systems, toasts, opened, commands, clock, kept }
}

const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const

test('without consent nothing is read, and one notice says so', async ($, on) => {
  const { prompts, toasts, commands, clock } = engine(on, () => ADVICE)

  await $.session.start(START)
  await $.turn.complete(TURN)
  await clock.settle()
  await $.session.start(START)

  expect(prompts.length).toBe(0)
  expect(commands.length).toBe(0)
  expect(toasts.length).toBe(1)
  expect(toasts[0]?.includes('inactive')).toBe(true)
})

test('a finished response is read and a suggestion opens the pane', ON, async ($, on) => {
  const { prompts, systems, opened, clock, kept } = engine(on, () => ADVICE)

  await $.session.start(START)
  const done = await $.turn.complete(TURN)
  expect(done.text).toBe(TURN.answer)
  await clock.settle()

  expect(prompts.length).toBe(1)
  expect(prompts[0]?.includes('Fix the previous one.')).toBe(true)
  expect(systems[0]?.includes('always ""')).toBe(true)
  expect(opened).toEqual(['ai-fluency-coach'])

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: 'DESCRIPTION' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Name the file/ })).toBeDefined()
  // English only: what the model sent in another language is not shown.
  expect(await ui.find({ type: 'Text', text: /どのファイル/ })).toBeUndefined()
  await ui.unmount()

  const log = kept.log as { quote: string }[]
  expect(log.length).toBe(1)
  expect(log[0]?.quote).toBe('Fix the previous one.')
})

test('nothing worth saying opens nothing and records nothing', ON, async ($, on) => {
  const { prompts, opened, clock, kept } = engine(on, () => NONE)

  await $.session.start(START)
  await $.turn.complete(TURN)
  await clock.settle()

  expect(prompts.length).toBe(1)
  expect(opened.length).toBe(0)
  expect(kept.log).toBeUndefined()
})

test('a subagent, an interrupted turn and a failed one are not read', ON, async ($, on) => {
  const { prompts, clock } = engine(on, () => ADVICE)

  await $.session.start(START)
  await $.turn.complete({ ...TURN, agentId: 'a1' })
  await $.turn.complete({ ...TURN, reason: 'aborted', isAborted: true })
  await $.turn.complete({ ...TURN, reason: 'error' })
  await clock.settle()

  expect(prompts.length).toBe(0)
})

test(
  'with a second language set, the suggestion is shown in both',
  { options: { accept_cost: true, suggest_also_in: 'Japanese' } },
  async ($, on) => {
    const { systems, clock } = engine(on, () => ADVICE)

    await $.session.start(START)
    await $.turn.complete(TURN)
    await clock.settle()

    expect(systems[0]?.includes('natural Japanese')).toBe(true)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Text', text: /どのファイル/ })).toBeDefined()
    await ui.unmount()
  },
)

test('an earlier suggestion is passed on so it is not repeated', ON, async ($, on) => {
  const { prompts, clock } = engine(on, () => ADVICE)

  await $.session.start(START)
  await $.turn.complete(TURN)
  await clock.settle()
  await $.turn.complete({ ...TURN, turnId: 't2' })
  await clock.settle()

  expect(prompts.length).toBe(2)
  expect(prompts[0]?.includes('Name the file')).toBe(false)
  expect(prompts[1]?.includes('(description) Name the file')).toBe(true)
})

test('off for the session, no response is read', ON, async ($, on) => {
  const { prompts, clock } = engine(on, () => ADVICE)

  await $.session.start(START)
  await $.command.run({
    command: 'ai-fluency-coach',
    args: 'off',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 120 },
  })
  await $.turn.complete(TURN)
  await clock.settle()

  expect(prompts.length).toBe(0)
})
