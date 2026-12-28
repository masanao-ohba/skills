// Asking a model one question outside the person's session. This file is the same in every coach of
// this repository.
//
// The call runs in a Copilot runtime of its own, started when it is first needed: no tools, plugins,
// instructions or MCP servers, the coach's rules as the whole system message, and a directory that is
// deleted when the session ends. The call costs only the tokens of the coach's own text and does not
// appear among the person's sessions.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Takes the place of a model the person's plan does not have.
const ANY_MODEL = 'auto'

const says = (error, pattern) => pattern.test(String(error?.message))

/** @param sdk  the Copilot SDK, which only an extension's process can import */
export const createModel = ({ CopilotClient, RuntimeConnection }) => {
  let starting = null
  let directory = null

  const start = async () => {
    directory ??= mkdtempSync(join(tmpdir(), 'coach-'))
    const client = new CopilotClient({
      mode: 'empty',
      runtime: RuntimeConnection.forSpawnedStdio({ baseDirectory: directory }),
    })
    await client.start()

    return client
  }

  const ready = () => {
    starting ??= start().catch(error => {
      starting = null
      throw error
    })

    return starting
  }

  const open = (client, { model, system, effort }) =>
    client.createSession({
      model,
      ...(effort === undefined ? {} : { inference: { reasoningEffort: effort } }),
      systemMessage: { mode: 'replace', content: system },
      tools: { availableTools: [] },
      workingDirectory: directory,
    })

  const discard = (client, session) =>
    void session
      .disconnect()
      .then(() => client.deleteSession(session.sessionId))
      .catch(() => undefined)

  // A session for the request, without what this model or this plan does not offer.
  const openFor = async (client, request) => {
    try {
      return await open(client, request)
    } catch (error) {
      if (request.effort !== undefined && says(error, /reasoning effort/i)) {
        return openFor(client, { ...request, effort: undefined })
      }

      if (request.model !== ANY_MODEL && says(error, /model .* is not available/i)) {
        return openFor(client, { ...request, model: ANY_MODEL })
      }

      throw error
    }
  }

  return {
    /**
     * Starts the runtime ahead of the first question and opens one session in it, which is what takes
     * long the first time. No model is called.
     */
    warm: async () => {
      try {
        const client = await ready()
        discard(client, await open(client, { model: ANY_MODEL, system: '' }))
      } catch {
        // The first question then starts it, or fails and says why.
      }
    },
    /**
     * The model's answer as text. Rejects when there is none.
     * @param request  { model, system, prompt, timeoutMs, effort? }
     */
    complete: async request => {
      const client = await ready()
      const session = await openFor(client, request)

      try {
        const reply = await session.sendAndWait({ prompt: request.prompt }, request.timeoutMs)

        return reply?.data.content ?? ''
      } finally {
        discard(client, session)
      }
    },
    /** Ends the runtime and deletes its directory. */
    close: async () => {
      const client = await starting?.catch(() => null)
      await client?.stop().catch(() => undefined)

      if (directory !== null) {
        rmSync(directory, { recursive: true, force: true })
      }
    },
  }
}
