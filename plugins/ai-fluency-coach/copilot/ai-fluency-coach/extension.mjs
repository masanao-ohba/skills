// The Copilot CLI extension: joins the session and hands its events to the coach in session.mjs.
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
        "Show the coach's last suggestion on how you work with the assistant, or ask about it: [on|off|stats|<question>]",
      handler: async ({ args }) => {
        await session.log(await coach.command(args))
      },
    },
  ],
  hooks: {
    handlers: {
      // The end of the person's own turn is when the exchange can be read. An interrupted turn does not
      // get here. The reading runs after the hook has returned, so the response does not wait for it.
      onAgentStop: async ({ agentId, stopReason }) => {
        if (isAttended && !agentId && stopReason === 'end_turn') {
          setTimeout(() => void coach.assess(), 0)
        }
      },
    },
  },
})

if (isAttended && isNoticeDue(dir, coach.isAccepted())) {
  await session.log(coach.whyInactive(), { level: 'warning' })
}
