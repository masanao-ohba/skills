import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const USAGE = {
  input_tokens: 0,
  output_tokens: 0,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
}

const ORIGINAL =
  'Please fix bug that the test are fail when I run it yesterday.'
const CORRECTED =
  'Please fix the bug that made the tests fail when I ran them yesterday.'

const CHECK = JSON.stringify({
  corrected: CORRECTED,
  items: [
    {
      before: 'fix bug',
      after: 'fix the bug',
      kind: 'error',
      category: 'article',
    },
    {
      before: 'I run it',
      after: 'I ran them',
      kind: 'error',
      category: 'tense',
    },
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

const ON = { options: { accept_cost: true } }

type Entered = { text: string; context?: readonly string[] }

// Stands for the engine beneath the mod: answers the mod's own calls and
// keeps what reached the bottom of `prompt.submit`.
const engine = (
  on: On,
  reply: (model: string) => string | null,
  delayMs = 0,
) => {
  const entered: Entered[] = []
  const models: string[] = []
  const prompts: string[] = []
  const systems: string[] = []
  const commands: string[] = []
  const toasts: string[] = []

  const clock = mock.clock(on)
  const opened: string[] = []
  mock.store(on)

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
      { role: 'user', text: 'Can I talk to the coach?', toolUses: [] },
      {
        role: 'assistant',
        text: 'Yes, click the pane to interact.',
        toolUses: [],
      },
    ],
  }))
  on('ui.open', (_, e) => {
    opened.push(e.id)

    return { value: { isPlaced: true } }
  })
  on('model.complete', async (_, e) => {
    models.push(e.model)
    prompts.push(
      typeof e.prompt === 'string' ? e.prompt : JSON.stringify(e.prompt),
    )

    systems.push(
      typeof e.system === 'string' ? e.system : JSON.stringify(e.system),
    )

    if (delayMs > 0) {
      await clock.sleep(delayMs)
    }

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

  return { entered, models, opened, clock, prompts, systems, commands, toasts }
}

test('an English prompt with errors enters corrected, the original beside it', ON, async ($, on) => {
  const { entered, models, clock } = engine(on, model =>
    model === 'haiku'
      ? CHECK
      : JSON.stringify({
          notes: [
            {
              en: 'A countable noun needs an article.',
              also: '可算名詞には冠詞が要ります。',
            },
            { en: 'Yesterday is past.', also: '昨日なので過去形です。' },
          ],
          natural_text: '',
  natural_en: '',
  natural_also: '',
  another_before: '',
  another_after: '',
          another_en: '',
          another_also: '',
        }),
  )

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({
    text: ORIGINAL,
    origin: { kind: 'composer' },
    wait: false,
  })

  expect(entered[0]?.text).toBe(CORRECTED)
  expect(entered[0]?.context?.[0]).toContain(ORIGINAL)
  expect(models[0]).toBe('haiku')

  await clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /fix the bug/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /countable noun/ })).toBeDefined()
  // English only: what the model sent in another language is not shown.
  expect(await ui.find({ type: 'Text', text: /可算名詞/ })).toBeUndefined()
  await ui.unmount()
})

test('a check that fails lets the prompt through as typed', ON, async ($, on) => {
  const { entered } = engine(on, () => null)

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({
    text: ORIGINAL,
    origin: { kind: 'composer' },
    wait: false,
  })

  expect(entered[0]?.text).toBe(ORIGINAL)
  expect(entered[0]?.context).toBeUndefined()
})

test('another language, short replies and code with too little prose cost no model call', ON, async ($, on) => {
  const { entered, models } = engine(on, () => CHECK)

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  for (const text of [
    'Aで一旦様子見する。日本語で進めたい。',
    'yes please',
    'Look:\n```\nconst a = the test are fail when I run it\n```\nwhy?',
  ]) {
    await $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false })
  }

  expect(models.length).toBe(0)
  expect(entered.map(one => one.text).length).toBe(3)
})

test('a prompt with a code block goes as typed and its prose reaches the pane', ON, async ($, on) => {
  const { entered, models, opened, prompts, clock } = engine(on, model =>
    model === 'haiku' ? CHECK : null,
  )
  const text = `## Notes\n${ORIGINAL}\n[Image #1]\n\`\`\`python\nreturn the_answer_are_wrong\n\`\`\`\n/record`

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false })

  expect(entered[0]?.text).toBe(text)
  expect(entered[0]?.context).toBeUndefined()

  await clock.settle()

  expect(models[0]).toBe('haiku')
  expect(prompts[0]?.includes(ORIGINAL)).toBe(true)
  expect(prompts[0]?.includes('the_answer_are_wrong')).toBe(false)
  expect(prompts[0]?.includes('[Image #1]')).toBe(false)
  expect(opened).toEqual(['english-coach'])
})

test('a phrase of another language in English opens the pane and is not applied', ON, async ($, on) => {
  const mixed = "I'll go with A and 様子見する for a while."
  const { entered, opened } = engine(on, model =>
    model === 'haiku'
      ? JSON.stringify({
          corrected: mixed,
          items: [
            {
              before: '様子見する',
              after: 'see how it goes',
              kind: 'phrase',
              category: 'expression',
            },
          ],
        })
      : 'explained',
  )
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({
    text: mixed,
    origin: { kind: 'composer' },
    wait: false,
  })

  expect(entered[0]?.text).toBe(mixed)
  expect(opened.length).toBe(1)
})

const ONE_ERROR = JSON.stringify({
  corrected: 'Please fix the bug in this file now.',
  items: [
    {
      before: 'fix bug',
      after: 'fix the bug',
      kind: 'error',
      category: 'article',
    },
  ],
})
const ONE_ERROR_TEXT = 'Please fix bug in this file now.'
const NOTES = JSON.stringify({
  notes: [{ en: 'An article is needed.', also: '冠詞が要ります。' }],
  natural_text: '',
  natural_en: '',
  natural_also: '',
  another_before: '',
  another_after: '',
  another_en: '',
  another_also: '',
})

test('the check reads what was said just before the prompt', ON, async ($, on) => {
  const { prompts } = engine(on, model =>
    model === 'haiku' ? ONE_ERROR : NOTES,
  )

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({
    text: ONE_ERROR_TEXT,
    origin: { kind: 'composer' },
    wait: false,
  })

  expect(prompts[0]).toContain('<context>')
  expect(prompts[0]).toContain('click the pane to interact')
  expect(prompts[0]).toContain(ONE_ERROR_TEXT)
})

test('a more natural version and another way are asked for with the conversation before, and shown apart', ON, async ($, on) => {
  const { prompts, systems, clock } = engine(on, model =>
    model === 'haiku'
      ? ONE_ERROR
      : JSON.stringify({
          notes: [{ en: 'An article is needed.', also: '' }],
          natural_text: 'Please fix the bug in this file right away.',
          natural_en: '"Right away" sounds more natural here.',
          natural_also: '',
          another_before: 'fix',
          another_after: 'sort out',
          another_en: 'The phrasal verb "sort out" for "fix".',
          another_also: '',
        }),
  )

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({
    text: ONE_ERROR_TEXT,
    origin: { kind: 'composer' },
    wait: false,
  })
  await clock.settle()

  expect(systems[1]).toContain('phrasal verb')
  expect(prompts[1]).toContain('<context>')
  expect(prompts[1]).toContain('click the pane to interact')

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /MORE NATURAL/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /right away\./ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^ANOTHER WAY$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^sort out$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /The phrasal verb/ })).toBeDefined()
  await ui.unmount()
})

test('with no other way given, the pane has no such section', ON, async ($, on) => {
  const { clock } = engine(on, model => (model === 'haiku' ? ONE_ERROR : NOTES))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({
    text: ONE_ERROR_TEXT,
    origin: { kind: 'composer' },
    wait: false,
  })
  await clock.settle()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /An article is needed/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /ANOTHER WAY/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /MORE NATURAL/ })).toBeUndefined()
  await ui.unmount()
})

test('a check past the wait limit sends the prompt as typed and still reaches the pane', ON, async ($, on) => {
  const { entered, clock } = engine(
    on,
    model => (model === 'haiku' ? ONE_ERROR : NOTES),
    9000,
  )

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const sent = $.prompt.submit({
    text: ONE_ERROR_TEXT,
    origin: { kind: 'composer' },
    wait: false,
  })
  await clock.advance(8000)
  await sent

  expect(entered[0]?.text).toBe(ONE_ERROR_TEXT)
  expect(entered[0]?.context).toBeUndefined()

  await clock.advance(20000)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(
    await ui.find({ type: 'Text', text: /Sent as typed: the check took/ }),
  ).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /fix the bug/ })).toBeDefined()
  await ui.unmount()
})

test(
  'with the start setting off, a session starts with no check',
  { options: { accept_cost: true, start_enabled: false } },
  async ($, on) => {
    const { entered, models } = engine(on, () => ONE_ERROR)

    await $.session.start({
      cwd: '/',
      surface: 'terminal',
      isInteractive: true,
    })
    await $.prompt.submit({
      text: ONE_ERROR_TEXT,
      origin: { kind: 'composer' },
      wait: false,
    })

    expect(models.length).toBe(0)
    expect(entered[0]?.text).toBe(ONE_ERROR_TEXT)
  },
)

test(
  'set to two errors, one error gives a notice and no pane',
  { options: { accept_cost: true, open_pane_on: 'two errors' } },
  async ($, on) => {
    const { opened, toasts, clock } = engine(on, model =>
      model === 'haiku' ? ONE_ERROR : NOTES,
    )

    await $.session.start({
      cwd: '/',
      surface: 'terminal',
      isInteractive: true,
    })
    await $.prompt.submit({
      text: ONE_ERROR_TEXT,
      origin: { kind: 'composer' },
      wait: false,
    })
    await clock.settle()

    expect(opened.length).toBe(0)
    expect(toasts.some(one => one.includes('1 correction'))).toBe(true)
  },
)

test(
  'with a second language set, each explanation is shown in both',
  { options: { accept_cost: true, explain_also_in: 'Japanese' } },
  async ($, on) => {
    const { systems, clock } = engine(on, model =>
      model === 'haiku' ? ONE_ERROR : NOTES,
    )

    await $.session.start({
      cwd: '/',
      surface: 'terminal',
      isInteractive: true,
    })
    await $.prompt.submit({
      text: ONE_ERROR_TEXT,
      origin: { kind: 'composer' },
      wait: false,
    })
    await clock.settle()

    expect(systems[1]?.includes('natural Japanese')).toBe(true)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Text', text: /冠詞が要ります/ })).toBeDefined()
    await ui.unmount()
  },
)

const CLEAN_TEXT = 'Please fix the bug in this file now.'
const CLEAN = JSON.stringify({ corrected: CLEAN_TEXT, items: [] })
const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const
// The command as the person runs it, with what the engine stamps on it.
const typed = (args: string) =>
  ({
    command: 'english-coach',
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 200 },
  }) as const

test(
  "the command's name in a message shows its check though nothing was found, and is not sent",
  ON,
  async ($, on) => {
    const { entered, opened, models, clock } = engine(on, model =>
      model === 'haiku'
        ? CLEAN
        : JSON.stringify({
            ...JSON.parse(NOTES),
            notes: [],
            natural_text: 'Could you fix the bug in this file now?',
          }),
    )

    await $.session.start(START)
    await $.prompt.submit({
      text: CLEAN_TEXT,
      origin: { kind: 'composer' },
      wait: false,
    })
    await clock.settle()

    expect(opened.length).toBe(0)

    await $.prompt.submit({
      text: `${CLEAN_TEXT} /english-coach`,
      origin: { kind: 'composer' },
      wait: false,
    })
    await clock.settle()

    expect(entered[1]?.text).toBe(CLEAN_TEXT)
    expect(entered[1]?.context).toBeUndefined()
    expect(opened.length).toBe(1)
    expect(models).toEqual(['haiku', 'haiku', 'sonnet'])

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Text', text: /CORRECTIONS \(0\)/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /No mistakes found/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Could you fix the bug/ })).toBeDefined()
    await ui.unmount()
  },
)

test(
  "the command's name in a message has it checked with the coach off, however short, and corrected",
  { options: { accept_cost: true, start_enabled: false, open_pane_on: 'never' } },
  async ($, on) => {
    const { entered, opened, models, clock } = engine(on, model =>
      model === 'haiku' ? ONE_ERROR : NOTES,
    )

    await $.session.start(START)
    await $.prompt.submit({
      text: `${ONE_ERROR_TEXT} /english-coach`,
      origin: { kind: 'composer' },
      wait: false,
    })
    await $.prompt.submit({
      text: 'looks good /english-coach',
      origin: { kind: 'composer' },
      wait: false,
    })
    await $.prompt.submit({
      text: ONE_ERROR_TEXT,
      origin: { kind: 'composer' },
      wait: false,
    })
    await clock.settle()

    expect(entered[0]?.text).toBe('Please fix the bug in this file now.')
    expect(entered[0]?.context?.[0]?.includes(ONE_ERROR_TEXT)).toBe(true)
    expect(entered[0]?.context?.[0]?.includes('/english-coach')).toBe(false)
    expect(entered[1]?.text).toBe('looks good')
    expect(entered[2]?.text).toBe(ONE_ERROR_TEXT)
    expect(opened.length).toBe(2)
    expect(models.filter(model => model === 'haiku').length).toBe(2)
  },
)

test(
  "a check asked for by the command's name that fails says so, and the prompt goes without the name",
  ON,
  async ($, on) => {
    const { entered, opened, toasts, clock } = engine(on, () => null)

    await $.session.start(START)
    await $.prompt.submit({
      text: `${CLEAN_TEXT} /english-coach`,
      origin: { kind: 'composer' },
      wait: false,
    })
    await clock.settle()

    expect(entered[0]?.text).toBe(CLEAN_TEXT)
    expect(opened.length).toBe(0)
    expect(toasts.some(one => one.includes('the check failed'))).toBe(true)
  },
)

test('review reads the recorded corrections into the pane, and the next correction takes it back', ON, async ($, on) => {
  const { models, prompts, opened, clock } = engine(on, model =>
    model === 'haiku'
      ? ONE_ERROR
      : models.length === 2
        ? NOTES
        : '### Articles\nA singular countable noun needs one.',
  )

  await $.session.start(START)

  const empty = await $.command.run(typed('review'))
  expect(empty.text?.includes('no corrections are recorded yet')).toBe(true)
  expect(models.length).toBe(0)

  await $.prompt.submit({
    text: ONE_ERROR_TEXT,
    origin: { kind: 'composer' },
    wait: false,
  })
  await clock.settle()

  const run = await $.command.run(typed('review'))
  await clock.settle()

  expect(run.text?.includes('1 correction(s) from 1 prompt(s)')).toBe(true)
  expect(prompts[2]?.includes('[error, article] fix bug → fix the bug')).toBe(true)
  expect(opened.length).toBe(2)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /WHAT KEEPS COMING BACK/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /From 1 correction/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /CORRECTIONS/ })).toBeUndefined()
  await ui.unmount()

  await $.command.run(typed(''))

  const back = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await back.find({ type: 'Text', text: /CORRECTIONS \(1\)/ })).toBeDefined()
  await back.unmount()
})

test('without consent nothing is checked, and one notice says so', async ($, on) => {
  const { entered, models, toasts, commands } = engine(on, () => ONE_ERROR)
  const start = { cwd: '/', surface: 'terminal', isInteractive: true } as const

  await $.session.start(start)
  await $.prompt.submit({
    text: ONE_ERROR_TEXT,
    origin: { kind: 'composer' },
    wait: false,
  })
  await $.session.start(start)

  expect(models.length).toBe(0)
  expect(commands.length).toBe(0)
  expect(entered[0]?.text).toBe(ONE_ERROR_TEXT)
  expect(toasts.length).toBe(1)
  expect(toasts[0]?.includes('inactive')).toBe(true)
})
