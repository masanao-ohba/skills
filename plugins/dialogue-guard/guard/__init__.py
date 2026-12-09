"""dialogue-guard. Each module depends only on modules listed above it.

  host           which agent CLI runs the guard: Claude Code or Copilot CLI
  files          where the guard keeps its files; JSON, the state lock, stored times
  events         events.jsonl: every record the guard logs
  settings       Settings: config.default.json overlaid with the user's config.json, checked
  stage          none / warn / lock, decided from a session's standing
  sessions       state.json: Session and its Standing (score, stage, lock, activity)
  transcript     Turn; a Claude Code transcript read into Turns
  copilot_transcript  a Copilot CLI session log read into Turns
  scoring        what happened -> a change of the score
  interruptions  the user's interruptions, each scored once
  bypass         when the hooks do nothing
  assessor       Evidence, and the isolated model's Reply to it (`claude -p` or `copilot -p`)
  verdict        whether the reply is believed: Assessment
  messages       everything the guard says to the user and to the agent
  hook_io        HookInput from stdin; the hook's answer on stdout
  inbox          messages dropped in inbox/, delivered with the next prompt
  stage_command  the user's on_stage_change command
  hooks          the Stop and UserPromptSubmit hooks, step by step
  cli            status / events / reset / config
"""
