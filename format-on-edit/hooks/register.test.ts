import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

const ROOT = '/work/app'
const RULES = JSON.stringify([
  { match: '**/*.dart', skip: ['**/*.g.dart', '**/*.freezed.dart'], run: ['dart', 'format', '{file}'] },
  { match: ['src/**/*.{ts,tsx}'], run: ['prettier', '--write', '{file}'] },
])

const fake = (on: On, rules: string | undefined = RULES, failing = false, refused = false) => {
  const runs: { argv: readonly string[]; cwd?: string }[] = []
  on('env.get', (_, e) => ({ value: e.name === 'FORMAT_ON_EDIT' ? rules : undefined }))
  on('session.root', () => ({ value: ROOT }))
  on('process.run', (_, e) => {
    runs.push({ argv: e.argv, cwd: e.init?.cwd })
    if (failing) throw new Error('not found')
    return { value: { exitCode: 0, stdout: '', stderr: '' } as never }
  })
  on('tool.call', { tool: 'Edit' }, () => (refused ? { deny: 'no' } : { result: 'edited' }))
  on('tool.call', { tool: 'Write' }, () => ({ result: 'written' }))
  return runs
}

const edit = (file_path: string) => ({ tool: 'Edit' as const, file_path, old_string: 'a', new_string: 'b' })

test('an edited file matching a rule runs its command with the absolute path, from the root', async ($, on) => {
  const runs = fake(on)
  const done = await $.tool.call(edit(`${ROOT}/lib/a/b.dart`))
  expect(done.result).toBe('edited')
  expect(runs).toEqual([{ argv: ['dart', 'format', `${ROOT}/lib/a/b.dart`], cwd: ROOT }])
})

test('a skipped pattern, an unmatched file and a file outside the root run nothing', async ($, on) => {
  const runs = fake(on)
  await $.tool.call(edit(`${ROOT}/lib/a.g.dart`))
  await $.tool.call(edit(`${ROOT}/README.md`))
  await $.tool.call(edit('/elsewhere/x.dart'))
  expect(runs).toEqual([])
})

test('braces, a relative path and a write match too; the first matching rule wins', async ($, on) => {
  const runs = fake(on)
  await $.tool.call({ tool: 'Write', file_path: 'src/ui/view.tsx', content: 'x' })
  await $.tool.call(edit(`${ROOT}/top.dart`))
  expect(runs.map(r => r.argv)).toEqual([
    ['prettier', '--write', `${ROOT}/src/ui/view.tsx`],
    ['dart', 'format', `${ROOT}/top.dart`],
  ])
})

test('no setting, or one that does not parse, runs nothing', async ($, on) => {
  const runs = fake(on, '[{ broken')
  await $.tool.call(edit(`${ROOT}/lib/a.dart`))
  expect(runs).toEqual([])
})

test('a failing formatter never fails the edit', async ($, on) => {
  const runs = fake(on, RULES, true)
  const done = await $.tool.call(edit(`${ROOT}/lib/a.dart`))
  expect(done.result).toBe('edited')
  expect(runs.length).toBe(1)
})

test('a refused edit is not formatted', async ($, on) => {
  const runs = fake(on, RULES, false, true)
  const done = await $.tool.call(edit(`${ROOT}/lib/a.dart`))
  expect(done.deny).toBe('no')
  expect(runs).toEqual([])
})
