import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import type { Mark } from '../types'

type Run = { workflowName: string; status: string; conclusion: string }
type Component = { name: string; status: string }

const band = atom({ plugin: 'ci-band', key: 'band' } as const, null)

const REFRESH_MS = 180_000
const STATUS_URL = 'https://www.githubstatus.com/api/v2/components.json'
const SEPARATOR = '  │  '
const GLYPH: Record<Mark, [string, string]> = {
  passed: ['✓', 'green'],
  running: ['◐', 'yellow'],
  failed: ['✗', 'red'],
  none: ['○', 'gray'],
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isRun = (value: unknown): value is Run =>
  isRecord(value) && [value.workflowName, value.status, value.conclusion].every((field) => typeof field === 'string')
const isComponent = (value: unknown): value is Component =>
  isRecord(value) && typeof value.name === 'string' && typeof value.status === 'string'

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const markOf = ({ status, conclusion }: Run): Mark => {
  if (status !== 'completed') return 'running'
  if (conclusion === 'success') return 'passed'
  return ['cancelled', 'neutral', 'skipped'].includes(conclusion) ? 'none' : 'failed'
}

// Without `gh`, a login or a GitHub remote there is nothing to show.
const gh = async ($: Engine, cwd: string, args: string[]) => {
  try {
    const { exitCode, stdout } = await $.process.run(['gh', ...args], { cwd })
    return exitCode === 0 ? stdout.trim() : ''
  } catch {
    return ''
  }
}

const runsOf = async ($: Engine, cwd: string, branch: string, more: string[]) => {
  const args = ['run', 'list', '--branch', branch, '--json', 'workflowName,status,conclusion', ...more]
  const listed = parsed(await gh($, cwd, args))
  return Array.isArray(listed) ? listed.filter(isRun) : []
}

// A named workflow is asked for alone: one that seldom runs is not among the latest runs.
const latestRuns = async ($: Engine, cwd: string, branch: string) => {
  const setting = (await $.env.get('CI_BAND_WORKFLOWS')) ?? ''
  const names = setting.split(',').map((name) => name.trim()).filter((name) => name !== '')
  if (names.length === 0) {
    const runs = await runsOf($, cwd, branch, ['--limit', '30'])
    return runs.filter((run, index) => runs.findIndex(({ workflowName }) => workflowName === run.workflowName) === index)
  }
  const found = await Promise.all(names.map((name) => runsOf($, cwd, branch, ['--workflow', name, '--limit', '1'])))
  return found.flat()
}

const actionsMark = async ($: Engine): Promise<Mark | null> => {
  try {
    const response = await $.http.fetch(STATUS_URL)
    const status = response.ok ? parsed(response.text) : undefined
    const components = isRecord(status) && Array.isArray(status.components) ? status.components : []
    const actions = components.filter(isComponent).find(({ name }) => name === 'Actions')
    if (actions === undefined) return null
    if (actions.status === 'operational') return 'passed'
    return actions.status === 'degraded_performance' ? 'running' : 'failed'
  } catch {
    return null
  }
}

const refresh = async ($: Engine) => {
  const at = await $.clock.now()
  const last = await read($, band)
  if (last !== null && at - last.at < REFRESH_MS) return
  const cwd = await $.session.root()
  const branch = await gh($, cwd, ['repo', 'view', '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name'])
  const latest = branch === '' ? [] : await latestRuns($, cwd, branch)
  const runs = latest.map((run): [string, Mark] => [run.workflowName, markOf(run)])
  // A project with no runs has no use for the state of Actions.
  const actions = runs.length === 0 ? null : await actionsMark($)
  await update($, band, () => ({ at, branch, runs, actions }))
}

export const register: Register = (on) => {
  on('session.attach', async ($, e, next) => {
    const attached = await next(e)
    await refresh($)
    return attached
  })

  on('turn.start', async ($, e, next) => {
    const started = await next(e)
    await refresh($)
    return started
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const state = await read($, band)
    if (e.props.hasSurvey || state === null || state.runs.length === 0) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const mark = (of: Mark) => <Text color={GLYPH[of][1]}>{GLYPH[of][0]}</Text>
    return (
      <Box flexDirection="column">
        <Text>
          {state.branch}
          {state.runs.flatMap(([name, of]) => [`  ${name} `, mark(of)])}
          {state.actions === null ? '' : [<Text dimColor>{SEPARATOR}</Text>, 'actions ', mark(state.actions)]}
        </Text>
        {await next(e)}
      </Box>
    )
  })
}
