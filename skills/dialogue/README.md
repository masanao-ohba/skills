# dialogue

Two skills that make the conversation between an agent and its user go better: the agent works
out what you are actually after before it answers, and when it needs you to decide something, it
hands you one decision in a form you can make on the spot.

| Skill | What it changes |
|---|---|
| [`align`](./align/SKILL.md) | The agent grasps what you are after before it answers, keeps every element of its reply traceable to your words or the materials, and moves the work toward your goal together with you. It applies when a request could be read in more than one way, when you only point something out or ask a question, and when a reply would add a term, a premise or an idea you did not supply. |
| [`ask`](./ask/SKILL.md) | When the agent needs you to judge, decide, confirm or approve something, it hands you one decision you can make on the spot: it asks only when the question is ready, puts what you need on the screen, writes options you can tell apart, and reads your answer for what it says. |

The agent loads each skill on its own when it applies, and you can invoke either by hand as
`dialogue:align` or `dialogue:ask`.

## What the plugin contains

Only these two skills, which are written instructions for the agent. The plugin has no hooks, no
MCP servers and no scripts: it runs nothing, sends nothing anywhere and costs no usage beyond the
agent reading the skill text when it applies.

## Install

```bash
claude plugin marketplace add masanao-ohba/skills
claude plugin install dialogue@masanao-ohba
```

Other agents that read skills (Codex, GitHub Copilot CLI, …) can take the same two skills
through [skills.sh](https://skills.sh):

```bash
npx skills@latest add masanao-ohba/skills --skill align --skill ask
```

Pick one route. Installing through both gives you every skill twice.

## License

[MIT](../../LICENSE)
