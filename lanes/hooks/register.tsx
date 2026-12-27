import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import type { Board } from '../types'

type GitCommand = NonNullable<Awaited<ReturnType<Engine['commandLine']['git']>>>[number]

const board = atom({ plugin: 'lanes', key: 'board' } as const, null)

// A guard that fails must refuse, not step aside: the engine skips a failed hook and lets the call through.
const FAILED = 'the guard failed, so the call is refused rather than let through unchecked. Run `claude --debug` for why.'

const LONG_MS = 600_000
const DAY_MS = 86_400_000
const CONFIG_TTL_MS = 60_000
const MISSING = '\u0000'

const CONFLUENCE = 'mcp__claude_ai_Atlassian_MCP__getConfluenceContent'
const READ_ONLY_TYPES = new Set(['claude-code-guide', 'Explore', 'Plan', 'statusline-setup', 'web-fetch'])
// Short lookups don't take a slot; every other agent, read-only ones included, counts toward the cap.
const UNCOUNTED_TYPES = new Set(['claude-code-guide', 'statusline-setup', 'web-fetch'])
const LIVE = new Set(['pending', 'running', 'waiting'])
const READ_ONLY_BRIEF = /^(Read-only QA|Housekeeping):/

// Two files hold all state, rewritten in place: a third status file or an appended line is where drift starts.
const KEPT = new Set(['LEDGER.md', 'STATUS.md'])
const REDIRECT = /(>>?)\s*["']?([^\s"';&|<>]+)/g
const COPYING = new Set(['cp', 'mv', 'install', 'rsync'])

// Cursor reads its own copies of the rules and skills; a commit is where a copy falls behind.
const COPIES = [['.cursor/rules', '.mdc']] as const

type Project = {
  root: string
  home: string
  statusDir: string
  label: string
  laneAgent: string | undefined
  agentCap: number
  sonnetCap: number
  sonnetTypes: Set<string>
  repos: string[]
  template: string | undefined
  cacheDir: string
  // Commands that outlast the Bash tool's default timeout, so they always run in the foreground with the long one.
  heavy: RegExp | undefined
  // Native builds, the only runs the build lock is for.
  native: RegExp | undefined
  // The script that serialises native builds across lanes.
  lock: string | undefined
  // The project's check wrapper: it prints its own summary and exit line, so piping it hides a failure.
  wrapper: string | undefined
}

const readOr = async ($: Engine, path: string, fallback: string) => {
  try {
    return await $.fs.read(path)
  } catch {
    return fallback
  }
}

const expand = (path: string, home: string) => path.replace(/^~(?=\/)/, home)

const absolute = (path: string, cwd: string, home: string) => {
  const expanded = expand(path, home)
  return expanded.startsWith('/') ? expanded : `${cwd}/${expanded}`
}

const positive = (value: string | undefined, fallback: number) => {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : fallback
}

const listOf = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)

// A pattern that does not compile is left out, never guessed at.
const patternOf = (source: string | undefined) => {
  if (!source) return undefined
  try {
    return new RegExp(source)
  } catch {
    return undefined
  }
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const baseName = (token: string) => token.slice(token.lastIndexOf('/') + 1)

// A project opts in by keeping its ledger at .claude/status/LEDGER.md; its settings env names the rest.
// Looked up once a minute per root: every tool call asks, and the answer rarely changes.
let known: { root: string; at: number; project: Project | null } | null = null

const projectOf = async ($: Engine): Promise<Project | null> => {
  const root = await $.session.root()
  const now = await $.clock.now()
  if (known !== null && known.root === root && now - known.at < CONFIG_TTL_MS) return known.project
  const statusDir = `${root}/.claude/status/`
  let project: Project | null = null
  if ((await readOr($, `${statusDir}LEDGER.md`, MISSING)) !== MISSING) {
    const [home, label, laneAgent, agentCap, sonnetCap, sonnetTypes, repos, template, cacheDir, heavy, native, lock, wrapper] =
      await Promise.all([
        $.env.get('HOME'),
        $.env.get('LANES_LABEL'),
        $.env.get('LANES_AGENT'),
        $.env.get('LANES_AGENT_CAP'),
        $.env.get('LANES_SONNET_CAP'),
        $.env.get('LANES_SONNET_TYPES'),
        $.env.get('LANES_REPOS'),
        $.env.get('LANES_BRIEF_TEMPLATE'),
        $.env.get('LANES_CONFLUENCE_CACHE'),
        $.env.get('LANES_HEAVY'),
        $.env.get('LANES_NATIVE'),
        $.env.get('LANES_LOCK'),
        $.env.get('LANES_WRAPPER'),
      ])
    const homeDir = home ?? ''
    project = {
      root,
      home: homeDir,
      statusDir,
      label: label ?? root.split('/').pop() ?? 'lanes',
      laneAgent: laneAgent || undefined,
      agentCap: positive(agentCap, 2),
      sonnetCap: positive(sonnetCap, 2),
      sonnetTypes: new Set(sonnetTypes === undefined ? ['readonly-qa'] : listOf(sonnetTypes)),
      repos: listOf(repos),
      template: template ? expand(template, homeDir) : undefined,
      cacheDir: cacheDir ? expand(cacheDir, homeDir) : `${root}/.claude/cache/confluence`,
      heavy: patternOf(heavy),
      native: patternOf(native),
      lock: lock || undefined,
      wrapper: wrapper || undefined,
    }
  }
  known = { root, at: now, project }
  return project
}

const commandsOf = async ($: Engine, command: string) => (await $.commandLine.parse(command)) ?? []

const SHELLS = new Set(['bash', 'sh', 'zsh'])

// `scripts/x.sh …`, `bash x.sh …` and `A=1 x.sh …` run the wrapper; `grep x.sh notes` only names it.
const runsWrapper = (tokens: readonly string[], wrapper: string) => {
  const words = tokens.filter((t, i) => i > 0 || !/^[A-Za-z_]\w*=/.test(t))
  const program = words[0] === undefined ? '' : baseName(words[0])
  const script = SHELLS.has(program) ? words[1] : words[0]
  return script !== undefined && baseName(script) === wrapper
}

// Piped only where a command runs the wrapper and a lone `|` follows it in that same command; the parser does not keep
// the separators, so the text says which command the pipe belongs to.
const pipesWrapper = async ($: Engine, p: Project, command: string) => {
  const wrapper = p.wrapper
  if (wrapper === undefined || !command.includes(wrapper)) return false
  const runs = (await commandsOf($, command)).some(({ tokens }) => runsWrapper(tokens, wrapper))
  if (!runs) return false
  const start = '(?:^|[\\n;&|(]|\\$\\()\\s*(?:[A-Za-z_]\\w*=\\S*\\s+)*(?:(?:ba|z)?sh\\s+)?(?:\\S*/)?'
  return new RegExp(`${start}${escaped(wrapper)}\\b[^\\n;&|'"]*\\|(?!\\|)`).test(command)
}

// The lock is for native builds alone: on the command line, or inside the script it wraps.
const locksNativeRun = async ($: Engine, p: Project, command: string, cwd: string) => {
  if (p.native?.test(command) === true) return true
  for (const { tokens } of await commandsOf($, command)) {
    const at = tokens.findIndex(token => baseName(token) === p.lock)
    const target = at === -1 ? undefined : tokens[at + 1]
    if (target === undefined) continue
    const body = await readOr($, absolute(target, cwd, p.home), '')
    if (p.native?.test(body) === true && p.heavy?.test(body.replace(p.native, '')) !== true) return true
  }
  return false
}

// A commit or merge runs the repo's commit hook, which outlasts the default timeout.
const committing = (gits: GitCommand[]) => gits.some(g => g.subcommand === 'commit' || g.subcommand === 'merge')

const wrapperCommits = async ($: Engine, p: Project, command: string) =>
  p.wrapper !== undefined &&
  (await commandsOf($, command)).some(({ tokens }) => tokens.some((t, i) => baseName(t) === p.wrapper && tokens[i + 1] === 'commit'))

const liveAgents = async ($: Engine, p: Project, sonnet: boolean) =>
  (await $.agent.list()).filter(
    a => LIVE.has(a.status) && !UNCOUNTED_TYPES.has(a.type) && p.sonnetTypes.has(a.type) === sonnet,
  ).length

// Agents started in one message are checked side by side, before any of them shows in the list: each start holds
// its slot from the check until it has started, so the cap holds for parallel calls too.
const starting = { opus: 0, sonnet: 0 }

// Whether the main loop's context has been measured since the last compaction, and whether the record is still owed.
const record = { measured: false, owed: false }

const recordText = async ($: Engine, p: Project) => {
  const [status, ledger] = await Promise.all([
    readOr($, `${p.statusDir}STATUS.md`, '(STATUS.md unreadable)'),
    readOr($, `${p.statusDir}LEDGER.md`, '(LEDGER.md unreadable)'),
  ])
  return `After compaction, resume from these as they stand now, not from the summary.\n\n${status}\n\n${ledger}`
}

const rowsIn = (markdown: string, section: string) => {
  const body = markdown.split(/^## /m).find(s => s.startsWith(section)) ?? ''
  return body.split('\n').filter(line => /^\| [A-Z]+-\d+/.test(line)).length
}

const refreshBoard = async ($: Engine) => {
  const p = await projectOf($)
  if (p === null) return
  const [ledger, status, running] = await Promise.all([
    readOr($, `${p.statusDir}LEDGER.md`, ''),
    readOr($, `${p.statusDir}STATUS.md`, ''),
    liveAgents($, p, false),
  ])
  const next: Board = {
    running,
    queue: rowsIn(ledger, 'Queue'),
    api: rowsIn(ledger, 'API pending'),
    backlog: rowsIn(ledger, 'Backlog'),
    waiting: rowsIn(ledger, 'Waiting'),
    pending: rowsIn(status, 'Pending'),
  }
  await update($, board, () => next)
}

// The call's own fields (its tool name and use id) differ on every call, so only the page arguments make the key.
const CALL_FIELDS = new Set(['tool', 'tool_use_id', 'agentId'])

const cacheKey = (input: Record<string, unknown>) => {
  const args = Object.keys(input).filter(k => !CALL_FIELDS.has(k)).sort()
  const text = JSON.stringify(input, args)
  let hash = 5381
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0
  const id = String(input.content_id ?? input.contentId ?? input.pageId ?? 'page').replace(/[^A-Za-z0-9]/g, '')
  return `${id}-${hash.toString(16)}`
}

const bodyOf = (text: string) => text.replace(/^---\n[\s\S]*?\n---\n/, '').replace(/^\s*\n/, '')

const listOr = async ($: Engine, dir: string) => {
  try {
    return await $.fs.list(dir)
  } catch {
    return []
  }
}

const treeOf = async ($: Engine, dir: string, prefix = ''): Promise<Map<string, string>> => {
  const files = new Map<string, string>()
  for (const entry of await listOr($, dir)) {
    const path = `${dir}/${entry.name}`
    if (entry.kind === 'dir') for (const [k, v] of await treeOf($, path, `${prefix}${entry.name}/`)) files.set(k, v)
    else if (entry.kind === 'file') files.set(`${prefix}${entry.name}`, await readOr($, path, ''))
  }
  return files
}

const sameTree = (a: Map<string, string>, b: Map<string, string>) =>
  a.size === b.size && [...a].every(([k, v]) => b.get(k) === v)

const repoDrift = async ($: Engine, repo: string, root: string) => {
  const report: string[] = []
  const rules = (await listOr($, `${root}/.claude/rules`)).filter(e => e.kind === 'file' && e.name.endsWith('.md'))
  if (rules.length === 0) return report
  const names = new Set(rules.map(e => e.name.slice(0, -3)))
  for (const name of names) {
    const source = bodyOf(await readOr($, `${root}/.claude/rules/${name}.md`, ''))
    for (const [dir, ext] of COPIES) {
      const copy = await readOr($, `${root}/${dir}/${name}${ext}`, MISSING)
      if (copy === MISSING) report.push(`${repo}: missing ${dir}/${name}${ext}`)
      else if (bodyOf(copy) !== source) report.push(`${repo}: ${dir}/${name}${ext} body differs from .claude/rules/${name}.md`)
    }
  }
  for (const [dir, ext] of COPIES)
    for (const e of await listOr($, `${root}/${dir}`))
      if (e.kind === 'file' && e.name.endsWith(ext) && !names.has(e.name.slice(0, -ext.length)))
        report.push(`${repo}: ${dir}/${e.name} has no .claude/rules/${e.name.slice(0, -ext.length)}.md`)
  // Cursor reads .claude/skills itself, so a repo without copies has nothing to fall behind.
  if ((await listOr($, `${root}/.cursor/skills`)).length === 0) return report
  for (const skill of (await listOr($, `${root}/.claude/skills`)).filter(e => e.kind === 'dir')) {
    const source = await treeOf($, `${root}/.claude/skills/${skill.name}`)
    if (!sameTree(source, await treeOf($, `${root}/.cursor/skills/${skill.name}`)))
      report.push(`${repo}: .cursor/skills/${skill.name} differs from .claude/skills/${skill.name}`)
  }
  return report
}

// Only the repos a commit lands in are walked: the folder of each commit (its `-C`, else the shell's).
const committedRepos = async ($: Engine, p: Project, command: string, cwd: string) => {
  const gits = (await $.commandLine.git(command)) ?? []
  const folders = gits.filter(g => g.subcommand === 'commit').map(g => (g.directory === undefined ? cwd : absolute(g.directory, cwd, p.home)))
  if (await wrapperCommits($, p, command)) folders.push(cwd)
  return p.repos.filter(repo => {
    const root = `${p.root}/${repo}`
    return folders.some(folder => folder === root || folder.startsWith(`${root}/`))
  })
}

const statusFileOf = (path: string, p: Project) => {
  const full = expand(path, p.home)
  return full.startsWith(p.statusDir) ? full.slice(p.statusDir.length) : null
}

// What a shell line writes: redirect targets, `tee` operands and the destination of a copy or move.
const writeTargets = async ($: Engine, command: string) => {
  const targets: { path: string; append: boolean }[] = []
  for (const [, arrow = '', path = ''] of command.matchAll(REDIRECT)) targets.push({ path, append: arrow === '>>' })
  for (const { tokens } of await commandsOf($, command)) {
    const [name = '', ...args] = tokens
    const operands = args.filter(a => !a.startsWith('-'))
    if (baseName(name) === 'tee') {
      const append = args.some(a => a === '--append' || /^-[^-]*a/.test(a))
      for (const path of operands) targets.push({ path, append })
    } else if (COPYING.has(baseName(name)) && operands.length > 1) targets.push({ path: operands.at(-1) ?? '', append: false })
  }
  return targets
}

const ledgerBreach = async ($: Engine, command: string, p: Project, cwd: string) => {
  for (const { path, append } of await writeTargets($, command)) {
    const name = statusFileOf(absolute(path, cwd, p.home), p)
    if (name === null) continue
    if (!KEPT.has(name)) return `only LEDGER.md and STATUS.md live in .claude/status/; put ${name}'s content into one of them`
    if (append) return `${name} is rewritten in place, never appended to`
  }
  return null
}

const statusWrite = async ($: Engine, path: string) => {
  const p = await projectOf($)
  const name = p === null ? null : statusFileOf(path, p)
  return name !== null && !KEPT.has(name)
    ? `${$.plugin.name}: only LEDGER.md and STATUS.md live in .claude/status/; put ${name}'s content into one of them.`
    : null
}

const briefReason = (p: Project, type: string, prompt: string, sonnet: boolean) => {
  if (READ_ONLY_TYPES.has(type)) return null
  const readOnly = READ_ONLY_BRIEF.test(prompt)
  if (sonnet && !readOnly)
    return `a ${type} agent takes only a brief that starts with "Read-only QA:" or "Housekeeping:".`
  // The standing lane rules live in the lane agent's definition, which Claude Code enforces (tools, turns, model).
  if (!sonnet && !readOnly && p.laneAgent !== undefined && type !== p.laneAgent)
    return `lanes run as subagent_type "${p.laneAgent}"; a read-only brief starts with "Read-only QA:" or "Housekeeping:".`
  if (!prompt.includes('Context ceiling:'))
    return `the brief lacks the Context ceiling line${p.template === undefined ? '' : ` (layout in ${p.template})`}.`
  return null
}

export const register: Register = on => {
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const p = await projectOf($)
    if (p === null) return next(e)
    const cwd = await $.session.cwd()
    const breach = await ledgerBreach($, e.command, p, cwd)
    if (breach !== null) return { deny: `${$.plugin.name}: ${breach}.` }
    if (await pipesWrapper($, p, e.command))
      return { deny: `${$.plugin.name}: never pipe ${p.wrapper}; it prints its own short summary and exit line, and a pipe hides its exit code.` }
    if (e.agentId === undefined) return next(e)
    const gits = await $.commandLine.git(e.command)
    if (gits === undefined) return { deny: `${$.plugin.name}: this command line cannot be read, so it cannot be checked. Run git on its own line.` }
    if (gits.some(g => g.subcommand === 'push')) return { deny: `${$.plugin.name}: lanes never push; the coordinator lands and pushes.` }
    if (p.lock !== undefined && e.command.includes(p.lock) && !(await locksNativeRun($, p, e.command, cwd)))
      return { deny: `${$.plugin.name}: ${p.lock} is for native builds only; run everything else without it.` }
    const heavy = committing(gits) || p.heavy?.test(e.command) === true || (await wrapperCommits($, p, e.command))
    if (!heavy && !e.run_in_background) return next(e)
    return next({ ...e, run_in_background: false, timeout: Math.max(e.timeout ?? 0, LONG_MS) })
  }).catch(($, e, next) => (next.called ? next(e) : { deny: `${$.plugin.name}: ${FAILED}` }))

  // Warn-only: the coordinator fixes drift, so a commit is never held back by it.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny !== undefined) return ran
    const p = await projectOf($)
    if (p === null || p.repos.length === 0) return ran
    const repos = await committedRepos($, p, e.command, await $.session.cwd())
    const drift = (await Promise.all(repos.map(repo => repoDrift($, repo, `${p.root}/${repo}`)))).flat()
    if (drift.length === 0) return ran
    $.ui.toast(`${drift.length} ${p.label} rule/skill copies out of sync`)
    const message = `${p.label} rules/skills copies out of sync (warn-only):\n${drift.join('\n')}`
    return { ...ran, context: [...(ran.context ?? []), message] }
  })

  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const deny = await statusWrite($, e.file_path)
    return deny === null ? next(e) : { deny }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: `${$.plugin.name}: ${FAILED}` }))

  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const deny = await statusWrite($, e.file_path)
    return deny === null ? next(e) : { deny }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: `${$.plugin.name}: ${FAILED}` }))

  // A lane gets its ledger rows in the brief, which is far smaller than the whole ledger.
  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    if (e.agentId === undefined) return next(e)
    const p = await projectOf($)
    return p !== null && statusFileOf(e.file_path, p) !== null
      ? { deny: `${$.plugin.name}: lanes don't read the status files; your rows are in the brief. Ask a QUESTION if one is missing.` }
      : next(e)
  }).catch(($, e, next) => (next.called ? next(e) : { deny: `${$.plugin.name}: ${FAILED}` }))

  on('tool.call', { tool: 'Monitor' }, async ($, e, next) =>
    e.agentId !== undefined && (await projectOf($)) !== null
      ? { deny: `${$.plugin.name}: lanes don't watch or wait. Run the command once in the foreground.` }
      : next(e),
  ).catch(($, e, next) => (next.called ? next(e) : { deny: `${$.plugin.name}: ${FAILED}` }))

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    const p = await projectOf($)
    if (p === null) return next(e)
    if (e.agentId !== undefined)
      return { deny: `${$.plugin.name}: agents start no agents of their own here. Do the work, or return a QUESTION to the coordinator.` }
    const type = e.subagent_type ?? 'general-purpose'
    if (UNCOUNTED_TYPES.has(type)) return next(e)
    const sonnet = p.sonnetTypes.has(type)
    const reason = briefReason(p, type, e.prompt, sonnet)
    if (reason !== null) return { deny: `${$.plugin.name}: ${reason}` }
    const pool = sonnet ? 'sonnet' : 'opus'
    const cap = sonnet ? p.sonnetCap : p.agentCap
    starting[pool] += 1
    try {
      if ((await liveAgents($, p, sonnet)) + starting[pool] > cap)
        return {
          deny: `${$.plugin.name}: ${cap} ${sonnet ? 'Sonnet agents' : 'agents'} are already running. Queue this one and start it when one finishes.`,
        }
      const started = await next(e)
      await refreshBoard($)
      return started
    } finally {
      starting[pool] -= 1
    }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: `${$.plugin.name}: ${FAILED}` }))

  // Lanes fetch the same spec pages again and again; a day-old copy is current enough.
  on('tool.call', { tool: CONFLUENCE }, async ($, e, next) => {
    const input = e as unknown as Record<string, unknown>
    if (input.draft === true) return next(e)
    const p = await projectOf($)
    if (p === null) return next(e)
    const path = `${p.cacheDir}/${cacheKey(input)}.json`
    try {
      const cached = JSON.parse(await $.fs.read(path)) as { at: number; result: unknown }
      if ((await $.clock.now()) - cached.at < DAY_MS) return { result: cached.result } as never
    } catch {
      // No usable copy: fetch it.
    }
    const ran = await next(e)
    if (ran.deny === undefined && ran.isError !== true && ran.result !== undefined)
      await $.fs.write(path, JSON.stringify({ at: await $.clock.now(), result: ran.result }))
    return ran
  })

  // A compaction drops nuance; the ledger and status files are the record, so they come back whole. Where an
  // organization manages Claude Code, session.compact passes over installed plugins, so the compaction is read from
  // the main loop's first step after it, which has no measured context yet.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      const { context } = await $.session.usage()
      if (context.tokens === undefined && record.measured) record.owed = true
      record.measured = context.tokens !== undefined
    }
    return yield* next(e)
  })

  // The record owed after a compaction rides on the main loop's next tool result.
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (!record.owed || e.agentId !== undefined || ran.deny !== undefined) return ran
    const p = await projectOf($)
    if (p === null) return ran
    record.owed = false
    return { ...ran, context: [...(ran.context ?? []), await recordText($, p)] }
  })

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await refreshBoard($)
    return started
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) await refreshBoard($)
    return done
  })

  on('agent.report', async ($, e, next) => {
    const reported = await next(e)
    await refreshBoard($)
    return reported
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const now = await read($, board)
    if (now?.backlog === undefined || e.props.hasSurvey) return next(e)
    const p = await projectOf($)
    if (p === null) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        <Text dimColor>
          {`${p.label}  agents ${now.running}/${p.agentCap}  ·  queue ${now.queue}  ·  API pending ${now.api}  ·  backlog ${now.backlog}  ·  waiting on others ${now.waiting}  ·  pending items ${now.pending}`}
        </Text>
        {await next(e)}
      </Box>
    )
  })
}
