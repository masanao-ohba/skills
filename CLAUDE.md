# CLAUDE.md

This repository is public. It publishes general-purpose agent skills and hooks as Claude Code
plugins, one plugin per purpose, and the skills are also installable one at a time through
skills.sh.

## Layout

- `.claude-plugin/marketplace.json` lists the plugins. It is the only file in the root
  `.claude-plugin/`.
- Each plugin is one directory with its own `.claude-plugin/plugin.json`; the marketplace
  entry's `source` points at that directory. A plugin of skills is `skills/<plugin>/`; a plugin
  of anything else (hooks) is `plugins/<plugin>/`.
- A plugin whose Copilot CLI side is an extension has a second manifest,
  `.github/plugin/plugin.json`, with the same version. Code both agents use is in `core/`.
- Each skill is `skills/<plugin>/<skill>/SKILL.md`.
- `tests/` holds the tests of plugins that have code. It is outside every plugin directory, so it
  does not reach a user. A mod (a plugin whose `hooks/hooks.json` names a hooks module) is the
  exception: `claude plugin test` reads its tests from the plugin's own `hooks/*.test.tsx`.

## Rules

- **Every shipped skill has an entry in its plugin's `plugin.json`.** The `skills` array there
  is what ships; a skill directory that is not listed is not loaded. A directory under `skills/`
  that has no entry in `marketplace.json` does not ship at all.
- **No `plugin.json` in the root `.claude-plugin/`, and no `skills` or other component fields in
  a marketplace entry.** Either one makes plugins that share a directory fail to load, and
  `claude plugin validate --strict` does not catch it.
- **A plugin uses only files inside its own directory.** Only that directory reaches the user.
- **A plugin with hooks is a directory of its own** under `plugins/`, never part of a skills
  plugin: whoever installs a skill must not receive a hook.
- **A plugin that costs usage or can block the user says so first, and waits for consent**: the
  warning is in its marketplace and `plugin.json` descriptions and at the top of its README, and
  the plugin declares a `userConfig` option that the user must turn on before it does anything.
  Under a host that does not pass that option to the plugin (GitHub Copilot CLI), a setting the
  user must write themselves takes its place, and the plugin does nothing until it is written.
- **Shipped skills are real files, not symlinks.** Codex drops symlinks on install.
- **Everything is in English**: skills, manifests, documentation, commit messages, and any
  message a shipped component shows its user. The expected user reads English.
- **Nothing organization-specific**: no real workspace, team or channel IDs, project keys,
  internal repository names, domains, account addresses or private paths.

## Checks before committing a manifest change

```bash
claude plugin validate . --strict
claude plugin validate ./skills/<plugin> --strict     # or ./plugins/<plugin>
```

After a change to a plugin's code, run its tests (standard library only):

```bash
python3 -m unittest discover tests
node --test tests/coaches.test.mjs
```

For a mod, run its own checks instead:

```bash
claude plugin validate ./plugins/<plugin>
claude plugin test ./plugins/<plugin>
```

Validation does not prove a plugin loads. After a structural change, install the plugin and read
`claude plugin details <plugin>` and the `Status` line of `claude plugin list`.
