# skills

[![License: MIT](https://img.shields.io/badge/license-MIT-green)](./LICENSE)
[![Claude Code plugins](https://img.shields.io/badge/Claude%20Code-plugin%20marketplace-d97757)](https://code.claude.com/docs/en/plugins)
[![skills.sh](https://img.shields.io/badge/skills.sh-compatible-black)](https://skills.sh)
![dialogue](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fmasanao-ohba%2Fskills%2Fmain%2Fskills%2Fdialogue%2F.claude-plugin%2Fplugin.json&query=%24.version&label=dialogue&color=blue)

Plugins for [Claude Code](https://code.claude.com) that make the conversation between a coding agent
and its user go better: the agent works out what you are actually after, and hands you a
decision in a form you can make on the spot.

Each purpose is a separate plugin, so installing one never brings in another.

| Plugin | What you get |
|---|---|
| [`dialogue`](#dialogue) | Two skills, `align` and `ask`, that shape how the agent replies and how it asks you to decide. Works in any agent that reads skills. |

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
`npx skills@latest update`.

Pick one route. Installing through both Claude Code and skills.sh gives you every skill twice.

</details>

<details>
<summary><b>Updating and removing</b></summary>

To update, run `/plugin marketplace update masanao-ohba` and then `/reload-plugins` (or start a
new session). Automatic updates are off by default for a marketplace you add yourself; you can
turn them on for this one in `/plugin` under **Marketplaces**.

To remove, run `claude plugin uninstall dialogue`.

</details>

## Repository layout

<details>
<summary>Where things are</summary>

```
.claude-plugin/marketplace.json              the plugins this repository offers
skills/<plugin>/.claude-plugin/plugin.json   what that skills plugin ships
skills/<plugin>/<skill>/SKILL.md             one skill
```

The rules the repository keeps to are in [CLAUDE.md](./CLAUDE.md).

</details>

## License

[MIT](./LICENSE)
