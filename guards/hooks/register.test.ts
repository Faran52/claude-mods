import type { EngineInterface as Engine, On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

// Parsing is command-line's job and is tested there; here each line reads as the table says.
type Read = { git?: Awaited<ReturnType<Engine['commandLine']['git']>>; unsafe?: string }

const LINES: Record<string, Read> = {
  'git stash': { unsafe: 'Blocked `git stash`.' },
  'git commit -m "msg"': { git: [{ subcommand: 'commit', args: ['-m', 'msg'] }] },
  'git commit -F m.txt -m extra': { git: [{ subcommand: 'commit', args: ['-F', 'm.txt', '-m', 'extra'] }] },
  'git commit -F -': { git: [{ subcommand: 'commit', args: ['-F', '-'] }] },
  'git commit --file=/dev/stdin': { git: [{ subcommand: 'commit', args: ['--file=/dev/stdin'] }] },
  'git commit -am x': { git: [{ subcommand: 'commit', args: ['-am', 'x'] }] },
  'git status': { git: [{ subcommand: 'status', args: [] }] },
  'git commit -Fm.txt': { git: [{ subcommand: 'commit', args: ['-Fm.txt'] }] },
  'git commit -F /tmp/msg': { git: [{ subcommand: 'commit', args: ['-F', '/tmp/msg'] }] },
  'git -C sub commit --file m.txt': { git: [{ subcommand: 'commit', args: ['--file', 'm.txt'], directory: 'sub' }] },
  'git config core.bare true': { git: [{ subcommand: 'config', args: ['core.bare', 'true'] }] },
  'git config --bool core.bare yes': { git: [{ subcommand: 'config', args: ['--bool', 'core.bare', 'yes'] }] },
  'git config core.bare false': { git: [{ subcommand: 'config', args: ['core.bare', 'false'] }] },
  'git fetch --update-head-ok . lane:dev': { git: [{ subcommand: 'fetch', args: ['--update-head-ok', '.', 'lane:dev'] }] },
  'git fetch . lane:dev': { git: [{ subcommand: 'fetch', args: ['.', 'lane:dev'] }] },
  'git commit -- -m': { git: [{ subcommand: 'commit', args: ['-F', 'm.txt', '--', '-m'] }] },
  'git "unreadable': { git: undefined, unsafe: 'The git safety guard could not read this command.' },
}

const fake = (on: On, files: Record<string, string> = {}, env: Record<string, string> = {}, broken = false) => {
  const commandLine: Engine['commandLine'] = {
    parse: async () => [],
    git: async line => ('git' in (LINES[line] ?? {}) ? LINES[line]?.git : []),
    gitSafetyReason: async line => LINES[line]?.unsafe,
  }
  on('engine.create', async (_, e, next) => ({ ...(await next(e)), commandLine }))
  on('clock.now', () => ({ value: 0 }))
  on('session.root', () => {
    if (broken) throw new Error('boom')
    return { value: '/repo' }
  })
  on('session.cwd', () => ({ value: '/repo' }))
  on('env.get', (_, e) => ({ value: env[e.name] }))
  on('fs.read', (_, e) => {
    const text = files[e.path]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('tool.call', { tool: 'Bash' }, () => ({ result: 'ran' }))
  on('tool.call', { tool: 'Agent' }, () => ({ result: 'ran' }))
}

const bash = ($: Engine, command: string) => $.tool.call({ tool: 'Bash', command })

for (const [command, reason] of [
  ['git stash', /Blocked/],
  ['git "unreadable', /could not read/],
  ['git commit -m "msg"', /-F <file>/],
  ['git commit -F m.txt -m extra', /-F <file>/],
  ['git commit -am x', /-F <file>/],
  ['git commit -F -', /standard input/],
  ['git commit --file=/dev/stdin', /standard input/],
  ['git config core.bare true', /merge --ff-only/],
  ['git config --bool core.bare yes', /merge --ff-only/],
  ['git fetch --update-head-ok . lane:dev', /merge --ff-only/],
] as const)
  test(`denies ${command}`, async ($, on) => {
    fake(on)
    expect((await bash($, command)).deny).toMatch(reason)
  })

for (const command of ['git config core.bare false', 'git fetch . lane:dev', 'git status', 'git commit -Fm.txt', 'git commit -F /tmp/msg', 'git commit -- -m', 'ls -la'])
  test(`allows ${command}`, async ($, on) => {
    fake(on)
    expect((await bash($, command)).result).toBe('ran')
  })

test('denies a message file with an attribution line, read through -C', async ($, on) => {
  fake(on, { '/repo/sub/m.txt': 'fix: x\n\nCo-Authored-By: someone' })
  expect((await bash($, 'git -C sub commit --file m.txt')).deny).toMatch(/attribution/)
})

test('a clean message file passes', async ($, on) => {
  fake(on, { '/tmp/msg': 'fix: x\n\nWhy it changed.' })
  expect((await bash($, 'git commit -F /tmp/msg')).result).toBe('ran')
})

test('a linteljs project keeps its own git rules; the commit rules still apply', async ($, on) => {
  fake(on, { '/repo/.claude/settings.json': '{ "hooks": { "PreToolUse": [{ "command": "node gitSafetyGuardHook.ts" }] } }' })
  expect((await bash($, 'git stash')).result).toBe('ran')
  expect((await bash($, 'git commit -m "msg"')).deny).toMatch(/-F <file>/)
})

test('a project that enables the linteljs plugin keeps its git rules too', async ($, on) => {
  fake(on, { '/repo/.claude/settings.json': '{ "enabledPlugins": { "linteljs@linteljs": true } }' })
  expect((await bash($, 'git stash')).result).toBe('ran')
  expect((await bash($, 'git commit -m "msg"')).deny).toMatch(/-F <file>/)
})

test('a guard that throws refuses the call', async ($, on) => {
  fake(on, {}, {}, true)
  expect((await bash($, 'git status')).deny).toMatch(/guard failed/)
})

test('denies Sonnet by the call, by the type definition and by the subagent default', async ($, on) => {
  fake(on, { '/repo/.claude/agents/qa.md': '---\nname: qa\nmodel: sonnet\n---\nbody' }, { CLAUDE_CODE_SUBAGENT_MODEL: 'claude-sonnet-5-5' })
  const call = (extra: object) => $.tool.call({ tool: 'Agent', description: 'x', prompt: 'Fix the button', ...extra })
  expect((await call({ model: 'sonnet' })).deny).toMatch(/Sonnet/)
  expect((await call({ subagent_type: 'qa' })).deny).toMatch(/Sonnet/)
  expect((await call({})).deny).toMatch(/Sonnet/)
  expect((await call({ model: 'opus' })).result).toBe('ran')
})

test('allows Sonnet for read-only briefs and types only', async ($, on) => {
  fake(on)
  const call = (prompt: string, extra: object = {}) =>
    $.tool.call({ tool: 'Agent', description: 'x', prompt, model: 'sonnet', ...extra })
  expect((await call('Read-only QA: sweep')).result).toBe('ran')
  expect((await call('Housekeeping: caches')).result).toBe('ran')
  expect((await call('find', { subagent_type: 'Explore' })).result).toBe('ran')
  expect((await call('Test ids: convert')).deny).toMatch(/Sonnet/)
  expect((await call('Mechanical pilot: x')).deny).toMatch(/Sonnet/)
})

test('leaves the brief as written', async ($, on) => {
  const prompts: string[] = []
  on('tool.call', { tool: 'Agent' }, (_, e) => {
    if (e.tool === 'Agent') prompts.push(e.prompt)
    return { result: 'ran' }
  })
  fake(on)
  await $.tool.call({ tool: 'Agent', description: 'x', prompt: 'Fix the button', model: 'opus' })
  expect(prompts).toEqual(['Fix the button'])
})
