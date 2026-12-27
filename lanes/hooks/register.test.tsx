import type { EngineInterface as Engine, On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

// Parsing is command-line's job and is tested there; this reads the simple lines these tests use.
const parse = async (line: string) =>
  line
    .split(/&&|\|\||[;|\n]/)
    .map(part => part.trim().split(/\s+/).filter(Boolean).map(t => t.replace(/^['"]|['"]$/g, '')))
    .filter(tokens => tokens.length > 0)
    .map(tokens => ({ tokens: tokens as [string, ...string[]], opaque: false }))

const git = async (line: string) => {
  const found: { subcommand: string; args: string[]; directory?: string }[] = []
  for (const { tokens } of await parse(line)) {
    if (tokens[0] !== 'git') continue
    let i = 1
    let directory: string | undefined
    while (tokens[i]?.startsWith('-')) {
      if (tokens[i] === '-C') directory = tokens[i + 1]
      i += tokens[i] === '-C' || tokens[i] === '-c' ? 2 : 1
    }
    found.push({ subcommand: tokens[i] ?? '', args: tokens.slice(i + 1), ...(directory === undefined ? {} : { directory }) })
  }
  return found
}

const commandLine: Engine['commandLine'] = { parse, git, gitSafetyReason: async () => undefined }

const HOME = '/Users/x'
const ROOT = `${HOME}/Projects/app`
const STATUS_DIR = `${ROOT}/.claude/status`
const ENV: Record<string, string> = {
  HOME,
  LANES_LABEL: 'APP',
  LANES_AGENT: 'lane-agent',
  LANES_REPOS: 'ios',
  LANES_HEAVY: String.raw`\b(flutter|dart)\s+(test|analyze)\b|gradlew|\blane\.sh\b`,
  LANES_NATIVE: String.raw`gradlew|xcodebuild`,
  LANES_LOCK: 'with-native-lock.sh',
  LANES_WRAPPER: 'lane.sh',
}
const BRIEF = 'Context ceiling: 400K tokens.\n## Task\nRename the provider.'

const LEDGER = [
  '# Ledger',
  '## Queue',
  '| Id | Item |',
  '|---|---|',
  '| L-1 | one |',
  '| L-2 | two |',
  '## API pending',
  '| L-3 | three |',
  '## Backlog',
  '| L-4 | four |',
  '| W-2 | five |',
  '## Waiting on the client or business',
  '| W-1 | four |',
].join('\n')
const STATUS = '# Status\n## Pending items\n| P-01 | a |\n| P-02 | b |\n| P-03 | c |'

type Agent = { status: string; type: string }

const fakeProject = (on: On, { root = ROOT, agents = [] as Agent[] } = {}) => {
  const files = new Map<string, string>([
    [`${STATUS_DIR}/LEDGER.md`, LEDGER],
    [`${STATUS_DIR}/STATUS.md`, STATUS],
  ])
  let now = 1_000_000
  on('engine.create', async (_, e, next) => ({ ...(await next(e)), commandLine }))
  on('env.get', (_, e) => ({ value: ENV[e.name] }))
  on('session.root', () => ({ value: root }))
  on('session.cwd', () => ({ value: root }))
  on('clock.now', () => ({ value: now }))
  on('agent.list', () => ({ value: agents.map((a, i) => ({ id: `a${i}`, description: 'x', ...a })) as never }))
  on('fs.read', (_, e) => {
    const text = files.get(e.path)
    if (text === undefined) throw new Error('missing')
    return { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  return { files, advance: (ms: number) => (now += ms) }
}

test('a lane test run gets the long timeout in the foreground', async ($, on) => {
  fakeProject(on)
  let seen: { timeout?: number; run_in_background?: boolean } = {}
  on('tool.call', { tool: 'Bash' }, (_, e) => ((seen = e), { result: 'ran' }))
  await $.tool.call({ tool: 'Bash', command: 'cd pkg && flutter test test/a_test.dart', agentId: 'a1' })
  expect(seen.timeout).toBe(600_000)
  expect(seen.run_in_background).toBe(false)
})

test('a lane background run is brought to the foreground', async ($, on) => {
  fakeProject(on)
  let seen: { timeout?: number; run_in_background?: boolean } = {}
  on('tool.call', { tool: 'Bash' }, (_, e) => ((seen = e), { result: 'ran' }))
  await $.tool.call({ tool: 'Bash', command: 'grep -rn x .', run_in_background: true, agentId: 'a1' })
  expect(seen.run_in_background).toBe(false)
  expect(seen.timeout).toBe(600_000)
})

test('a light lane command and the main session pass unchanged', async ($, on) => {
  fakeProject(on)
  const seen: { timeout?: number }[] = []
  on('tool.call', { tool: 'Bash' }, (_, e) => (seen.push(e), { result: 'ran' }))
  await $.tool.call({ tool: 'Bash', command: 'git status', agentId: 'a1' })
  await $.tool.call({ tool: 'Bash', command: 'flutter test' })
  expect(seen.map(e => e.timeout)).toEqual([undefined, undefined])
})

test('a project without a ledger is not touched', async ($, on) => {
  fakeProject(on, { root: `${HOME}/Projects/other` })
  let seen: { timeout?: number } = {}
  on('tool.call', { tool: 'Bash' }, (_, e) => ((seen = e), { result: 'ran' }))
  const pushed = await $.tool.call({ tool: 'Bash', command: 'git push', agentId: 'a1' })
  await $.tool.call({ tool: 'Bash', command: 'flutter test', agentId: 'a1' })
  expect(pushed.result).toBe('ran')
  expect(seen.timeout).toBe(undefined)
})

for (const command of ['scripts/lane.sh check | tail', 'cd wt && bash lane.sh test a|head', 'A=1 ./lane.sh check | tail'])
  test(`piping the wrapper is refused, in the main session too: ${command}`, async ($, on) => {
    fakeProject(on)
    on('tool.call', { tool: 'Bash' }, () => ({ result: 'ran' }))
    expect((await $.tool.call({ tool: 'Bash', command })).deny).toMatch(/never pipe lane\.sh/)
  })

for (const command of ['grep -rn "lane.sh" docs | head', 'cat scripts/lane.sh | wc -l', 'lane.sh check || echo failed', 'lane.sh check "a|b"'])
  test(`naming the wrapper, or running it unpiped, passes: ${command}`, async ($, on) => {
    fakeProject(on)
    on('tool.call', { tool: 'Bash' }, () => ({ result: 'ran' }))
    expect((await $.tool.call({ tool: 'Bash', command })).result).toBe('ran')
  })

for (const command of ['git push origin x', 'git -C wt push', 'sh ~/s/with-native-lock.sh dart analyze', 'lane.sh check|tail'])
  test(`a lane is refused: ${command}`, async ($, on) => {
    fakeProject(on)
    on('tool.call', { tool: 'Bash' }, () => ({ result: 'ran' }))
    const result = await $.tool.call({ tool: 'Bash', command, agentId: 'a1' })
    expect(result.deny ?? result.text).toMatch(/lanes:/)
  })

test('the native lock passes for a Gradle run', async ($, on) => {
  fakeProject(on)
  on('tool.call', { tool: 'Bash' }, () => ({ result: 'ran' }))
  const result = await $.tool.call({ tool: 'Bash', command: 'sh ~/s/with-native-lock.sh ./gradlew test', agentId: 'a1' })
  expect(result.result).toBe('ran')
})

test('a lane may not Monitor', async ($, on) => {
  fakeProject(on)
  on('tool.call', { tool: 'Monitor' }, () => ({ result: 'ran' }))
  const result = await $.tool.call({ tool: 'Monitor', command: 'tail -f x', description: 'x', agentId: 'a1' } as never)
  expect(result.deny ?? result.text).toMatch(/lanes:/)
})

test('a lane must be the lane agent and carry the ceiling line', async ($, on) => {
  fakeProject(on)
  on('tool.call', { tool: 'Agent' }, () => ({ result: 'ran' }))
  const general = await $.tool.call({ tool: 'Agent', description: 'x', prompt: BRIEF })
  const bare = await $.tool.call({ tool: 'Agent', description: 'x', prompt: 'Do the task', subagent_type: 'lane-agent' })
  expect(general.deny ?? general.text).toMatch(/subagent_type "lane-agent"/)
  expect(bare.deny ?? bare.text).toMatch(/Context ceiling line/)
})

test('a full brief starts; a read-only one needs only the ceiling', async ($, on) => {
  fakeProject(on)
  on('tool.call', { tool: 'Agent' }, () => ({ result: 'ran' }))
  const lane = await $.tool.call({ tool: 'Agent', description: 'x', prompt: BRIEF, subagent_type: 'lane-agent' })
  const qa = await $.tool.call({ tool: 'Agent', description: 'x', prompt: 'Read-only QA: sweep\nContext ceiling: 400K' })
  expect(lane.result).toBe('ran')
  expect(qa.result).toBe('ran')
})

test('a third agent waits, read-only included; lookups do not count', async ($, on) => {
  fakeProject(on, { agents: [{ status: 'running', type: 'opus-medium' }, { status: 'running', type: 'lane-agent' }, { status: 'running', type: 'lane-agent' }, { status: 'running', type: 'web-fetch' }] })
  on('tool.call', { tool: 'Agent' }, () => ({ result: 'ran' }))
  const third = await $.tool.call({ tool: 'Agent', description: 'x', prompt: BRIEF, subagent_type: 'lane-agent' })
  const qa = await $.tool.call({ tool: 'Agent', description: 'x', prompt: 'Read-only QA: check\nContext ceiling: 400K' })
  const explore = await $.tool.call({ tool: 'Agent', description: 'x', prompt: 'find x', subagent_type: 'Explore' })
  const lookup = await $.tool.call({ tool: 'Agent', description: 'x', prompt: 'read a page', subagent_type: 'web-fetch' })
  expect(third.deny ?? third.text).toMatch(/2 agents are already running/)
  expect(qa.deny ?? qa.text).toMatch(/2 agents are already running/)
  expect(explore.deny ?? explore.text).toMatch(/2 agents are already running/)
  expect(lookup.result).toBe('ran')
})

test('Sonnet agents have their own cap of 2, outside the Opus cap', async ($, on) => {
  const opus = { status: 'running', type: 'lane-agent' }
  const sonnet = { status: 'running', type: 'readonly-qa' }
  fakeProject(on, { agents: [opus, opus, opus, sonnet] })
  on('tool.call', { tool: 'Agent' }, () => ({ result: 'ran' }))
  const qa = await $.tool.call({ tool: 'Agent', description: 'x', prompt: 'Read-only QA: x\nContext ceiling: 200K', subagent_type: 'readonly-qa' })
  const lane = await $.tool.call({ tool: 'Agent', description: 'x', prompt: BRIEF, subagent_type: 'lane-agent' })
  expect(qa.result).toBe('ran')
  expect(lane.deny ?? lane.text).toMatch(/2 agents are already running/)
})

test('a third Sonnet agent waits', async ($, on) => {
  const sonnet = { status: 'running', type: 'readonly-qa' }
  fakeProject(on, { agents: [sonnet, sonnet] })
  on('tool.call', { tool: 'Agent' }, () => ({ result: 'ran' }))
  const qa = await $.tool.call({ tool: 'Agent', description: 'x', prompt: 'Read-only QA: x\nContext ceiling: 200K', subagent_type: 'readonly-qa' })
  const lane = await $.tool.call({ tool: 'Agent', description: 'x', prompt: BRIEF, subagent_type: 'lane-agent' })
  expect(qa.deny ?? qa.text).toMatch(/2 Sonnet agents are already running/)
  expect(lane.result).toBe('ran')
})

test('a resting agent leaves its slot free', async ($, on) => {
  const idle = { status: 'idle', type: 'opus-medium' }
  fakeProject(on, { agents: [idle, idle, idle, { status: 'completed', type: 'opus-medium' }] })
  on('tool.call', { tool: 'Agent' }, () => ({ result: 'ran' }))
  const result = await $.tool.call({ tool: 'Agent', description: 'x', prompt: BRIEF, subagent_type: 'lane-agent' })
  expect(result.result).toBe('ran')
})

const CONFLUENCE = 'mcp__claude_ai_Atlassian_MCP__getConfluenceContent'

test('a Confluence page is fetched once a day and served from the cache in between', async ($, on) => {
  const { advance } = fakeProject(on)
  let fetches = 0
  on('tool.call', { tool: CONFLUENCE } as never, () => ((fetches += 1), { result: `page v${fetches}` }))
  const call = () => $.tool.call({ tool: CONFLUENCE, cloudId: 'c', content_id: '1234' } as never)
  const first = await call()
  const second = await call()
  advance(86_400_001)
  const third = await call()
  expect([first.result, second.result, third.result]).toEqual(['page v1', 'page v1', 'page v2'])
  expect(fetches).toBe(2)
})

test('a draft read for an edit is never cached', async ($, on) => {
  fakeProject(on)
  let fetches = 0
  on('tool.call', { tool: CONFLUENCE } as never, () => ((fetches += 1), { result: 'draft' }))
  const call = () => $.tool.call({ tool: CONFLUENCE, cloudId: 'c', content_id: '1', draft: true } as never)
  await call()
  await call()
  expect(fetches).toBe(2)
})

test('the band counts the ledger and the live agents, and hides under a survey', async ($, on) => {
  fakeProject(on, { agents: [{ status: 'running', type: 'opus-medium' }, { status: 'idle', type: 'opus-medium' }] })
  on('turn.complete', () => ({ text: '' }))
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  const band = (hasSurvey: boolean) => $.ui.mount({ plugin: 'engine', component: 'AbovePrompt', surface: 'terminal', props: { hasSurvey, isCollapsed: false, isWorking: false } as never })
  const shown = await band(false)
  const line = await shown.find({ type: 'Text', text: /^APP/ })
  await shown.unmount()
  const hidden = await band(true)
  const none = await hidden.find({ type: 'Text', text: /^APP/ })
  await hidden.unmount()
  expect(line?.text).toBe('APP  agents 1/2  ·  queue 2  ·  API pending 1  ·  backlog 2  ·  waiting on others 1  ·  pending items 3')
  expect(none).toBe(undefined)
})

const fakeRules = (on: On, files: Record<string, string>) => {
  const root = ROOT
  const all: Record<string, string> = { '.claude/status/LEDGER.md': LEDGER, ...files }
  on('env.get', (_, e) => ({ value: ENV[e.name] }))
  on('session.root', () => ({ value: root }))
  on('engine.create', async (_, e, next) => ({ ...(await next(e)), commandLine }))
  on('session.cwd', () => ({ value: `${root}/ios` }))
  on('clock.now', () => ({ value: 1_000_000 }))
  on('agent.list', () => ({ value: [] as never }))
  on('fs.read', (_, e) => {
    const text = all[e.path.slice(root.length + 1)]
    if (text === undefined) throw new Error('missing')
    return { value: text }
  })
  on('fs.list', (_, e) => {
    const dir = `${e.path.slice(root.length + 1)}/`
    const names = new Map<string, 'file' | 'dir'>()
    for (const path of Object.keys(all))
      if (path.startsWith(dir)) {
        const [head = '', ...rest] = path.slice(dir.length).split('/')
        names.set(head, rest.length > 0 ? 'dir' : 'file')
      }
    if (names.size === 0) throw new Error('missing')
    return { value: [...names].map(([name, kind]) => ({ name, kind })) as never }
  })
  on('tool.call', { tool: 'Bash' }, () => ({ result: 'committed' }))
}

const IN_SYNC = {
  'ios/.claude/rules/naming.md': '---\nx: 1\n---\nUse camelCase.\n',
  'ios/.cursor/rules/naming.mdc': '---\nglobs: a\n---\nUse camelCase.\n',
  'ios/.claude/skills/build/SKILL.md': 'build',
  'ios/.cursor/skills/build/SKILL.md': 'build',
}

test('a commit with every copy in sync adds nothing', async ($, on) => {
  fakeRules(on, IN_SYNC)
  const ran = await $.tool.call({ tool: 'Bash', command: 'git -C . commit -F /tmp/m' })
  expect(ran.result).toBe('committed')
  expect(ran.context ?? []).toEqual([])
})

test('a commit reports a changed, a missing and an orphaned copy', async ($, on) => {
  fakeRules(on, {
    ...IN_SYNC,
    'ios/.cursor/rules/naming.mdc': '---\nglobs: a\n---\nUse snake_case.\n',
    'ios/.claude/rules/tests.md': 'Ids only.\n',
    'ios/.cursor/rules/old.mdc': 'gone',
    'ios/.cursor/skills/build/SKILL.md': 'stale',
  })
  const ran = await $.tool.call({ tool: 'Bash', command: 'lane.sh commit /tmp/m' })
  const text = (ran.context ?? []).join('\n')
  expect(text).toContain('ios: .cursor/rules/naming.mdc body differs')
  expect(text).toContain('ios: missing .cursor/rules/tests.mdc')
  expect(text).toContain('ios: .cursor/rules/old.mdc has no .claude/rules/old.md')
  expect(text).toContain('ios: .cursor/skills/build differs')
  expect(text).not.toContain('.roo')
})

test('a repo without skill copies is in sync', async ($, on) => {
  const { 'ios/.cursor/skills/build/SKILL.md': _, ...noCopies } = IN_SYNC
  fakeRules(on, noCopies)
  const ran = await $.tool.call({ tool: 'Bash', command: 'git -C . commit -F /tmp/m' })
  expect(ran.context ?? []).toEqual([])
})

test('a command that is not a commit is not checked', async ($, on) => {
  fakeRules(on, { ...IN_SYNC, 'ios/.cursor/rules/naming.mdc': 'changed' })
  const ran = await $.tool.call({ tool: 'Bash', command: 'git status' })
  expect(ran.context ?? []).toEqual([])
})

for (const [command, why] of [
  [`echo x >> ${STATUS_DIR}/LEDGER.md`, /never appended/],
  [`cat > ~/Projects/app/.claude/status/handoff.md <<'X'\nx\nX`, /only LEDGER\.md and STATUS\.md/],
  [`cp /tmp/a ${STATUS_DIR}/next-plan.md`, /only LEDGER\.md and STATUS\.md/],
  [`cp -f /tmp/a .claude/status/plan.md`, /only LEDGER\.md and STATUS\.md/],
  [`echo x | tee -a .claude/status/STATUS.md`, /never appended/],
] as const)
  test(`the status folder stays two files: ${command.slice(0, 40)}`, async ($, on) => {
    fakeProject(on)
    on('tool.call', { tool: 'Bash' }, () => ({ result: 'ran' }))
    const result = await $.tool.call({ tool: 'Bash', command })
    expect(result.deny ?? result.text).toMatch(why)
  })

test('rewriting LEDGER.md in place passes; a new status file through Write does not', async ($, on) => {
  fakeProject(on)
  on('tool.call', { tool: 'Bash' }, () => ({ result: 'ran' }))
  on('tool.call', { tool: 'Write' }, () => ({ result: 'ran' as never }))
  const shell = await $.tool.call({ tool: 'Bash', command: `python3 -I fix.py > ${STATUS_DIR}/LEDGER.md` })
  const kept = await $.tool.call({ tool: 'Write', file_path: `${STATUS_DIR}/STATUS.md`, content: 'x' })
  const extra = await $.tool.call({ tool: 'Write', file_path: `${STATUS_DIR}/decision-log.md`, content: 'x' })
  expect(shell.result).toBe('ran')
  expect(kept.result).toBe('ran')
  expect(extra.deny ?? extra.text).toMatch(/only LEDGER\.md and STATUS\.md/)
})

test('a lane may not read the status files; the main session may', async ($, on) => {
  fakeProject(on)
  on('tool.call', { tool: 'Read' }, () => ({ result: 'text' as never }))
  const lane = await $.tool.call({ tool: 'Read', file_path: `${STATUS_DIR}/LEDGER.md`, agentId: 'a1' })
  const main = await $.tool.call({ tool: 'Read', file_path: `${STATUS_DIR}/LEDGER.md` })
  expect(lane.deny ?? lane.text).toMatch(/rows are in the brief/)
  expect(main.result).toBe('text')
})

test('a commit in another repo or outside the listed ones is not walked', async ($, on) => {
  fakeRules(on, { ...IN_SYNC, 'ios/.cursor/rules/naming.mdc': 'changed' })
  const ran = await $.tool.call({ tool: 'Bash', command: 'git -C /elsewhere commit -F /tmp/m' })
  expect(ran.context ?? []).toEqual([])
})

test('an agent may not start agents of its own', async ($, on) => {
  fakeProject(on)
  on('tool.call', { tool: 'Agent' }, () => ({ result: 'ran' }))
  const nested = await $.tool.call({ tool: 'Agent', description: 'x', prompt: BRIEF, subagent_type: 'lane-agent', agentId: 'a1' } as never)
  expect(nested.deny ?? nested.text).toMatch(/no agents of their own/)
})

test('a Sonnet type takes only a read-only brief', async ($, on) => {
  fakeProject(on)
  on('tool.call', { tool: 'Agent' }, () => ({ result: 'ran' }))
  const code = await $.tool.call({ tool: 'Agent', description: 'x', prompt: BRIEF, subagent_type: 'readonly-qa' })
  const sweep = await $.tool.call({ tool: 'Agent', description: 'x', prompt: 'Housekeeping: x\nContext ceiling: 200K', subagent_type: 'readonly-qa' })
  expect(code.deny ?? code.text).toMatch(/takes only a brief/)
  expect(sweep.result).toBe('ran')
})

test('agents started side by side cannot pass the cap together', async ($, on) => {
  fakeProject(on, { agents: [{ status: 'running', type: 'lane-agent' }] })
  let release = () => {}
  const gate = new Promise<void>(resolve => (release = resolve))
  on('tool.call', { tool: 'Agent' }, async () => (await gate, { result: 'ran' }))
  const start = () => $.tool.call({ tool: 'Agent', description: 'x', prompt: BRIEF, subagent_type: 'lane-agent' })
  const both = Promise.all([start(), start()])
  release()
  const results = await both
  expect(results.filter(r => r.result === 'ran').length).toBe(1)
  expect(results.filter(r => /already running/.test(r.deny ?? '')).length).toBe(1)
})

test('after a compaction the next main tool result brings STATUS.md and LEDGER.md back whole; earlier and later results do not on the next main tool result', async ($, on) => {
  fakeProject(on)
  const usage = { tokens: 50_000 as number | undefined }
  on('session.usage', () => ({ value: { context: { tokens: usage.tokens } } as never }))
  on('turn.step', async function* (_, e) {
    yield* []
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use' } as never
  })
  on('tool.call', { tool: 'Bash' }, () => ({ result: 'ran' }))
  const step = async () => {
    for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1 })) void _
  }
  await step()
  const before = await $.tool.call({ tool: 'Bash', command: 'ls' })
  usage.tokens = undefined
  await step()
  const after = await $.tool.call({ tool: 'Bash', command: 'ls' })
  const later = await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(before.context ?? []).toEqual([])
  expect((after.context ?? []).join('\n')).toContain('| L-2 | two |')
  expect((after.context ?? []).join('\n')).toContain('| P-03 | c |')
  expect(later.context ?? []).toEqual([])
})
