// What a coach needs from the machine under Copilot CLI: its settings file, its record, and whether a
// person is at the session. This file is the same in every coach of this repository: a plugin can only
// use files of its own.
import { execFileSync } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const LOG_MAX = 1000

/** Where a coach keeps its files: <Copilot CLI's configuration directory>/<name>. */
export const dataDirOf = name =>
  join(process.env.COPILOT_HOME || join(homedir(), '.copilot'), name)

/**
 * The person's config.json laid over the defaults, and what is wrong with it. A file with a problem
 * counts as no consent, so a coach never runs on settings it had to guess.
 */
export const readConfig = (dir, defaults) => {
  const path = join(dir, 'config.json')

  if (!existsSync(path)) {
    return { config: defaults, problem: null }
  }

  try {
    const written = JSON.parse(readFileSync(path, 'utf8'))

    if (typeof written !== 'object' || written === null || Array.isArray(written)) {
      throw new Error('it is not a JSON object')
    }

    for (const [key, value] of Object.entries(written)) {
      if (!Object.hasOwn(defaults, key)) {
        throw new Error(`"${key}" is not a setting`)
      }

      if (typeof value !== typeof defaults[key]) {
        throw new Error(`"${key}" must be a ${typeof defaults[key]}`)
      }
    }

    return { config: { ...defaults, ...written }, problem: null }
  } catch (error) {
    return { config: defaults, problem: `${path}: ${error.message}` }
  }
}

/** The record on this machine: one JSON object a line, the newest last. */
export const createLog = dir => {
  const path = join(dir, 'log.jsonl')
  const lines = () => {
    try {
      return readFileSync(path, 'utf8').split('\n').filter(line => line !== '')
    } catch {
      return []
    }
  }

  return {
    count: () => lines().length,
    // What was kept, oldest first; a line that cannot be read is left out.
    entries: () =>
      lines().flatMap(line => {
        try {
          return [JSON.parse(line)]
        } catch {
          return []
        }
      }),
    add: entry => {
      try {
        mkdirSync(dir, { recursive: true })
        appendFileSync(path, `${JSON.stringify(entry)}\n`, { mode: 0o600 })
        const held = lines()

        if (held.length > LOG_MAX) {
          const next = `${path}.${process.pid}`
          writeFileSync(next, `${held.slice(-LOG_MAX).join('\n')}\n`, { mode: 0o600 })
          renameSync(next, path)
        }
      } catch {
        // The record is a convenience: a file that cannot be written loses one entry.
      }
    },
  }
}

/** Whether the notice that the coach is inactive is due: once, and again after a time it was active. */
export const isNoticeDue = (dir, isAccepted) => {
  const mark = join(dir, 'inactive-noticed')

  try {
    if (isAccepted) {
      rmSync(mark, { force: true })

      return false
    }

    if (existsSync(mark)) {
      return false
    }

    mkdirSync(dir, { recursive: true })
    writeFileSync(mark, '')

    return true
  } catch {
    return false
  }
}

/** Whether a command line starts Copilot CLI for one prompt (`copilot -p ...`), with nobody to read a coach. */
export const isPromptRun = commandLine =>
  /\s(-p|--prompt)(\s|=|$)/.test(commandLine)

/** The same for this session. The SDK does not say it, so the CLI's own command line is asked. */
export const isUnattended = () => {
  try {
    return isPromptRun(
      execFileSync('ps', ['-ww', '-o', 'args=', '-p', String(process.ppid)], {
        encoding: 'utf8',
        timeout: 2000,
      }),
    )
  } catch {
    return false
  }
}

/** Text shown as it is: Copilot CLI reads what an extension shows as markdown. */
export const plain = text => text.replace(/[\\`*_[\]<>#~|]/g, '\\$&')

// Prompts Copilot CLI writes itself also reach an extension's prompt hook and the conversation.
const AUTOPILOT = 'You have not yet marked the task as complete using the task_complete tool.'
const SKILL = 'The user explicitly invoked the "/'

/**
 * What the person typed in a prompt as the prompt hook gets it. `isOwn` is false when the text is not
 * the person's as it stands: a skill arrives as its instructions, with what was typed after its name at
 * the end, and an autopilot continuation holds nothing of theirs.
 */
export const typedIn = prompt => {
  if (prompt.startsWith(AUTOPILOT)) {
    return { text: '', isOwn: false }
  }

  if (prompt.startsWith(SKILL)) {
    const end = prompt.lastIndexOf('\n</skill-context>')
    const mark = '\nARGUMENTS: '
    const start = prompt.lastIndexOf(mark, end)

    return {
      text: end < 0 || start < 0 ? '' : prompt.slice(start + mark.length, end).trim(),
      isOwn: false,
    }
  }

  return { text: prompt, isOwn: true }
}

const isRoot = event => event.agentId === undefined || event.agentId === null

/**
 * The session's events as the messages of the conversation, oldest first. Left out: what a subagent
 * said or was told, and what Copilot CLI put in itself (memories, autopilot continuations), which
 * carries a `source`. `isTyped` says whether the last prompt was the person's.
 */
export const conversationIn = events => {
  const rows = []
  let isTyped = false

  for (const event of events) {
    const data = event.data ?? {}

    if (!isRoot(event)) {
      continue
    }

    if (event.type === 'user.message' && data.source !== 'memory') {
      isTyped = !data.source

      if (isTyped) {
        rows.push({ role: 'user', text: String(data.content ?? ''), tools: 0 })
      }
    } else if (event.type === 'assistant.message' && !data.parentToolCallId) {
      rows.push({
        role: 'assistant',
        text: String(data.content ?? ''),
        tools: data.toolRequests?.length ?? 0,
      })
    }
  }

  return { rows, isTyped }
}
