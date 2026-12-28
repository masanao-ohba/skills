# ai-fluency-coach

![version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fmasanao-ohba%2Fskills%2Fmain%2Fplugins%2Fai-fluency-coach%2F.claude-plugin%2Fplugin.json&query=%24.version&label=version&color=blue)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](../../LICENSE)
![Claude Code | Copilot CLI](https://img.shields.io/badge/Claude%20Code%20%7C%20Copilot%20CLI-supported-d97757)

Coaches you, not the assistant. After each response Claude Code or GitHub Copilot CLI finishes, the
coach reads the end of the conversation and, when it sees something specific you could do differently
next time, shows one suggestion: in a pane beside the conversation under Claude Code, under the
response under Copilot CLI. Most responses get none.

It looks at four skills of working with AI: what you hand over (delegation), how you ask
(description), how you judge what comes back (discernment), and how you own the outcome
(diligence).

> [!WARNING]
> **Read this before installing.**
>
> - **It costs usage.** After every completed response in a session it makes one extra model
>   call (default model `sonnet` under Claude Code, `auto` under Copilot CLI) that reads the last few
>   messages of the conversation. Each follow-up question you ask the coach is one more call. All of
>   these count against your Claude usage or your Copilot AI credits. The call runs while you read the
>   response, so it adds no wait.
> - **It keeps excerpts of your conversation.** Every suggestion it gives is saved with a short
>   quote of your prompt in a file under your Claude Code or Copilot CLI configuration directory, on
>   this machine only. Nothing is sent anywhere except to the model call.
>
> **It does nothing until you accept this**: by turning on its option `Accept the usage cost` under
> Claude Code, by writing one setting under Copilot CLI.
> It never changes or blocks a prompt.

## Install

The coach runs under the CLI you install it in and uses that CLI's models. Installed in both, it
works in each on its own, with separate settings and records.

### Claude Code

Under Claude Code the plugin is a mod, a hooks module that runs inside it, so it needs a version that
runs mods.

```bash
claude plugin marketplace add masanao-ohba/skills
claude plugin install ai-fluency-coach@masanao-ohba --config accept_cost=true
```

Inside a session, `/plugin install ai-fluency-coach --marketplace masanao-ohba/skills` installs it,
and `Accept the usage cost` is then turned on in `/config` under the plugin's name.

### GitHub Copilot CLI

Tried with Copilot CLI 1.0.129 on macOS. Under Copilot CLI the coach is an extension, and extensions
are an experimental feature there: start the CLI once with `copilot --experimental` (it keeps the
setting).

```bash
copilot plugin marketplace add masanao-ohba/skills
copilot plugin install ai-fluency-coach@masanao-ohba
```

Copilot CLI does not pass a plugin's options to it, so your consent is a setting you write
yourself, in `~/.copilot/ai-fluency-coach/config.json`:

```json
{
  "accept_cost": true
}
```

Until that key is `true` the coach calls no model, and says once that it is inactive. When a
session starts, Copilot CLI asks whether to launch the extension; choose "Yes, and always allow" to
be asked once per directory.

The coach's calls run in a Copilot process of its own, with none of your settings, tools or
instructions, so your sign-in must be one that such a process finds: the system keychain. A sign-in
that exists only as a token variable is not passed to an extension.

## What you will see

When the coach has something to say, its pane opens (Claude Code):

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

Copilot CLI has no such pane. There the same suggestion appears in the conversation, under the
response it is about; the agent does not see it. You ask with `/ai-fluency-coach <question>`, and the
answer appears in the same place.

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
failed one are not read. Under Copilot CLI a `copilot -p` run and a turn that autopilot continued by
itself are not read either.

## Commands

| Command | What it does |
| --- | --- |
| `/ai-fluency-coach` | Shows the last suggestion (under Claude Code, opens the pane) |
| `/ai-fluency-coach <question>` | Asks the coach about the last suggestion |
| `/ai-fluency-coach off` / `on` | Turns the coach off or on for this session |
| `/ai-fluency-coach stats` | Counts the responses read and the suggestions given |

## Settings

Under Claude Code they are in `/config`, under the plugin's name. Under Copilot CLI they are the keys
of `~/.copilot/ai-fluency-coach/config.json`: write only the ones you change. A change takes effect at
once. A file that is not valid JSON, or has an unknown key or a value of the wrong type, turns the
coach off, and `/ai-fluency-coach` says why.

| Setting | Default | What it changes |
| --- | --- | --- |
| `accept_cost` (Accept the usage cost) | off | Your consent. While it is off the coach reads nothing, bills nothing and shows one notice |
| `suggest_also_in` (Suggest also in) | empty | A language, such as `Japanese` or `Spanish`: the same suggestion is added in that language under the English. Empty: English only |
| `assess_model` (Model that reads the conversation) | `sonnet`; `auto` under Copilot CLI | The model for the reading and for your follow-up questions |

Under Copilot CLI a model your plan does not have is replaced by `auto`.

## Using it from a folder

Without installing, for one session:

```bash
claude --plugin-dir /path/to/plugins/ai-fluency-coach
copilot --experimental --plugin-dir /path/to/plugins/ai-fluency-coach
```

To load it in every Claude Code session, name the folder in the `env` block of `~/.claude/settings.json`
(several folders are separated by `:`), and start a new session:

```json
{ "env": { "CLAUDE_CODE_PLUGIN_DIRS": "/path/to/plugins/ai-fluency-coach" } }
```

## Developing

```bash
claude plugin validate plugins/ai-fluency-coach
claude plugin test plugins/ai-fluency-coach
node --test tests/coaches.test.mjs
```

| Path | What it is |
| --- | --- |
| `core/coach.mjs` | What the coach asks the model and how it reads the answer; used under both CLIs |
| `hooks/register.tsx`, `types/index.d.ts` | The Claude Code mod and the values it keeps for the session |
| `copilot/ai-fluency-coach/` | The Copilot CLI extension |
| `.claude-plugin/plugin.json`, `.github/plugin/plugin.json` | The manifests of the two CLIs, with one version |

The mod's tests are in `hooks/register.test.tsx`, the extension's in the repository's `tests/`. Both
answer the model calls themselves and call no model.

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
