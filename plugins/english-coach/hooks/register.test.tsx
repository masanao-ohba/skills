import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const USAGE = {
  input_tokens: 0,
  output_tokens: 0,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
}

const ORIGINAL = 'Please fix bug that the test are fail when I run it yesterday.'
const CORRECTED =
  'Please fix the bug that made the tests fail when I ran them yesterday.'

const CHECK = JSON.stringify({
  corrected: CORRECTED,
  items: [
    { before: 'fix bug', after: 'fix the bug', kind: 'error', category: 'article' },
    { before: 'I run it', after: 'I ran them', kind: 'error', category: 'tense' },
  ],
})

const PANE = {
  plugin: 'english-coach',
  component: 'Pane',
  requestId: 'english-coach',
  props: {
    title: 'English coach',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

type Entered = { text: string; context?: readonly string[] }

// Stands for the engine beneath the mod: answers the mod's own calls and
// keeps what reached the bottom of `prompt.submit`.
const engine = (
  on: On,
  reply: (model: string) => string | null,
) => {
  const entered: Entered[] = []
  const models: string[] = []

  const clock = mock.clock(on)
  const opened: string[] = []
  mock.store(on)

  on('command.register', () => ({ value: { command: 'english-coach' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.open', (_, e) => {
    opened.push(e.id)

    return { value: { isPlaced: true } }
  })
  on('model.complete', (_, e) => {
    models.push(e.model)
    const text = reply(e.model)

    return {
      value:
        text === null
          ? { isAnswered: false, reason: 'aborted', usage: USAGE }
          : { isAnswered: true, text, usage: USAGE },
    }
  })
  on('prompt.submit', (_, e) => {
    entered.push({ text: e.text, context: e.context })

    return { text: e.text, context: e.context }
  })

  return { entered, models, opened, clock }
}

test('an English prompt with errors enters corrected, the original beside it', async ($, on) => {
  const { entered, models, clock } = engine(on, model =>
    model === 'haiku'
      ? CHECK
      : JSON.stringify({
          notes: [
            { en: 'A countable noun needs an article.', ja: '可算名詞には冠詞が要ります。' },
            { en: 'Yesterday is past.', ja: '昨日なので過去形です。' },
          ],
          natural_text: '',
          natural_en: '',
          natural_ja: '',
        }),
  )

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: ORIGINAL, origin: { kind: 'composer' }, wait: false })

  expect(entered[0]?.text).toBe(CORRECTED)
  expect(entered[0]?.context?.[0]).toContain(ORIGINAL)
  expect(models[0]).toBe('haiku')

  await clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /fix the bug/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /countable noun/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /可算名詞/ })).toBeDefined()
  await ui.unmount()
})

test('a check that fails lets the prompt through as typed', async ($, on) => {
  const { entered } = engine(on, () => null)

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: ORIGINAL, origin: { kind: 'composer' }, wait: false })

  expect(entered[0]?.text).toBe(ORIGINAL)
  expect(entered[0]?.context).toBeUndefined()
})

test('Japanese, short replies and pasted blocks cost no model call', async ($, on) => {
  const { entered, models } = engine(on, () => CHECK)

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  for (const text of [
    'Aで一旦様子見する。日本語で進めたい。',
    'yes please',
    'Look at this:\n```\nconst a = the test are fail\n```\nwhat is wrong here?',
  ]) {
    await $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false })
  }

  expect(models.length).toBe(0)
  expect(entered.map(one => one.text).length).toBe(3)
})

test('a Japanese phrase in English opens the pane and is not applied', async ($, on) => {
  const mixed = "I'll go with A and 様子見する for a while."
  const { entered, opened } = engine(on, model =>
    model === 'haiku'
      ? JSON.stringify({
          corrected: mixed,
          items: [
            {
              before: '様子見する',
              after: 'see how it goes',
              kind: 'japanese',
              category: 'expression',
            },
          ],
        })
      : 'explained',
  )
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: mixed, origin: { kind: 'composer' }, wait: false })

  expect(entered[0]?.text).toBe(mixed)
  expect(opened.length).toBe(1)
})
