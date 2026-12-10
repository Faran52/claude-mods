import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { expect, test } from 'claude-code/testing'

const COMMIT = 'git add a.ts && git commit -F /tmp/msg'

// Parsing is command-line's job and is tested there; these lines only need their git commit found.
const commandLine: Engine['commandLine'] = {
  parse: async () => [],
  git: async line => (/\bgit commit\b/.test(line) ? [{ subcommand: 'commit', args: [] }] : []),
  gitSafetyReason: async () => undefined,
}

const fakeRepo = (on: On, { hasCheck = true, config = '', linteljs = '', preCommit = 'npx lint-staged' } = {}) => {
  const repo = { tree: 'tree-1', onRun: () => {} }
  on('engine.create', async (_, e, next) => ({ ...(await next(e)), commandLine }))
  on('clock.now', () => ({ value: 0 }))
  on('session.root', () => ({ value: '/repo' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('fs.read', (_, e) => {
    if (e.path.endsWith('check-gate.json')) {
      if (config === '') throw new Error('no config')
      return { value: config }
    }
    if (e.path === '/repo/.husky/_/pre-commit') return { value: '. "${0%/*}/h"' }
    if (e.path === '/repo/.husky/pre-commit') return { value: preCommit }
    if (e.path.endsWith('plugin.json')) {
      if (linteljs === '' || !e.path.startsWith(`/repo/${linteljs}/`)) throw new Error('no plugin')
      return { value: '{ "name": "linteljs" }' }
    }
    if (!hasCheck) throw new Error('no package.json')
    return { value: '{ "scripts": { "check": "pnpm build" } }' }
  })
  on('process.run', (_, e) => {
    if (repo.tree === 'gone') throw new Error('git is gone')
    return { value: {
    exitCode: 0,
    stdout: e.argv[2] === '--git-path' ? '.husky/_/pre-commit' : e.argv[1] === 'write-tree' ? repo.tree : e.argv[2] === '--numstat' ? '3\t1\ta.ts\n2\t0\tb.ts\n-\t-\tlogo.png' : e.argv[2] === '-U0' ? '+++ b/a.ts\n+// why\n+const a = 1\n+ * more' : '/repo/.git',
    stderr: '',
    isStdoutTruncated: false,
    isStderrTruncated: false,
  } }
  })
  on('tool.call', { tool: 'Bash' }, (_, e) => {
    repo.onRun()
    return e.tool === 'Bash' && e.command.includes('--broken') ? { result: 'failed', isError: true } : { result: 'ran' }
  })
  return repo
}

const run = ($: Engine, command: string) => $.tool.call({ tool: 'Bash', command })
const isDenied = async ($: Engine) => {
  const result = await run($, COMMIT)
  return (result.deny ?? result.text ?? '').includes('check-gate:')
}

test('holds a commit before any check', async ($, on) => {
  fakeRepo(on)
  expect(await isDenied($)).toBe(true)
})

test('lets a commit through after a green check on the same tree', async ($, on) => {
  fakeRepo(on)
  await run($, 'pnpm check')
  expect(await isDenied($)).toBe(false)
})

test('holds a commit once the tree changes after the green check', async ($, on) => {
  const repo = fakeRepo(on)
  await run($, 'pnpm check')
  repo.tree = 'tree-2'
  expect(await isDenied($)).toBe(true)
})

test('holds a commit after a failed check', async ($, on) => {
  fakeRepo(on)
  await run($, 'pnpm check')
  await run($, 'pnpm check --broken')
  expect(await isDenied($)).toBe(true)
})

test('does not count a check piped without pipefail', async ($, on) => {
  fakeRepo(on)
  await run($, 'pnpm check 2>&1 | tail -5')
  expect(await isDenied($)).toBe(true)
  await run($, 'set -o pipefail; pnpm check 2>&1 | tail -5')
  expect(await isDenied($)).toBe(false)
})

test('does not count a check followed by || or ;', async ($, on) => {
  fakeRepo(on)
  await run($, 'pnpm check || true')
  expect(await isDenied($)).toBe(true)
  await run($, 'pnpm check; echo done')
  expect(await isDenied($)).toBe(true)
  await run($, 'pnpm check && echo done')
  expect(await isDenied($)).toBe(false)
})

test('a file changed while the check runs leaves the tree unchecked', async ($, on) => {
  const repo = fakeRepo(on)
  repo.onRun = () => {
    repo.tree = 'tree-2'
  }
  await run($, 'pnpm check')
  expect(await isDenied($)).toBe(true)
})

test('steps aside where git\'s own pre-commit hook runs the check', async ($, on) => {
  fakeRepo(on, { preCommit: 'pnpm check' })
  expect(await isDenied($)).toBe(false)
})

test('gate always holds even where the hook runs the check', async ($, on) => {
  fakeRepo(on, { preCommit: 'pnpm check', config: '{ "gate": "always" }' })
  expect(await isDenied($)).toBe(true)
})

test('stays out of a repo without a check script', async ($, on) => {
  fakeRepo(on, { hasCheck: false })
  expect(await isDenied($)).toBe(false)
})

for (const dir of ['plugins/linteljs', 'packages/create/templates/project/plugins/linteljs']) {
  test(`stays out of a project the linteljs plugin gates (${dir})`, async ($, on) => {
    fakeRepo(on, { linteljs: dir })
    expect(await isDenied($)).toBe(false)
  })
}

test('counts the command .claude/check-gate.json names, not pnpm check', async ($, on) => {
  fakeRepo(on, { config: '{ "command": "pnpm lint && pnpm vitest run --project unit" }' })
  await run($, 'pnpm check')
  expect(await isDenied($)).toBe(true)
  await run($, 'pnpm lint && pnpm vitest run --project unit')
  expect(await isDenied($)).toBe(false)
})

test('sums the diff and the comment lines it adds at the end of a turn', async ($, on) => {
  fakeRepo(on)
  const written: unknown[] = []
  on('state.set', (_, e) => {
    if (e.key === 'diff') written.push(e.value)
    return { value: { isSet: true as const, version: written.length } }
  })
  on('turn.complete', () => ({ text: '' }))
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  expect(written).toEqual([{ added: 5, removed: 1, comments: 2 }])
})

const BAND = { plugin: 'engine', component: 'AbovePrompt', surface: 'terminal' } as const
const bandProps = (hasSurvey = false) => ({ hasSurvey, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: undefined, view: undefined }) as never
const endTurn = ($: Engine) => $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
const bandOf = async ($: Engine, hasSurvey = false) => {
  const ui = await $.ui.mount({ ...BAND, props: bandProps(hasSurvey) })
  const line = await ui.find({ type: 'Text', text: /^check:/ })
  await ui.unmount()
  return line
}

test('says the check has not run, in gray, before any check', async ($, on) => {
  fakeRepo(on)
  const line = await bandOf($)
  expect(line?.text).toBe('check: not run this session')
  expect(line?.props.color).toBe('gray')
})

test('says the check passed, then that files changed once the tree moves by the end of a turn', async ($, on) => {
  const repo = fakeRepo(on)
  on('turn.complete', () => ({ text: '' }))
  await run($, 'pnpm check')
  expect((await bandOf($))?.props.color).toBe('green')
  repo.tree = 'tree-2'
  await endTurn($)
  const line = await bandOf($)
  expect(line?.text).toBe('check: files changed since the last pass  +5 -1, 2 comment lines added')
  expect(line?.props.color).toBe('yellow')
})

test('says a failed check failed, in red', async ($, on) => {
  fakeRepo(on)
  await run($, 'pnpm check --broken')
  const line = await bandOf($)
  expect(line?.text).toBe('check: failed')
  expect(line?.props.color).toBe('red')
})

test('says a check piped without pipefail hid its exit status', async ($, on) => {
  fakeRepo(on)
  await run($, 'pnpm check | tail -5')
  expect((await bandOf($))?.text).toBe('check: its exit status was hidden (a pipe without pipefail, `||` or `;` after it)')
})

test('draws no band over a survey', async ($, on) => {
  fakeRepo(on)
  expect(await bandOf($, true)).toBeUndefined()
})

test('draws no band in a repo without a check script', async ($, on) => {
  fakeRepo(on, { hasCheck: false })
  expect(await bandOf($)).toBeUndefined()
})

test('refuses a commit when the gate itself fails, instead of stepping aside', async ($, on) => {
  const repo = fakeRepo(on)
  await run($, 'pnpm check')
  repo.tree = 'gone'
  const result = await run($, COMMIT)
  expect(result.deny ?? '').toContain('the gate failed')
})

test('a check-gate.json that does not parse holds commits only', async ($, on) => {
  fakeRepo(on, { config: '{ not json' })
  expect((await run($, 'ls')).result).toBe('ran')
  expect((await run($, COMMIT)).deny ?? '').toContain('does not parse')
})
