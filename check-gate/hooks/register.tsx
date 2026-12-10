import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import type { CheckStatus, DiffSummary } from '../types'

const status = atom({ plugin: 'check-gate', key: 'status' } as const, 'none')
// The tree each repo's check last passed on, keyed by its git folder (a worktree has its own).
const greenTrees = atom({ plugin: 'check-gate', key: 'greenTrees' } as const, {})
const diff = atom({ plugin: 'check-gate', key: 'diff' } as const, null)

const CONFIG_TTL_MS = 60_000
const COMMENT = /^\+\s*(\/\/|\/\*|\*)/
const UNREADABLE = '\u0000'

const LABEL: Record<CheckStatus, [string, string]> = {
  none: ['not run this session', 'gray'],
  green: ['passed on these files', 'green'],
  red: ['failed', 'red'],
  stale: ['files changed since the last pass', 'yellow'],
  hidden: ['its exit status was hidden (a pipe without pipefail, `||` or `;` after it)', 'yellow'],
}

type Gate = { check: string } | { check: typeof UNREADABLE } | null

const readText = async ($: Engine, path: string) => {
  try {
    return await $.fs.read(path)
  } catch {
    return null
  }
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The linteljs plugin gates commits itself, in generated projects and in the linteljs repo.
const LINTELJS = ['plugins/linteljs', 'packages/create/templates/project/plugins/linteljs']

// The pre-commit hook git runs, wherever the repo keeps it (core.hooksPath or .git/hooks), with the hook a
// dispatcher in a `_` folder hands over to (husky's layout).
const preCommitText = async ($: Engine, root: string) => {
  const found = await $.process.run(['git', 'rev-parse', '--git-path', 'hooks/pre-commit'], { cwd: root })
  if (found.exitCode !== 0) return ''
  const path = found.stdout.trim()
  const hook = path.startsWith('/') ? path : `${root}/${path}`
  const text = (await readText($, hook)) ?? ''
  const parent = hook.match(/^(.*)\/_\/pre-commit$/)?.[1]
  return parent === undefined ? text : `${text}\n${(await readText($, `${parent}/pre-commit`)) ?? ''}`
}

const configOf = async ($: Engine, root: string): Promise<Gate> => {
  for (const dir of LINTELJS) if ((await readText($, `${root}/${dir}/.claude-plugin/plugin.json`)) !== null) return null
  const config = await readText($, `${root}/.claude/check-gate.json`)
  let check: string | null = null
  let gate = 'auto'
  if (config !== null) {
    try {
      const parsed = JSON.parse(config) as { command?: unknown; gate?: unknown }
      if (typeof parsed.command === 'string') check = parsed.command
      if (parsed.gate === 'always' || parsed.gate === 'never') gate = parsed.gate
    } catch {
      return { check: UNREADABLE }
    }
  }
  check ??= /"check"\s*:/.test((await readText($, `${root}/package.json`)) ?? '') ? 'pnpm check' : null
  if (check === null || gate === 'never') return null
  // Where git's own pre-commit hook already runs the full check, a second gate adds only a second run.
  if (gate === 'auto' && new RegExp(`(^|\\s)${escaped(check)}(\\s|$)`, 'm').test(await preCommitText($, root))) return null
  return { check }
}

// Every tool call and every drawing asks, and the answer rarely changes, so it is looked up once a minute per root.
let known: { root: string; at: number; gate: Gate } | null = null

const gateOf = async ($: Engine): Promise<Gate> => {
  const root = await $.session.root()
  const now = await $.clock.now()
  if (known !== null && known.root === root && now - known.at < CONFIG_TTL_MS) return known.gate
  const gate = await configOf($, root)
  known = { root, at: now, gate }
  return gate
}

// The work tree as git would commit it with everything added, through a scratch index; null outside a repo or when
// git cannot say, so nothing is ever compared against a tree that was not read.
const snapshot = async ($: Engine, cwd: string) => {
  const dir = await $.process.run(['git', 'rev-parse', '--absolute-git-dir'], { cwd })
  if (dir.exitCode !== 0 || dir.stdout.trim() === '') return null
  const gitDir = dir.stdout.trim()
  const init = { cwd, env: { GIT_INDEX_FILE: `${gitDir}/check-gate.index` } }
  if ((await $.process.run(['cp', `${gitDir}/index`, init.env.GIT_INDEX_FILE], { cwd })).exitCode !== 0) return null
  if ((await $.process.run(['git', 'add', '--all'], init)).exitCode !== 0) return null
  const tree = await $.process.run(['git', 'write-tree'], init)
  return tree.exitCode === 0 ? { gitDir, tree: tree.stdout.trim() } : null
}

const summarize = async ($: Engine, cwd: string, tree: string): Promise<DiffSummary> => {
  const numstat = (await $.process.run(['git', 'diff', '--numstat', 'HEAD', tree], { cwd })).stdout
  const patch = (await $.process.run(['git', 'diff', '-U0', 'HEAD', tree], { cwd })).stdout
  const summary = { added: 0, removed: 0, comments: patch.split('\n').filter(line => COMMENT.test(line)).length }
  for (const [added = '', removed = ''] of numstat.split('\n').map(line => line.split('\t'))) {
    summary.added += Number(added) || 0
    summary.removed += Number(removed) || 0
  }
  return summary
}

// A check counts only where its exit status is the command's: not piped without pipefail, and not followed by
// `||` or `;`, which run on whatever it returned.
const outcome = (command: string, check: string): 'counts' | 'hidden' | 'absent' => {
  const at = command.search(new RegExp(`(^|[;&|(\\n]\\s*)${escaped(check)}(?=\\s|$|[;&|)])`))
  if (at === -1) return 'absent'
  const after = command.slice(at).slice(command.slice(at).indexOf(check) + check.length)
  if (/;|\|\|/.test(after)) return 'hidden'
  return /(^|[^|])\|(?!\|)/.test(after) && !command.includes('pipefail') ? 'hidden' : 'counts'
}

const commitFolders = async ($: Engine, command: string, cwd: string) =>
  ((await $.commandLine.git(command)) ?? [])
    .filter(g => g.subcommand === 'commit')
    .map(g => (g.directory === undefined ? cwd : g.directory.startsWith('/') ? g.directory : `${cwd}/${g.directory}`))

const settle = async ($: Engine, next: CheckStatus, gitDir: string | null, tree: string | null) => {
  if (gitDir !== null)
    await update($, greenTrees, trees => {
      const { [gitDir]: _, ...rest } = trees
      return tree === null ? rest : { ...rest, [gitDir]: tree }
    })
  await update($, status, () => next)
}

export const register: Register = on => {
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const gate = await gateOf($)
    if (gate === null) return next(e)
    const cwd = await $.session.cwd()

    for (const folder of await commitFolders($, e.command, cwd)) {
      if (gate.check === UNREADABLE)
        return { deny: `${$.plugin.name}: .claude/check-gate.json does not parse, so the check it names is unknown. Fix the file first.` }
      const now = await snapshot($, folder)
      const green = now === null ? undefined : (await read($, greenTrees))[now.gitDir]
      if (now === null || green !== now.tree)
        return { deny: `${$.plugin.name}: run \`${gate.check}\` on its own and see it pass on these files before committing.` }
    }

    if (gate.check === UNREADABLE) return next(e)
    const counted = outcome(e.command, gate.check)
    if (counted === 'absent') return next(e)
    // An edit made by a parallel call while the check runs must not count as checked: the tree has to be the
    // same before and after the run.
    const before = await snapshot($, cwd)
    const ran = await next(e)
    if (ran.deny !== undefined) return ran
    const after = await snapshot($, cwd)
    const gitDir = after?.gitDir ?? null
    if (ran.isError === true) await settle($, 'red', gitDir, null)
    else if (counted === 'hidden') await settle($, 'hidden', gitDir, null)
    else if (before === null || after === null || before.tree !== after.tree) await settle($, 'stale', gitDir, null)
    else await settle($, 'green', gitDir, after.tree)
    return ran
  }).catch(($, e, next) =>
    next.called
      ? next(e)
      : { deny: `${$.plugin.name}: the gate failed, so the call is refused rather than let through unchecked. Run \`claude --debug\` for why.` },
  )

  on('turn.complete', async ($, e, next) => {
    const gate = await gateOf($)
    if (e.agentId !== undefined || gate === null || gate.check === UNREADABLE) return next(e)
    const cwd = await $.session.cwd()
    const now = await snapshot($, cwd)
    if (now === null) return next(e)
    const summary = await summarize($, cwd, now.tree)
    await update($, diff, () => summary)
    const green = (await read($, greenTrees))[now.gitDir]
    if (green !== undefined) {
      const current: CheckStatus = now.tree === green ? 'green' : 'stale'
      if (current !== (await read($, status))) await update($, status, () => current)
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const gate = await gateOf($)
    if (gate === null) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    if (gate.check === UNREADABLE)
      return (
        <Box flexDirection="column">
          <Text color="red">check: .claude/check-gate.json does not parse; commits are held</Text>
          {await next(e)}
        </Box>
      )
    const [text, color] = LABEL[await read($, status)]
    const summary = await read($, diff)
    return (
      <Box flexDirection="column">
        <Text color={color}>
          check: {text}
          {summary === null ? '' : <Text dimColor>{`  +${summary.added} -${summary.removed}, ${summary.comments} comment lines added`}</Text>}
        </Text>
        {await next(e)}
      </Box>
    )
  })
}
