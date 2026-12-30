// The Copilot CLI extension: joins the session and hands its prompts to the coach in session.mjs.
import { join } from 'node:path'

import * as sdk from '@microsoft/copilot-sdk'
import { joinSession } from '@microsoft/copilot-sdk/extension'

import { COMMAND } from '../../core/coach.mjs'
import { createLog, dataDirOf, isNoticeDue, isUnattended, readConfig } from './host.mjs'
import { createModel } from './model.mjs'
import { DEFAULTS, createCoach } from './session.mjs'

const dir = dataDirOf(COMMAND)
const model = createModel(sdk)
const isAttended = !isUnattended()
let session

const coach = createCoach({
  settings: () => readConfig(dir, DEFAULTS),
  complete: model.complete,
  events: () => session.getEvents(),
  say: text => session.log(text),
  log: createLog(dir),
  path: join(dir, 'config.json'),
})

const end = () => void model.close().finally(() => process.exit(0))
process.once('SIGTERM', end)
process.once('SIGINT', end)

session = await joinSession({
  commands: [
    {
      name: COMMAND,
      description:
        'Show the last English correction, or ask the coach about it: [on|off|stats|review|<question>]. Inside a message, after its first word, it asks for that message\'s check to be shown whatever it finds',
      handler: async ({ args }) => {
        await session.log(await coach.command(args))
      },
    },
  ],
  hooks: {
    handlers: {
      // A prompt written by a script (`copilot -p`) or for a subagent is not the person's English. Any
      // failure in here lets the prompt through as typed.
      onUserPromptSubmitted: async ({ agentId, prompt }) => {
        if (isAttended && !agentId) {
          return coach.onPrompt(prompt).catch(() => undefined)
        }
      },
    },
  },
})

if (isAttended && coach.isAccepted()) {
  // The first prompt then waits for its check only, not for the runtime to start.
  void model.warm()
}

if (isAttended && isNoticeDue(dir, coach.isAccepted())) {
  await session.log(coach.whyInactive(), { level: 'warning' })
}
