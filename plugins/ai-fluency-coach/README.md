# ai-fluency-coach

![version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fmasanao-ohba%2Fskills%2Fmain%2Fplugins%2Fai-fluency-coach%2F.claude-plugin%2Fplugin.json&query=%24.version&label=version&color=blue)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](../../LICENSE)
![Claude Code](https://img.shields.io/badge/Claude%20Code-supported-d97757)

Coaches you, not the assistant. After each response Claude Code finishes, the coach reads the end
of the conversation and, when it sees something specific you could do differently next time,
opens a pane beside the conversation with one suggestion. Most responses get none.

It looks at four skills of working with AI: what you hand over (delegation), how you ask
(description), how you judge what comes back (discernment), and how you own the outcome
(diligence).

> [!WARNING]
> **Read this before installing.**
>
> - **It costs usage.** After every completed response in a session it makes one extra model
>   call (default model `sonnet`) that reads the last few messages of the conversation. Each
>   follow-up question you ask the coach is one more call. All of these count against your
>   Claude usage. The call runs while you read the response, so it adds no wait.
> - **It keeps excerpts of your conversation.** Every suggestion it gives is saved with a short
>   quote of your prompt in the plugin's own store file under your Claude Code configuration
>   directory, on this machine only. Nothing is sent anywhere except to the model call.
>
> **It does nothing until you accept this** by turning on its option `Accept the usage cost`.
> It never changes or blocks a prompt.

## Install

The plugin is a mod, a hooks module that runs inside Claude Code, so it needs a Claude Code
version that runs mods and does not run under other agents.

```bash
claude plugin marketplace add masanao-ohba/skills
claude plugin install ai-fluency-coach@masanao-ohba --config accept_cost=true
```

Inside a session, `/plugin install ai-fluency-coach --marketplace masanao-ohba/skills` installs it,
and `Accept the usage cost` is then turned on in `/config` under the plugin's name.

## What you will see

When the coach has something to say, its pane opens:

```
DESCRIPTION  result
 "   Fix the previous one.
 ✎   Name the file and the behaviour you want changed.

FOR EXAMPLE
 ★   In parser.ts, make parse() return null for an empty string.

ASK THE COACH
> How would I do that here?
```

- The heading is the skill, followed by the part of it the suggestion is about.
- `"` is what you wrote, `✎` the suggestion, `★` your message put the way it suggests (only when
  the suggestion is about wording).
- Earlier suggestions of the session are listed under the newest one.
- Type in the field at the foot of the pane to ask about the suggestion, or send
  `/ai-fluency-coach <question>`.

On a terminal narrower than the pane needs, a one-line notice appears instead, and
`/ai-fluency-coach` opens the pane.

## What it looks at

| Skill | Parts | Example of a suggestion |
| --- | --- | --- |
| Delegation | goal, capability, split | Decide what "done" means before asking for a refactor |
| Description | result, approach, behaviour | Say which file and which behaviour you want changed |
| Discernment | result, reasoning, behaviour | Say what is wrong with the output, not only that it is wrong |
| Diligence | verification, openness, choice | Run the tests before asking for the commit |

A suggestion is made only when the coach can point at something you wrote or plainly left out,
changing it would likely have made the exchange go better, and it has not already said so in
this session. It does not comment on your English, on the topic of your work, or on decisions
that are yours.

It reads the end of your own turns only: a subagent's response, an interrupted response and a
failed one are not read.

## Commands

| Command | What it does |
| --- | --- |
| `/ai-fluency-coach` | Opens the pane with the last suggestion |
| `/ai-fluency-coach <question>` | Asks the coach about the last suggestion |
| `/ai-fluency-coach off` / `on` | Turns the coach off or on for this session |
| `/ai-fluency-coach stats` | Counts the responses read and the suggestions given |

## Settings

| Setting | Default | What it changes |
| --- | --- | --- |
| `accept_cost` (Accept the usage cost) | off | Your consent. While it is off the coach reads nothing, bills nothing and shows one notice |
| `suggest_also_in` (Suggest also in) | empty | A language, such as `Japanese` or `Spanish`: the same suggestion is added in that language under the English. Empty: English only |
| `assess_model` (Model that reads the conversation) | `sonnet` | The model for the reading and for your follow-up questions |

## Using it from a folder

Without installing, for one session:

```bash
claude --plugin-dir /path/to/plugins/ai-fluency-coach
```

To load it in every session, name the folder in the `env` block of `~/.claude/settings.json`
(several folders are separated by `:`), and start a new session:

```json
{ "env": { "CLAUDE_CODE_PLUGIN_DIRS": "/path/to/plugins/ai-fluency-coach" } }
```

## Developing

```bash
claude plugin validate plugins/ai-fluency-coach
claude plugin test plugins/ai-fluency-coach
```

`hooks/register.tsx` is the whole plugin; `types/index.d.ts` declares the values it keeps for the
session; `hooks/register.test.tsx` holds its tests, which answer the model calls themselves and
call no model.

## Not done yet

- A way to look back over the saved suggestions. They are recorded, and nothing reads them yet.
- The pane has not been tried beside another plugin's pane, or outside a terminal.
- An icon.

## Credit

The four skills follow the AI Fluency Framework by Rick Dakan, Joseph Feller and Anthropic. The
descriptions and the coach's criteria here are written independently of the course text. This
plugin is not affiliated with or endorsed by the framework's authors.

## License

[MIT](../../LICENSE)
