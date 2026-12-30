# english-coach

![version](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fmasanao-ohba%2Fskills%2Fmain%2Fplugins%2Fenglish-coach%2F.claude-plugin%2Fplugin.json&query=%24.version&label=version&color=blue)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](../../LICENSE)
![Claude Code | Copilot CLI](https://img.shields.io/badge/Claude%20Code%20%7C%20Copilot%20CLI-supported-d97757)

Turns the English prompts you send to Claude Code or GitHub Copilot CLI into English practice. Before
a prompt is sent, the coach fixes its grammar and word-level mistakes, sends the corrected text to the
agent, and explains each correction: in a pane beside the conversation under Claude Code, in the
conversation under Copilot CLI. With the corrections it may show a more natural version and another
way to say part of it, and you can ask it follow-up questions.

It is for anyone who writes to a coding agent in English as a second language. Explanations are in
simple English, and can be given in your own language as well.

> [!WARNING]
> **Read this before installing.**
>
> - **It costs usage and a little time.** Every English prompt you send waits for one model call
>   (`haiku`) before it goes out: a few seconds, 8 at most. That call reads your prompt and the
>   end of what you and the agent said just before it. When it finds something, a second call
>   (`sonnet`; `auto` under Copilot CLI) writes the explanation while the agent is already working,
>   from the same prompt and the same end of the conversation.
>   Each follow-up question is one more such call. All of these count against your Claude usage or
>   your Copilot AI credits.
> - **It changes what you send.** When it finds a mistake, the corrected text takes the place of
>   your prompt, under Claude Code also on screen and in your prompt history; under Copilot CLI the
>   screen keeps your wording and a line under it says what was sent. Your original wording is still
>   passed to the agent beside it, so a correction that changes your meaning can be caught.
> - **It keeps excerpts of your prompts.** The phrases it corrected, whether the corrected text
>   was sent, and under Claude Code how long each check took, are saved in a file under your Claude
>   Code or Copilot CLI configuration directory, on this machine only.
>
> **It does nothing until you accept this**: by turning on its option `Accept the usage cost` under
> Claude Code, by writing one setting under Copilot CLI. Once accepted it is on in every session,
> unless you turn the `On when a session starts` setting (`start_enabled`) off. `/english-coach off`
> turns it off for the session.

## Install

The coach runs under the CLI you install it in and uses that CLI's models. Installed in both, it
works in each on its own, with separate settings and records.

### Claude Code

Requires Claude Code 2.1.287 or later: under Claude Code the plugin is a mod, a hooks module that runs
inside it.

```bash
claude plugin marketplace add masanao-ohba/skills
claude plugin install english-coach@masanao-ohba --config accept_cost=true
```

Inside a session, `/plugin install english-coach --marketplace masanao-ohba/skills` installs it,
and `Accept the usage cost` is then turned on in `/config` under the plugin's name. To have the
explanations in your own language too, set `Explain also in` there, for example to `Spanish`.

### GitHub Copilot CLI

Tried with Copilot CLI 1.0.129 on macOS. Under Copilot CLI the coach is an extension, and extensions
are an experimental feature there: start the CLI once with `copilot --experimental` (it keeps the
setting).

```bash
copilot plugin marketplace add masanao-ohba/skills
copilot plugin install english-coach@masanao-ohba
```

Copilot CLI does not pass a plugin's options to it, so your consent is a setting you write
yourself, in `~/.copilot/english-coach/config.json`:

```json
{
  "accept_cost": true
}
```

Until that key is `true` the coach calls no model, and says once that it is inactive. When a
session starts, Copilot CLI asks whether to launch the extension; choose "Yes, and always allow" to
be asked once per directory.

To have the explanations in your own language too, add `"explain_also_in": "Spanish"`.

The coach's calls run in a Copilot process of its own, with none of your settings, tools or
instructions, so your sign-in must be one that such a process finds: the system keychain. A sign-in
that exists only as a token variable is not passed to an extension.

## What it does to a prompt

| You send | What the agent receives | The pane |
| --- | --- | --- |
| English with a grammar or usage mistake | The corrected text, with your original beside it | Opens and explains each correction |
| English with only a typo or a misheard word | The corrected text, with your original beside it | Does not open; `/english-coach` shows the fix |
| Correct English, however plain, informal or slangy | The prompt as written | Does not open |
| English with a phrase of another language in it | The prompt as written (mistakes in the English part are fixed) | Opens and gives natural English for the phrase |
| A slash command followed by English (`/ask I want to ...`) | The command as written: its arguments are never rewritten | Opens if the arguments have a mistake |
| English around a code block | The prompt as written: nothing in it is rewritten | Opens if the text outside the code has a mistake |
| Any prompt with `/english-coach` in it after its first word | The prompt without that name, corrected if a mistake was found | Always opens: the corrections, or `No mistakes found.` ([Asking for a check](#asking-for-a-check)) |
| A prompt mostly in a script other than the Latin alphabet (Japanese, Korean, Arabic, ...), a reply of fewer than four English words, or more than 4,000 characters (not counting code blocks) | The prompt as written | Nothing; no model call is made |

Copilot CLI has no pane beside the conversation: where the table says that the pane opens, the
explanation appears in the conversation instead, and the agent does not see it. A prompt that was
corrected always gets the line `sent as: ...`, also for a typo. Prompts of a `copilot -p` run, and those
autopilot writes itself, are left alone.

If the check fails, the prompt is sent as written. If it takes longer than 8 seconds, the prompt
is sent as written and the check goes on: its corrections appear in the pane when it ends, marked
`Sent as typed`. A correction that changes the length of the prompt by much is treated as a
rewrite and is not applied. When the check lists corrections but returns the text as written,
the listed corrections are put into the text one by one, except one that would delete a phrase.

A prompt written in another language that uses the Latin alphabet (Spanish, German, ...) cannot
be told from English without a model call: it is checked, and sent as written.

## What counts as a mistake

| Kind | Example | Fixed in the prompt | Opens the pane |
| --- | --- | --- | --- |
| Error: a real grammar or usage mistake | `the test are fail` | Yes | Yes |
| Slip: a typo, or a word speech recognition misheard | `teh`, `write` for `right` | Yes | No |
| Correct but stiff or wordy | `make it more quick` | No | No; a more natural version is suggested beside the corrections of the same prompt |
| Informal English, slang, regional spelling | `gonna`, `colour` | No | No |

A word that is grammatical but is not the word you meant (`interpret` for `interact`) is fixed
only when the conversation just before the prompt makes the intended word clear. The check reads
the end of the agent's last reply and of your last prompt for that, and leaves the word alone when in
doubt.

## Asking for a check

When the coach says nothing, you cannot tell whether your English was right, the check failed, or
the prompt was passed over. To be told, put the command's name anywhere in the message after its
first word, for example at the end:

```
Could you look into why the build fails on CI? /english-coach
```

- The name is taken out, and the rest is sent to the agent, corrected if a mistake was found.
- The result is always shown, whatever `Open the pane by itself on` (`show_on`) says. When nothing
  was found it reads `No mistakes found.`, with a more natural version and another way to say part
  of it when there is one.
- It works while the coach is off, and for a prompt the coach would pass over: a short reply, a
  long one, one mostly in another script. A prompt with a code block is still sent as written.
- A check that fails says so.
- It costs what any check costs: one call, and one more for the explanation.

A message that starts with `/english-coach` is the command (see [Commands](#commands)), not a
check. The name is not looked for in what follows another slash command.

## The pane (Claude Code)

```
CORRECTIONS (1)
Sent corrected (checked in 3.8 s)

1. error  article
 ✗   rest of ordinary
 ✓   rest of the ordinary
     Use "the" after "the rest of" when you mean a specific group.

MORE NATURAL
 ★   After testing it in this session, I'd like to keep evaluating it ...

ANOTHER WAY
 ·   keep evaluating
 ↔   carry on evaluating
     The phrasal verb "carry on" for "keep".

ASK THE COACH
>  Why is that wrong?
```

Every correction is listed and explained. With `Explain also in` set, each explanation is
followed by the same explanation in that language.

Two sections may follow the corrections, each only when there is something to say:

- `MORE NATURAL`: the whole prompt as a native speaker would put it, when the corrected text is
  right but reads stiff.
- `ANOTHER WAY`: one other way to say a part of the prompt with the same meaning. Usually it is a
  phrase and what could stand in its place, such as a phrasal verb for a single word; sometimes
  one sentence built differently (a question for a statement, another subject). One line under it
  says what is different.

Both are written with the end of the conversation before the prompt in view, neither is sent to
the agent, and both come with a correction: a prompt in which nothing was found gets neither,
unless you [asked for its check](#asking-for-a-check). In the terminal the reply field stays at the foot of the
pane and the rest scrolls; in the desktop app and VS Code the whole pane scrolls.

To ask a question about the last correction, do one of these:

- Click the pane or press `ctrl+x tab`, type, and press Enter. Esc returns to the prompt.
- Send `/english-coach`: the pane opens with the reply field ready.
- Send `/english-coach <question>`: the answer appears in the pane.

In a terminal narrower than 144 columns a pane that opens by itself is not drawn; a short notice
appears instead, and `/english-coach` opens the pane at any width.

## Looking back

`/english-coach review` reads the corrections recorded so far and says which mistakes keep coming
back: up to five patterns, each with its rule, your own corrections as examples and a tip for
noticing it, and which one to practise first. With `Explain also in` set, the rules and tips are
given in that language too.

- It reads the newest 400 corrections of the record on this machine: the corrected phrases and
  their kind, as they were kept. The record holds no whole prompt and none of the explanations,
  so it says nothing about style.
- It is one more model call (the model for explanations), made only when you ask.
- Under Claude Code the advice takes the pane until the next correction, or until you send
  `/english-coach`; under Copilot CLI it appears in the conversation.
- Claude Code and Copilot CLI keep separate records, and each looks back over its own.

## Commands

| Command | What it does |
| --- | --- |
| `/english-coach` | Shows the last correction (under Claude Code, opens the pane) |
| `/english-coach <question>` | Asks the coach about the last correction |
| `/english-coach off` | Turns the coach off until the session ends |
| `/english-coach on` | Turns it back on |
| `... /english-coach` inside a message, after its first word | [Asks for that message's check](#asking-for-a-check) to be shown, whatever it finds |
| `/english-coach review` | [Looks back](#looking-back) over the recorded corrections and says which mistakes keep coming back |
| `/english-coach stats` | Shows how many prompts were checked in this session, how long the checks took, and how many corrections have been recorded in all |

## Settings

A change takes effect at once.

### Claude Code

The settings are in the settings menu (`/config`), under the plugin's name.

| Setting | Default | What it changes |
| --- | --- | --- |
| Accept the usage cost (`accept_cost`) | off | Your consent. While it is off the coach checks nothing, bills nothing and shows one notice |
| On when a session starts | on | Off: a session starts with the coach off until you send `/english-coach on` |
| Explain also in | empty | A language, such as `Japanese` or `Spanish`: each explanation is given in English and in that language. Empty: English only |
| Open the pane by itself on | `one error` | `two errors`: one error gives a short notice instead of the pane. `never`: the pane opens only when you ask |
| Model for the check | `haiku` | The model a prompt waits for |
| Model for explanations | `sonnet` | The model that explains and answers follow-up questions |
| Longest wait for the check (seconds) | 8 | Past it, the prompt is sent as written and the corrections appear in the pane only |

### GitHub Copilot CLI

The settings are the keys of `~/.copilot/english-coach/config.json`. Write only the ones you change. A
file that is not valid JSON, or has an unknown key or a value of the wrong type, turns the coach off,
and `/english-coach` says why.

| Key | Default | What it changes |
| --- | --- | --- |
| `accept_cost` | `false` | Your consent |
| `start_enabled` | `true` | `false`: a session starts with the coach off until you send `/english-coach on` |
| `explain_also_in` | `""` | A language each explanation is also given in |
| `show_on` | `"one error"` | `"two errors"`: one error gives a one-line notice instead of the explanation. `"never"`: the explanation is shown only when you send `/english-coach` |
| `check_model` | `"claude-haiku-5.5"` | The model a prompt waits for |
| `explain_model` | `"auto"` | The model that explains and answers follow-up questions |
| `check_timeout_seconds` | `8` | Past it, the prompt is sent as written and the corrections are shown later |

A model your plan does not have is replaced by `auto`.

## Using it from a folder

Without installing, for one session:

```bash
claude --plugin-dir /path/to/plugins/english-coach
copilot --experimental --plugin-dir /path/to/plugins/english-coach
```

For every Claude Code session, name the folder in the `env` block of `~/.claude/settings.json`:

```json
{ "env": { "CLAUDE_CODE_PLUGIN_DIRS": "/path/to/plugins/english-coach" } }
```

## Developing

```bash
claude plugin validate plugins/english-coach
claude plugin test plugins/english-coach
node --test tests/coaches.test.mjs
```

| Path | What it is |
| --- | --- |
| `core/coach.mjs` | Which prompts are read, what the model is asked and how its answer is read; used under both CLIs |
| `hooks/register.tsx`, `types/index.d.ts` | The Claude Code mod and the values it keeps for the session |
| `copilot/english-coach/` | The Copilot CLI extension; its settings are in `session.mjs` |
| `.claude-plugin/plugin.json`, `.github/plugin/plugin.json` | The manifests of the two CLIs, with one version; the first declares the mod's settings |

The mod's tests are in `hooks/register.test.tsx`, the extension's in the repository's `tests/`. Both
answer the model calls themselves and call no model.

## Not done yet

- The pane and the reply field have been tried in a terminal only.
- An icon.

## License

[MIT](../../LICENSE)
