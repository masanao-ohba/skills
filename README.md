# skills

[![License: MIT](https://img.shields.io/badge/license-MIT-green)](./LICENSE)
[![Claude Code plugins](https://img.shields.io/badge/Claude%20Code-plugin%20marketplace-d97757)](https://code.claude.com/docs/en/plugins)
[![skills.sh](https://img.shields.io/badge/skills.sh-compatible-black)](https://skills.sh)
![dialogue](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fmasanao-ohba%2Fskills%2Fmain%2Fskills%2Fdialogue%2F.claude-plugin%2Fplugin.json&query=%24.version&label=dialogue&color=blue)
![dialogue-guard](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fmasanao-ohba%2Fskills%2Fmain%2Fplugins%2Fdialogue-guard%2F.claude-plugin%2Fplugin.json&query=%24.version&label=dialogue--guard&color=blue)
![english-coach](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fmasanao-ohba%2Fskills%2Fmain%2Fplugins%2Fenglish-coach%2F.claude-plugin%2Fplugin.json&query=%24.version&label=english--coach&color=blue)
![ai-fluency-coach](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fmasanao-ohba%2Fskills%2Fmain%2Fplugins%2Fai-fluency-coach%2F.claude-plugin%2Fplugin.json&query=%24.version&label=fluency--coach&color=blue)

Plugins for [Claude Code](https://code.claude.com) that make the conversation between a coding agent
and its user go better: the agent works out what you are actually after, and hands you a
decision in a form you can make on the spot. An optional guard stops a session that keeps going
in circles, and two optional coaches work on your side of the conversation: one corrects the
English of your prompts, the other suggests how to work with the agent.

Each purpose is a separate plugin, so installing one never brings in another.

| Plugin | What you get |
|---|---|
| [`dialogue`](#dialogue) | Two skills, `align` and `ask`, that shape how the agent replies and how it asks you to decide. Works in any agent that reads skills. |
| [`dialogue-guard`](#dialogue-guard) | Hooks that assess every completed response and lock a session that keeps failing to make progress. **Costs usage and can block prompts.** Claude Code and GitHub Copilot CLI. |
| [`english-coach`](#english-coach) | A coach that corrects the English of each prompt before it is sent and explains the corrections. **Costs usage and changes what you send.** Claude Code and GitHub Copilot CLI. |
| [`ai-fluency-coach`](#ai-fluency-coach) | A coach that reads each finished exchange and, when it sees something you could do differently, shows one suggestion. **Costs usage.** Claude Code and GitHub Copilot CLI. |

## Quick start

```bash
claude plugin marketplace add masanao-ohba/skills
claude plugin install dialogue@masanao-ohba
```

Inside a session the same two steps are `/plugin marketplace add masanao-ohba/skills` and
`/plugin install dialogue@masanao-ohba`. The skills are then available as `dialogue:align` and
`dialogue:ask`; the agent loads them on its own when they apply, and you can invoke either by
hand.

## dialogue

| Skill | What it changes |
|---|---|
| [`align`](./skills/dialogue/align/SKILL.md) | The agent grasps what you are after before it answers, keeps every element of its reply traceable to your words or the materials, and moves the work toward your goal together with you. It applies when a request could be read in more than one way, when you only point something out or ask a question, and when a reply would add a term, a premise or an idea you did not supply. |
| [`ask`](./skills/dialogue/ask/SKILL.md) | When the agent needs you to judge, decide, confirm or approve something, it hands you one decision you can make on the spot: it asks only when the question is ready, puts what you need on the screen, writes options you can tell apart, and reads your answer for what it says. |

<details>
<summary><b>Other agents (Codex, Copilot CLI, …) through skills.sh</b></summary>

```bash
npx skills@latest add masanao-ohba/skills --skill align --skill ask
```

This copies the skills into your project as files you own. To update, run
`npx skills@latest update`. skills.sh carries skills only, so `dialogue-guard` and the two coaches are
not available this way; under Copilot CLI they install as plugins, see their sections below.

Pick one route. Installing through both Claude Code and skills.sh gives you every skill twice.

</details>

<details>
<summary><b>Updating and removing</b></summary>

To update, run `/plugin marketplace update masanao-ohba` and then `/reload-plugins` (or start a
new session). Automatic updates are off by default for a marketplace you add yourself; you can
turn them on for this one in `/plugin` under **Marketplaces**.

To remove, run `claude plugin uninstall dialogue`.

</details>

## dialogue-guard

> [!WARNING]
> This plugin **costs usage** (one extra `claude -p` or `copilot -p` call after every completed
> response), **can block you** (a session that keeps failing is locked for 20
> minutes) and **keeps short excerpts of your conversation** in a local log. It does nothing
> until you turn on its one option. Read [its README](./plugins/dialogue-guard/README.md) first.

An independent assessor judges whether each completed response moved your task forward. When
the same unresolved problem keeps recurring, the guard first warns you and the agent, then
locks the session so that you stop spending time and tokens on a loop. It runs under Claude Code
and under GitHub Copilot CLI, on macOS or Linux, and has the CLI it runs under do the judging.

```bash
claude plugin install dialogue-guard@masanao-ohba --config accept_cost_and_lock=true
```

Under Copilot CLI, `copilot plugin marketplace add masanao-ohba/skills` and
`copilot plugin install dialogue-guard@masanao-ohba`, then accept the cost and the locks in
`~/.copilot/dialogue-guard/config.json` as [its README](./plugins/dialogue-guard/README.md)
describes.

It is never installed along with `dialogue`; it is always this separate, deliberate step.

## english-coach

> [!WARNING]
> This plugin **costs usage** (one model call before every English prompt is sent, which the
> prompt waits for, and one more to explain what it corrected), **changes what you send** (the
> corrected text takes the place of your prompt) and **keeps the phrases it corrected** in a
> local file. It does nothing until you accept the cost in its settings. Read
> [its README](./plugins/english-coach/README.md) first.

For anyone who writes to a coding agent in English as a second language. Grammar and word-level
mistakes in a prompt are fixed before the agent reads it, and each correction is explained, in English
and optionally in your own language, in a pane beside the conversation (Claude Code) or in the
conversation (Copilot CLI). The coach answers follow-up questions. Correct English is left alone, however plain or informal.

```bash
claude plugin install english-coach@masanao-ohba --config accept_cost=true
```

Under Copilot CLI, `copilot plugin marketplace add masanao-ohba/skills` and
`copilot plugin install english-coach@masanao-ohba`, then accept the cost in
`~/.copilot/english-coach/config.json` as [its README](./plugins/english-coach/README.md) describes.

## ai-fluency-coach

> [!WARNING]
> This plugin **costs usage** (one extra model call after every completed response) and **keeps
> short quotes of your prompts** in a local file. It does nothing until you accept the cost in its
> settings. Read [its README](./plugins/ai-fluency-coach/README.md) first.

Coaches you, not the agent. After each response it reads the end of the conversation and, when
it can point at something specific you could do differently next time, shows one
suggestion on what you hand over, how you ask, how you judge what comes back, or how you own
the outcome. Most responses get none. It never changes or blocks a prompt.

```bash
claude plugin install ai-fluency-coach@masanao-ohba --config accept_cost=true
```

Under Copilot CLI, `copilot plugin marketplace add masanao-ohba/skills` and
`copilot plugin install ai-fluency-coach@masanao-ohba`, then accept the cost in
`~/.copilot/ai-fluency-coach/config.json` as [its README](./plugins/ai-fluency-coach/README.md) describes.

## Which agent runs what

| | Claude Code | GitHub Copilot CLI | Codex CLI, Gemini CLI |
|---|---|---|---|
| `dialogue` | Plugin | Through skills.sh | Through skills.sh |
| `dialogue-guard` | Hooks | Hooks | No |
| `english-coach` | Mod; explains in a side pane | Extension (experimental there); explains in the conversation | No: their prompt hooks can add to a prompt but not replace it |
| `ai-fluency-coach` | Mod; suggests in a side pane | Extension (experimental there); suggests in the conversation | Not yet |

## Repository layout

<details>
<summary>Where things are</summary>

```
.claude-plugin/marketplace.json              the plugins this repository offers
skills/<plugin>/.claude-plugin/plugin.json   what that skills plugin ships
skills/<plugin>/<skill>/SKILL.md             one skill
plugins/<plugin>/                            a plugin that is not a set of skills (hooks, a mod)
plugins/<plugin>/hooks/*.test.tsx            a mod's tests, read there by `claude plugin test`
plugins/<plugin>/.github/plugin/plugin.json  its manifest for Copilot CLI, where that one differs
plugins/<plugin>/copilot/                    its Copilot CLI extension
tests/                                       tests of the other code: hooks, extensions; not shipped
```

The rules the repository keeps to are in [CLAUDE.md](./CLAUDE.md).

</details>

## License

[MIT](./LICENSE)
