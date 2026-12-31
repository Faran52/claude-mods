# claude-mods

Claude Code mods: hooks modules that check and shape what Claude does. Each folder is one plugin.

```
/plugin marketplace add Faran52/claude-mods
/plugin install guards --marketplace Faran52/claude-mods
```

`guards`, `check-gate` and `lanes` depend on `command-line`, which installs with them.

| Mod | What it does | Settings (env) |
| --- | --- | --- |
| `command-line` | Adds `$.commandLine`: the commands a shell line runs, read the way bash or PowerShell runs it (quotes, heredocs, `env`/`command`/`bash -c` wrappers, git's global options). | none |
| `guards` | Refuses `git stash`, `reset`, `--amend`, `--no-verify` (`commit -n` too) and whole-tree adds however they are spelled; commits whose message is not a `-F` file, or whose file has an attribution line; `core.bare true` and `fetch --update-head-ok`, which move a checked-out branch while its files stay behind; Sonnet agents unless the brief starts `Read-only QA:` or `Housekeeping:`. | `CLAUDE_CODE_SUBAGENT_MODEL` is read |
| `check-gate` | Holds a commit until the project check has passed on the current files; steps aside where git's own pre-commit hook runs that check. | `.claude/check-gate.json`: `{ "command": "...", "gate": "auto" \| "always" \| "never" }`; else `pnpm check` when package.json has a `check` script |
| `lanes` | For projects with `.claude/status/LEDGER.md`: an agent cap that holds for parallel starts, brief checks, no nested agents, the status folder kept to two files rewritten in place, long foreground runs for heavy commands, a one-day cache for Confluence pages, the ledger back after a compaction, and a band above the prompt. | `LANES_LABEL`, `LANES_AGENT`, `LANES_AGENT_CAP`, `LANES_SONNET_CAP`, `LANES_SONNET_TYPES`, `LANES_REPOS`, `LANES_BRIEF_TEMPLATE`, `LANES_CONFLUENCE_CACHE`, `LANES_HEAVY`, `LANES_NATIVE` (regex), `LANES_LOCK`, `LANES_WRAPPER` (script names) |
| `ci-band` | Shows the default branch's latest GitHub Actions runs and whether Actions is up on one line above the prompt, read at most every three minutes through `gh`. Shows nothing where `gh` finds no repository or runs. | `CI_BAND_WORKFLOWS`: the workflows to show, in order, as `ci,e2e`; else each one among the branch's last 30 runs |
| `context-ceiling` | Warns a subagent near its context ceiling, gives it a few wrap-up calls past it, then refuses; warns the main session at its handoff point and keeps it working. Projects that run the linteljs plugin get the same from it, so turn this one off there. | `CONTEXT_WARN_TOKENS`, `CONTEXT_CEILING_TOKENS`, `MAIN_CONTEXT_WARN_TOKENS`, `MAIN_CONTEXT_CEILING_TOKENS`, `CONTEXT_CEILING_BY_TYPE` (JSON of agent type to tokens, `"*"` for the rest) |
| `main-context` | Shows `[CTX nK/mK] [MODEL]` beside the prompt: the context the last response was answered over, then the point where auto-compaction runs (left out when it is off), coloured against the main session's limits. | as `context-ceiling` |
| `subagent-model` | Adds each subagent's model to its row. | none |
| `format-on-edit` | Runs the project's formatter on each file Claude edits or writes. | `FORMAT_ON_EDIT`: JSON list of `{ "match", "skip", "run" }`, globs on the project-relative path, `{file}` in `run` for the file |

## Generated files

`command-line/hooks/generated/` and `context-ceiling/hooks/generated/` are written from linteljs, their one source,
by `scripts/sync-command-line.sh`. Change them in linteljs, then run the script; `--check` fails when one differs.
CI runs that check on every push here, against linteljs's main branch, so push linteljs first.
