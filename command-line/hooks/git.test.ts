import { expect, test } from 'claude-code/testing'
import { parseCommand } from './generated/commandParserUtils'
import { gitSafetyReason } from './generated/gitSafetyUtils'
import { gitCommands } from './git'

test('reads git through global options, wrappers and nested shells', () => {
  expect(gitCommands('git -c a=b --no-pager -C repo commit -F m.txt')).toEqual([
    { subcommand: 'commit', args: ['-F', 'm.txt'], directory: 'repo' },
  ])
  expect(gitCommands(`env X=1 bash -c 'command /usr/bin/git push origin main'`)).toEqual([
    { subcommand: 'push', args: ['origin', 'main'] },
  ])
  expect(gitCommands('echo "git stash" && ls')).toEqual([])
  expect(gitCommands('git -C a -C b/c status')).toEqual([{ subcommand: 'status', args: [], directory: 'a/b/c' }])
  expect(gitCommands('git -C a -C /abs status')).toEqual([{ subcommand: 'status', args: [], directory: '/abs' }])
})

test('an unreadable line or git command reads as undefined', () => {
  expect(gitCommands('git "unclosed')).toBeUndefined()
  expect(gitCommands('git $(echo stash)')).toBeUndefined()
})

test('gitSafetyReason refuses the banned operations, however they are spelled', () => {
  for (const line of ['git --no-pager stash', 'git commit -n -F m', 'git commit --amen -F m', 'git add :/', 'git reset'])
    expect(gitSafetyReason(line, 'bash')).toBeDefined()
  for (const line of ['git status', 'git add src/a.ts', 'git commit -F m.txt', 'echo "git stash"'])
    expect(gitSafetyReason(line, 'bash')).toBeUndefined()
})

test('parse splits a line into its simple commands', () => {
  expect(parseCommand('a 1 && b "2 3"; c', 'bash')?.map(c => c.tokens)).toEqual([['a', '1'], ['b', '2 3'], ['c']])
})
