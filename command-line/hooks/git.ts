import type { CommandLineDialect, CommandLineGit } from '../types'
import { commandName, COMPUTED, parseCommand, skipOptions } from './generated/commandParserUtils'
import { GIT_GLOBAL_VALUED } from './generated/gitSafetyUtils'

// `git -C a -C b` runs in a/b; an absolute -C starts over.
const directoryOf = (globals: string[]): string | undefined => {
  let directory: string | undefined
  globals.forEach((token, index) => {
    const path = token === '-C' ? globals[index + 1] : undefined
    if (path === undefined || path === '') return
    directory = directory === undefined || path.startsWith('/') ? path : `${directory}/${path}`
  })
  return directory
}

export const gitCommands = (source: string, dialect: CommandLineDialect = 'bash'): CommandLineGit[] | undefined => {
  const commands = parseCommand(source, dialect)
  if (commands === undefined) return undefined
  const found: CommandLineGit[] = []
  for (const { tokens, opaque } of commands) {
    if (commandName(tokens[0]) !== 'git') continue
    const index = opaque ? undefined : skipOptions(tokens, 1, GIT_GLOBAL_VALUED)
    const subcommand = index === undefined ? undefined : tokens[index]
    if (index === undefined || subcommand === undefined || subcommand.includes(COMPUTED)) return undefined
    const directory = directoryOf(tokens.slice(1, index))
    found.push({ subcommand: subcommand.toLowerCase(), args: tokens.slice(index + 1), ...(directory === undefined ? {} : { directory }) })
  }
  return found
}
