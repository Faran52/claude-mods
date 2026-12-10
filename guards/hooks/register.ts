import type { EngineInterface as Engine, Register } from 'claude-code'

type GitCommand = NonNullable<Awaited<ReturnType<Engine['commandLine']['git']>>>[number]

// A guard that fails must refuse, not step aside: the engine skips a failed hook and lets the call through.
const FAILED = 'the guard failed, so the call is refused rather than let through unchecked. Run `claude --debug` for why.'

const FILE_ONLY =
  'write the commit message to a file and commit with `-F <file>`: an inline message cannot be checked for attribution lines.'
const STDIN = 'commit with `-F <file>`, not from standard input: a message on stdin cannot be checked for attribution lines.'
const ATTRIBUTION_LINE =
  'the commit message has an attribution line (Co-Authored-By, "Generated with", a Claude link). Remove it; commits carry no attribution.'
const SONNET =
  'Sonnet agents take no code, tests, docs or Notion work. Do it in the main session, or start the brief with "Read-only QA:" (a sweep that edits nothing and writes findings to a local file) or "Housekeeping:" (machine cleanup outside any repo).'

const CHECKOUT_BEHIND =
  'that lets a branch move while its checkout keeps the old files (`core.bare true`, `fetch --update-head-ok`). Move a checked-out branch inside its checkout: `git merge --ff-only <branch>`.'

const ATTRIBUTION = /co-authored-by|claude-session|claude\.ai\/code|generated with/i
const READ_ONLY_TYPES = new Set(['claude-code-guide', 'Explore', 'Plan', 'statusline-setup', 'web-fetch'])
const READ_ONLY_BRIEF = /^(?:Read-only QA|Housekeeping):/
const CACHE_MS = 60_000

const cache = new Map<string, { at: number; value: unknown }>()

const cached = async <T>($: Engine, key: string, load: () => Promise<T>): Promise<T> => {
  const now = await $.clock.now()
  const hit = cache.get(key)
  if (hit !== undefined && now - hit.at < CACHE_MS) return hit.value as T
  const value = await load()
  cache.set(key, { at: now, value })
  return value
}

const readOr = async ($: Engine, path: string) => {
  try {
    return await $.fs.read(path)
  } catch {
    return undefined
  }
}

// A project whose own git safety hook (linteljs's) already refuses stash, reset, --amend, --no-verify and a
// whole-tree add: those rules step aside there; the commit-message rules still apply.
const LINTELJS_GUARDS = /"linteljs@[^"]*"\s*:\s*true|"command"\s*:\s*"[^"]*gitSafetyGuardHook/

const projectGuardsGit = ($: Engine, root: string) =>
  cached($, `project-guard:${root}`, async () => {
    const settings = await readOr($, `${root}/.claude/settings.json`)
    // linteljs runs the same git rules, from its plugin or from a settings hook that starts its script.
    return settings !== undefined && LINTELJS_GUARDS.test(settings)
  })

const join = (base: string, path: string) => (path.startsWith('/') ? path : `${base}/${path}`)

const optionsOf = (args: string[]) => (args.includes('--') ? args.slice(0, args.indexOf('--')) : args)

// The -F file a commit names, `-` for stdin, or undefined when it names none.
const messageFile = (args: string[]) => {
  const options = optionsOf(args)
  for (const [index, arg] of options.entries()) {
    if (arg === '-F' || arg === '--file') return options[index + 1] ?? '-'
    if (arg.startsWith('--file=')) return arg.slice('--file='.length)
    if (!/^-[^-]/.test(arg)) continue
    // In a short cluster `-F` takes the rest of the cluster, or the next argument, as its value.
    const at = arg.indexOf('F')
    if (at !== -1 && !/[mcCt]/.test(arg.slice(1, at))) return arg.slice(at + 1) || (options[index + 1] ?? '-')
  }
  return undefined
}

const hasInlineMessage = (args: string[]) =>
  optionsOf(args).some(arg => arg === '--message' || arg.startsWith('--message=') || /^-[^-F]*m/.test(arg))

const commitReason = async ($: Engine, git: GitCommand, cwd: string) => {
  if (git.subcommand !== 'commit') return undefined
  const file = messageFile(git.args)
  if (file === undefined || hasInlineMessage(git.args)) return FILE_ONLY
  if (file === '-' || file === '/dev/stdin') return STDIN
  const base = git.directory === undefined ? cwd : join(cwd, git.directory)
  // A file written earlier in the same command line does not exist yet; then only the commit hook sees it.
  const message = await readOr($, join(base, file))
  return message !== undefined && ATTRIBUTION.test(message) ? ATTRIBUTION_LINE : undefined
}

// Git refuses to move the branch a checkout holds unless told the repo has no checkout, or told to anyway.
const checkoutReason = (git: GitCommand) => {
  const options = optionsOf(git.args)
  if (git.subcommand === 'fetch' && options.some(arg => arg === '--update-head-ok' || /^-[^-]*u/.test(arg)))
    return CHECKOUT_BEHIND
  if (git.subcommand !== 'config') return undefined
  const at = options.findIndex(arg => arg.toLowerCase() === 'core.bare')
  const value = at === -1 ? undefined : options[at + 1]?.toLowerCase()
  return value !== undefined && ['true', 'yes', 'on', '1'].includes(value) ? CHECKOUT_BEHIND : undefined
}

const bashReason = async ($: Engine, command: string) => {
  if (!/\bgit\b/.test(command)) return undefined
  if (!(await projectGuardsGit($, await $.session.root()))) {
    const unsafe = await $.commandLine.gitSafetyReason(command)
    if (unsafe !== undefined) return unsafe
  }
  const gits = await $.commandLine.git(command)
  if (gits === undefined) return $.commandLine.gitSafetyReason(command)
  const cwd = await $.session.cwd()
  for (const git of gits) {
    const reason = checkoutReason(git) ?? (await commitReason($, git, cwd))
    if (reason !== undefined) return reason
  }
  return undefined
}

const definitionModel = ($: Engine, type: string, root: string, home: string) =>
  cached($, `model:${root}:${type}`, async () => {
    for (const folder of [`${root}/.claude/agents`, `${home}/.claude/agents`]) {
      const text = await readOr($, `${folder}/${type}.md`)
      const model = text?.match(/^---\n[\s\S]*?^model:\s*['"]?([\w.-]+)/m)?.[1]
      if (model !== undefined) return model
    }
    return undefined
  })

// The model an Agent call runs on: the call's own, then its type's definition, then the subagent default.
const agentModel = async ($: Engine, model: string | undefined, type: string | undefined) => {
  if (model !== undefined) return model
  if (type !== undefined) {
    const defined = await definitionModel($, type, await $.session.root(), (await $.env.get('HOME')) ?? '')
    if (defined !== undefined && defined !== 'inherit') return defined
  }
  return $.env.get('CLAUDE_CODE_SUBAGENT_MODEL')
}

export const register: Register = on => {
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const reason = await bashReason($, e.command)
    return reason === undefined ? next(e) : { deny: `${$.plugin.name}: ${reason}` }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: `${$.plugin.name}: ${FAILED}` }))

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    if (READ_ONLY_TYPES.has(e.subagent_type ?? '') || READ_ONLY_BRIEF.test(e.prompt)) return next(e)
    const model = await agentModel($, e.model, e.subagent_type)
    return model !== undefined && /sonnet/i.test(model) ? { deny: `${$.plugin.name}: ${SONNET}` } : next(e)
  }).catch(($, e, next) => (next.called ? next(e) : { deny: `${$.plugin.name}: ${FAILED}` }))
}
