import type { EngineInterface as Engine, Register } from 'claude-code'

// FORMAT_ON_EDIT in the project's settings env, JSON: a list of rules, the first match wins.
//   [{ "match": "**/*.dart", "skip": ["**/*.g.dart"], "run": ["dart", "format", "{file}"] }]
// `match` and `skip` are globs on the path relative to the project root (`**` any depth, `*` within one folder,
// `{a,b}` either); `run` is the command, `{file}` the edited file's absolute path, run from the project root.
type Rule = { match: RegExp[]; skip: RegExp[]; run: string[] }

const TIMEOUT_MS = 60_000

const globToRegExp = (glob: string) => {
  let source = ''
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i] ?? ''
    if (c === '*' && glob[i + 1] === '*') {
      source += glob[i + 2] === '/' ? '(?:.*/)?' : '.*'
      i += glob[i + 2] === '/' ? 2 : 1
    } else if (c === '*') source += '[^/]*'
    else if (c === '?') source += '[^/]'
    else if (c === '{') source += '(?:'
    else if (c === '}') source += ')'
    else if (c === ',') source += '|'
    else source += c.replace(/[.+^$()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${source}$`)
}

const strings = (value: unknown) =>
  (Array.isArray(value) ? value : typeof value === 'string' ? [value] : []).filter(
    (v): v is string => typeof v === 'string' && v !== '',
  )

// A rule that does not parse is left out, never guessed at.
const parse = (text: string | undefined): Rule[] => {
  if (text === undefined || text.trim() === '') return []
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  return raw.flatMap(entry => {
    if (typeof entry !== 'object' || entry === null) return []
    const { match, skip, run } = entry as Record<string, unknown>
    const command = strings(run)
    const patterns = strings(match)
    if (command.length === 0 || patterns.length === 0) return []
    return [{ match: patterns.map(globToRegExp), skip: strings(skip).map(globToRegExp), run: command }]
  })
}

// The setting rarely changes, so its parse is kept until the text differs.
let cached: { text: string | undefined; rules: Rule[] } | null = null

const rulesOf = async ($: Engine) => {
  const text = await $.env.get('FORMAT_ON_EDIT')
  if (cached === null || cached.text !== text) cached = { text, rules: parse(text) }
  return cached.rules
}

const format = async ($: Engine, path: string | undefined) => {
  if (path === undefined || path === '') return
  const rules = await rulesOf($)
  if (rules.length === 0) return
  const root = await $.session.root()
  const absolute = path.startsWith('/') ? path : `${root}/${path}`
  if (!absolute.startsWith(`${root}/`)) return
  const relative = absolute.slice(root.length + 1)
  const rule = rules.find(r => r.match.some(m => m.test(relative)) && !r.skip.some(s => s.test(relative)))
  if (rule === undefined) return
  try {
    await $.process.run(
      rule.run.map(arg => arg.replaceAll('{file}', absolute)),
      { cwd: root, timeoutMs: TIMEOUT_MS },
    )
  } catch {
    // A formatter that is missing or fails leaves the file as written; the commit hook still checks format.
  }
}

export const register: Register = on => {
  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const done = await next(e)
    if (done.deny === undefined && done.isError !== true) await format($, e.file_path)
    return done
  })

  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const done = await next(e)
    if (done.deny === undefined && done.isError !== true) await format($, e.file_path)
    return done
  })
}
