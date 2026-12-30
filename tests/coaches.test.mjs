// Tests of the coaches' Copilot CLI extensions. They call no model and need no CLI:
//   node --test tests/
// The Claude Code mods have their own tests beside them, run by `claude plugin test`.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import * as host from '../plugins/ai-fluency-coach/copilot/ai-fluency-coach/host.mjs'
import { createModel } from '../plugins/ai-fluency-coach/copilot/ai-fluency-coach/model.mjs'
import * as fluency from '../plugins/ai-fluency-coach/copilot/ai-fluency-coach/session.mjs'
import * as english from '../plugins/english-coach/copilot/english-coach/session.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), 'coaches-test-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

const user = (content, more = {}) => ({ type: 'user.message', data: { content, ...more } })
const agent = (content, more = {}) => ({ type: 'assistant.message', data: { content, ...more } })
const settled = () => new Promise(resolve => setTimeout(resolve, 5))

/** A coach with everything around it stood in for; `replies` answer its model calls in turn. */
const run = ({ createCoach, DEFAULTS }, { config = {}, replies = [], events = [], problem = null } = {}) => {
  const asked = []
  const said = []
  const logged = []
  let at = 0
  const coach = createCoach({
    settings: () => ({ config: { ...DEFAULTS, accept_cost: true, ...config }, problem }),
    complete: async request => {
      asked.push(request)
      const reply = replies.shift()

      if (reply instanceof Error) {
        throw reply
      }

      return typeof reply === 'function' ? reply() : JSON.stringify(reply ?? {})
    },
    events: async () => events,
    say: async text => void said.push(text),
    log: { add: entry => logged.push(entry), count: () => logged.length, entries: () => logged },
    path: '/config.json',
    now: () => (at += 1),
  })

  return { coach, asked, said, logged }
}

// ----------------------------------------------------------------------------- ai-fluency-coach

const ADVICE = {
  advise: true,
  dimension: 'description',
  aspect: 'result',
  quote: 'fix it',
  suggestion: 'Name the file.',
  translation: 'ファイル名を書きましょう。',
  example: 'Fix parse() in a.ts',
}
const TALK = [user('fix it'), agent('Which file?')]

test('fluency: a suggestion is shown, recorded, and not repeated', async () => {
  const { coach, asked, said, logged } = run(fluency, { replies: [ADVICE, { advise: false }], events: TALK })
  await coach.assess()
  assert.match(said[0], /Name the file/)
  assert.doesNotMatch(said[0], /ファイル名/)
  assert.equal(logged[0].quote, 'fix it')
  await coach.assess()
  assert.equal(said.length, 1)
  assert.match(asked[1].prompt, /<already_suggested>\n- \(description\) Name the file\./)
})

test('fluency: the second language is shown when asked for', async () => {
  const { coach, asked, said } = run(fluency, { config: { suggest_also_in: 'Japanese' }, replies: [ADVICE], events: TALK })
  await coach.assess()
  assert.match(asked[0].system, /natural Japanese/)
  assert.match(said[0], /ファイル名を書きましょう/)
})

test('fluency: without consent, with unusable settings, or switched off, nothing is read', async () => {
  const without = run(fluency, { config: { accept_cost: false }, events: TALK })
  await without.coach.assess()
  assert.equal(without.asked.length, 0)
  assert.match(await without.coach.command('on'), /inactive.*accept_cost/)

  const broken = run(fluency, { problem: 'bad file', events: TALK })
  await broken.coach.assess()
  assert.equal(broken.asked.length, 0)
  assert.match(broken.coach.whyInactive(), /bad file/)

  const off = run(fluency, { events: TALK })
  await off.coach.command('off')
  await off.coach.assess()
  assert.equal(off.asked.length, 0)
})

test('fluency: a turn the person did not start is not read', async () => {
  const { coach, asked } = run(fluency, { events: [...TALK, user('', { source: 'autopilot' }), agent('Done.')] })
  await coach.assess()
  assert.equal(asked.length, 0)
})

test('fluency: failures are told once, after three in a row', async () => {
  const { coach, said } = run(fluency, { replies: Array.from({ length: 5 }, () => new Error('no sign-in')), events: TALK })
  for (let n = 0; n < 5; n += 1) await coach.assess()
  assert.equal(said.length, 1)
  assert.match(said[0], /no sign-in/)
})

test('fluency: a question is answered with the suggestion and the earlier questions', async () => {
  const { coach, asked } = run(fluency, { replies: [ADVICE, () => 'Like this.', () => 'And so.'], events: TALK })
  assert.match(await coach.command('why?'), /no suggestion to ask about/)
  await coach.assess()
  assert.match(await coach.command('How?'), /Like this\./)
  await coach.command('And then?')
  assert.match(asked[2].prompt, /Q: How\?\nA: Like this\./)
  assert.match(await coach.command('stats'), /1 response\(s\) read, 1 suggestion/)
  assert.match(await coach.command(''), /Name the file/)
})

// ----------------------------------------------------------------------------- english-coach

const TYPED = 'the test are fail since yesterday'
const FIXED = 'the tests have been failing since yesterday'
const item = (before, after, kind = 'error') => ({ before, after, kind, category: 'agreement' })
const CHECKED = { corrected: FIXED, items: [item('test are fail', 'tests have been failing')] }
const NOTES = { notes: [{ en: 'Plural.', also: '複数形。' }], natural_text: '', natural_en: '', natural_also: '', another_before: '', another_after: '', another_en: '', another_also: '' }

test('english: a prompt with a mistake is replaced, shown, explained and recorded', async () => {
  const { coach, asked, said, logged } = run(english, { replies: [CHECKED, NOTES], events: TALK })
  const answer = await coach.onPrompt(TYPED)
  assert.equal(answer.modifiedPrompt, FIXED)
  assert.ok(answer.additionalContext.includes(TYPED))
  assert.equal(said[0], `**English coach** · sent as: ${FIXED}`)
  await settled()
  assert.match(said[1], /Plural\./)
  assert.doesNotMatch(said[1], /複数形/)
  assert.equal(logged[0].sent, 'corrected')
  assert.match(asked[0].prompt, /<assistant_before>\nWhich file\?/)
  assert.equal(asked[0].effort, 'low')
})

test('english: a more natural version and another way are asked for with the conversation before, and shown apart', async () => {
  const both = { ...NOTES, natural_text: 'The tests have failed since yesterday.', another_before: 'failing', another_after: 'falling over', another_en: 'Uses "fall over".' }
  const { coach, asked, said } = run(english, { replies: [CHECKED, both], events: TALK })
  await coach.onPrompt(TYPED)
  await settled()
  assert.match(asked[1].system, /phrasal verb/)
  assert.match(asked[1].prompt, /<assistant_before>\nWhich file\?/)
  assert.match(said[1], /★ More natural: \*\*The tests have failed since yesterday\.\*\*/)
  assert.match(said[1], /↔ Another way: failing → \*\*falling over\*\*\nUses "fall over"\./)

  const none = run(english, { replies: [CHECKED, NOTES], events: TALK })
  await none.coach.onPrompt(TYPED)
  await settled()
  assert.doesNotMatch(none.said[1], /Another way|More natural/)
})

test('english: correct English, a failed check and a rewrite go as typed', async () => {
  const same = run(english, { replies: [{ corrected: TYPED, items: [] }] })
  assert.equal(await same.coach.onPrompt(TYPED), undefined)
  assert.equal(same.said.length, 0)

  const failed = run(english, { replies: [new Error('x')] })
  assert.equal(await failed.coach.onPrompt(TYPED), undefined)

  const rewritten = run(english, { replies: [{ ...CHECKED, corrected: 'fix' }, NOTES] })
  assert.equal(await rewritten.coach.onPrompt(TYPED), undefined)
})

test('english: other languages, short replies and autopilot continuations cost no call', async () => {
  const { coach, asked } = run(english)
  await coach.onPrompt('テストが昨日から落ちているので直してください')
  await coach.onPrompt('yes please')
  await coach.onPrompt('You have not yet marked the task as complete using the task_complete tool. If you were planning')
  assert.equal(asked.length, 0)
})

test('english: a skill keeps its instructions, and only what was typed after its name is read', async () => {
  const { coach, asked, said } = run(english, { replies: [CHECKED, NOTES] })
  const prompt = `The user explicitly invoked the "/x" skill. Follow its instructions now.\n\n<skill-context name="x">\nDo things.\n\n\nARGUMENTS: ${TYPED}\n</skill-context>`
  assert.equal(await coach.onPrompt(prompt), undefined)
  await settled()
  assert.match(asked[0].prompt, new RegExp(`<message>\n${TYPED}\n</message>`))
  assert.match(said[0], /slash command, sent as typed/)
})

test('english: a prompt with a code block goes as typed and only its prose is read', async () => {
  const { coach, asked } = run(english, { replies: [CHECKED, NOTES] })
  assert.equal(await coach.onPrompt(`${TYPED}\n\`\`\`\nlet secret = 1\n\`\`\``), undefined)
  await settled()
  assert.doesNotMatch(asked[0].prompt, /secret/)
})

test('english: past the wait limit the prompt goes as typed and the corrections still come', async () => {
  let finish
  const slow = () => new Promise(resolve => (finish = () => resolve(JSON.stringify(CHECKED))))
  // One second is the shortest limit the coach takes.
  const { coach, said } = run(english, { config: { check_timeout_seconds: 1 }, replies: [slow, NOTES] })
  assert.equal(await coach.onPrompt(TYPED), undefined)
  finish()
  await settled()
  assert.match(said[0], /sent as typed: the check took/)
  assert.match(await coach.command('stats'), /1 past the 1 s limit/)
})

test('english: show_on decides what is shown unasked, but a replaced prompt is always said', async () => {
  const never = run(english, { config: { show_on: 'never' }, replies: [CHECKED, NOTES] })
  await never.coach.onPrompt(TYPED)
  await settled()
  assert.equal(never.said.length, 1)
  assert.match(never.said[0], /sent as/)
  assert.match(await never.coach.command(''), /Plural\./)

  const wrong = run(english, { config: { show_on: 'always' }, replies: [CHECKED] })
  assert.equal(await wrong.coach.onPrompt(TYPED), undefined)
  assert.equal(wrong.asked.length, 0)
  assert.match(wrong.coach.whyInactive(), /show\\_on/)
})

test('english: without consent or with the start setting off nothing is checked', async () => {
  for (const config of [{ accept_cost: false }, { start_enabled: false }]) {
    const { coach, asked } = run(english, { config })
    await coach.onPrompt(TYPED)
    assert.equal(asked.length, 0)
  }

  const { coach } = run(english, { config: { start_enabled: false }, replies: [CHECKED, NOTES] })
  await coach.command('on')
  assert.equal((await coach.onPrompt(TYPED)).modifiedPrompt, FIXED)
})

test("english: the command's name in a message shows its check whatever it finds, and is not sent", async () => {
  const CLEAN = 'the tests have been failing since yesterday'
  const more = { ...NOTES, notes: [], natural_text: 'The tests have failed since yesterday.' }
  const clean = run(english, { config: { start_enabled: false, show_on: 'never' }, replies: [{ corrected: CLEAN, items: [] }, more] })
  assert.deepEqual(await clean.coach.onPrompt(`${CLEAN} /english-coach`), { modifiedPrompt: CLEAN })
  await settled()
  assert.match(clean.said[0], /No mistakes found\.\n\n★ More natural/)
  assert.equal(clean.logged.length, 0)
  assert.equal(await clean.coach.onPrompt(CLEAN), undefined)
  assert.equal(clean.asked.length, 2)

  const wrong = run(english, { replies: [CHECKED, NOTES] })
  const answer = await wrong.coach.onPrompt(`${TYPED} /english-coach`)
  assert.equal(answer.modifiedPrompt, FIXED)
  assert.doesNotMatch(answer.additionalContext, /english-coach/)

  const short = run(english, { replies: [{ corrected: 'yes please', items: [] }, NOTES] })
  assert.deepEqual(await short.coach.onPrompt('yes please /english-coach'), { modifiedPrompt: 'yes please' })
  assert.equal(short.asked[0].prompt.includes('<message>\nyes please\n</message>'), true)

  const failed = run(english, { replies: [new Error('x')] })
  assert.deepEqual(await failed.coach.onPrompt(`${CLEAN} /english-coach`), { modifiedPrompt: CLEAN })
  assert.match(failed.said[0], /the check failed/)

  const unaccepted = run(english, { config: { accept_cost: false } })
  assert.equal(await unaccepted.coach.onPrompt(`${CLEAN} /english-coach`), undefined)
  assert.equal(unaccepted.asked.length, 0)
})

test('english: review reads the recorded corrections and says what keeps coming back', async () => {
  const none = run(english)
  assert.match(await none.coach.command('review'), /no corrections are recorded yet/)
  assert.equal(none.asked.length, 0)

  const { coach, asked } = run(english, { config: { explain_also_in: 'Japanese' }, replies: [CHECKED, NOTES, () => '### Agreement\nUse a plural verb.'] })
  await coach.onPrompt(TYPED)
  await settled()
  const told = await coach.command('review')
  assert.match(told, /what keeps coming back, from 1 correction\(s\) in 1 prompt\(s\)\n\n### Agreement/)
  assert.match(asked[2].system, /natural Japanese/)
  assert.match(asked[2].prompt, /<counts>\n\{"agreement":1\}/)
  assert.match(asked[2].prompt, /\[error, agreement\] test are fail → tests have been failing/)

  const failed = run(english, { replies: [CHECKED, NOTES, new Error('x')] })
  await failed.coach.onPrompt(TYPED)
  await settled()
  assert.match(await failed.coach.command('review'), /could not be written/)
})

// ----------------------------------------------------------------------------- host and model

test('host: settings are laid over the defaults, and a file with a problem is not used', () => {
  const dir = mkdtempSync(join(scratch, 'config-'))
  const write = text => writeFileSync(join(dir, 'config.json'), text)
  assert.deepEqual(host.readConfig(dir, { a: 1 }), { config: { a: 1 }, problem: null })
  write('{"a": 2}')
  assert.equal(host.readConfig(dir, { a: 1, b: '' }).config.a, 2)
  for (const bad of ['{', '[]', '{"c": 1}', '{"a": "2"}']) {
    write(bad)
    assert.notEqual(host.readConfig(dir, { a: 1 }).problem, null, bad)
  }
})

test('host: the inactive notice comes once, and again after the coach was active', () => {
  const dir = join(scratch, 'notice')
  assert.equal(host.isNoticeDue(dir, false), true)
  assert.equal(host.isNoticeDue(dir, false), false)
  assert.equal(host.isNoticeDue(dir, true), false)
  assert.equal(host.isNoticeDue(dir, false), true)
})

test('host: the record keeps the newest thousand entries', () => {
  const dir = join(scratch, 'log')
  mkdirSync(dir)
  writeFileSync(join(dir, 'log.jsonl'), '{"n":0}\n'.repeat(1000))
  const log = host.createLog(dir)
  log.add({ n: 1 })
  assert.equal(log.count(), 1000)
  assert.match(readFileSync(join(dir, 'log.jsonl'), 'utf8'), /\{"n":1\}\n$/)
})

test('host: a run for one prompt is told from an interactive session', () => {
  assert.equal(host.isPromptRun('copilot --model auto -p Say ok'), true)
  assert.equal(host.isPromptRun('copilot --prompt=hi'), true)
  assert.equal(host.isPromptRun('copilot --plugin-dir ./x --no-auto-update'), false)
})

test('host: the conversation leaves out subagents and what the CLI put in', () => {
  const { rows, isTyped } = host.conversationIn([
    user('', { source: 'memory' }),
    user('hello'),
    { ...agent('inner'), agentId: 'a1' },
    agent('sub', { parentToolCallId: 't' }),
    agent('hi', { toolRequests: [{}, {}] }),
  ])
  assert.equal(isTyped, true)
  assert.deepEqual(rows, [
    { role: 'user', text: 'hello', tools: 0 },
    { role: 'assistant', text: 'hi', tools: 2 },
  ])
})

test('model: what the model or the plan does not offer is left out, and other errors are passed on', async () => {
  const opened = []
  class CopilotClient {
    async start() {}
    async stop() {}
    async deleteSession() {}
    async createSession(options) {
      opened.push([options.model, options.inference?.reasoningEffort])
      if (options.inference) throw new Error("Model 'm' does not support reasoning effort 'low'.")
      if (options.model === 'm') throw new Error('Model "m" is not available.')
      if (options.model === 'broken') throw new Error('Not signed in')
      return {
        sessionId: 's',
        disconnect: async () => {},
        sendAndWait: async () => ({ data: { content: 'ok' } }),
      }
    }
  }
  const model = createModel({ CopilotClient, RuntimeConnection: { forSpawnedStdio: () => ({}) } })
  assert.equal(await model.complete({ model: 'm', system: '', prompt: '', effort: 'low' }), 'ok')
  assert.deepEqual(opened, [['m', 'low'], ['m', undefined], ['auto', undefined]])
  await assert.rejects(model.complete({ model: 'broken', system: '', prompt: '' }), /Not signed in/)
  await model.close()
})

test('the coaches carry the same host.mjs and model.mjs, and one version for both agents', () => {
  const read = path => readFileSync(join(root, 'plugins', path), 'utf8')
  for (const file of ['host.mjs', 'model.mjs']) {
    assert.equal(
      read(`ai-fluency-coach/copilot/ai-fluency-coach/${file}`),
      read(`english-coach/copilot/english-coach/${file}`),
    )
  }
  for (const name of ['ai-fluency-coach', 'english-coach']) {
    assert.equal(
      JSON.parse(read(`${name}/.claude-plugin/plugin.json`)).version,
      JSON.parse(read(`${name}/.github/plugin/plugin.json`)).version,
    )
  }
})
