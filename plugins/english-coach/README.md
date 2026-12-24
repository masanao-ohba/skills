# english-coach

Turns the English prompts you send to Claude Code into English practice. Before a prompt is
sent, the coach fixes its grammar and word-level mistakes, sends the corrected text to Claude, and
explains each correction in a pane beside the conversation, where you can ask follow-up questions.

It is written for a Japanese speaker: explanations are given in English and in Japanese.

> [!WARNING]
> **Read this before using it.**
>
> - **It costs usage and a little time.** Every English prompt you send waits for one model call
>   (`haiku`) before it goes out: a few seconds, 8 at most. When that call finds something, a
>   second call (`sonnet`) writes the explanation while Claude is already working. Each follow-up
>   question is one more `sonnet` call. All of these count against your Claude usage.
> - **It changes what you send.** When it finds a mistake, the corrected text takes the place of
>   your prompt, on screen and in your prompt history. Your original wording is still passed to
>   Claude beside it, so a correction that changes your meaning can be caught.
> - **It keeps excerpts of your prompts.** The phrases it corrected are saved in the plugin's own
>   store file under your Claude Code configuration directory, on this machine only.
>
> It is on in every session that loads it. `/english-coach off` turns it off for the session.

> [!NOTE]
> **Status: local prototype.** This plugin is not listed in the marketplace and is not published.
> It has no option to turn on before it acts, which a published plugin of this repository must
> have.

## What it does to a prompt

| You send | What Claude receives | The pane |
| --- | --- | --- |
| English with a grammar or usage mistake | The corrected text, with your original beside it | Opens and explains each correction |
| English with only a typo or a misheard word | The corrected text, with your original beside it | Does not open; `/english-coach` shows the fix |
| Correct English, however plain, informal or slangy | The prompt as written | Does not open |
| English with a Japanese phrase in it | The prompt as written (mistakes in the English part are fixed) | Opens and gives natural English for the phrase |
| A slash command followed by English (`/ask I want to ...`) | The command as written: its arguments are never rewritten | Opens if the arguments have a mistake |
| Japanese, a reply of fewer than four English words, more than 4,000 characters, or anything with a code block | The prompt as written | Nothing; no model call is made |

If the check fails or takes longer than 8 seconds, the prompt is sent as written. A correction
that changes the length of the prompt by much is treated as a rewrite and is not applied.

## What counts as a mistake

| Kind | Example | Fixed in the prompt | Opens the pane |
| --- | --- | --- | --- |
| Error: a real grammar or usage mistake | `the test are fail` | Yes | Yes |
| Slip: a typo, or a word speech recognition misheard | `teh`, `write` for `right` | Yes | No |
| Correct but stiff or wordy | `make it more quick` | No | No; a more natural version is suggested when the pane is open |
| Informal English, slang, regional spelling | `gonna`, `colour` | No | No |

The check sees one prompt and nothing of the conversation, so a word that is grammatical but is
not the word you meant (`interpret` for `interact`) usually passes.

## The pane

```
CORRECTIONS (1)
Sent corrected (checked in 3.8 s)

1. error  article
 ✗   rest of ordinary
 ✓   rest of the ordinary
     Use "the" after "the rest of" when you mean a specific group.
     特定のグループを指すときは "the rest of" の後に "the" をつけます。

MORE NATURAL
 ★   After testing it in this session, I'd like to keep evaluating it ...

ASK THE COACH
>  Why is that wrong?
```

Every correction is listed and explained. In the terminal the reply field stays at the foot of the
pane and the rest scrolls; in the desktop app and VS Code the whole pane scrolls.

To ask a question about the last correction, do one of these:

- Click the pane or press `ctrl+x tab`, type, and press Enter. Esc returns to the prompt.
- Send `/english-coach`: the pane opens with the reply field ready.
- Send `/english-coach <question>`: the answer appears in the pane.

In a terminal narrower than 144 columns a pane that opens by itself is not drawn; a short notice
appears instead, and `/english-coach` opens the pane at any width.

## Commands

| Command | What it does |
| --- | --- |
| `/english-coach` | Opens the pane on the last correction |
| `/english-coach <question>` | Asks the coach about the last correction |
| `/english-coach off` | Turns the coach off until the session ends |
| `/english-coach on` | Turns it back on |
| `/english-coach stats` | Shows how many prompts were checked in this session and how long the checks took |

## Using it locally

Requires Claude Code 2.1.287 or later. The plugin is a mod: a hooks module that runs inside
Claude Code.

For one session:

```bash
claude --plugin-dir /path/to/english-coach
```

For every session, name the folder in the `env` block of `~/.claude/settings.json`:

```json
{
  "env": {
    "CLAUDE_CODE_PLUGIN_DIRS": "/path/to/english-coach"
  }
}
```

## Developing

```bash
claude plugin validate plugins/english-coach
claude plugin test plugins/english-coach
```

`hooks/register.tsx` is the whole plugin; `types/index.d.ts` declares the values it keeps for the
session; `hooks/register.test.tsx` holds its tests, which answer the model calls themselves and
call no model.

## Not done yet

- A way to look back over the saved corrections. They are recorded, and nothing reads them yet.
- An option that must be turned on before the plugin acts, and an option for the language of the
  explanations. Both are needed before this can be published here.
- The pane and the reply field have been tried in a terminal only.
