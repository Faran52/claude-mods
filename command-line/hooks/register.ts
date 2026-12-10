import type { Register } from 'claude-code'
import type { CommandLine } from '../types'
import { parseCommand } from './generated/commandParserUtils'
import { gitSafetyReason } from './generated/gitSafetyUtils'
import { gitCommands } from './git'

// Exported so a dependent mod's tests can lay the real noun beneath it.
export const commandLine: CommandLine = {
  parse: async (source, dialect = 'bash') => parseCommand(source, dialect),
  git: async (source, dialect) => gitCommands(source, dialect),
  gitSafetyReason: async (source, dialect = 'bash') => gitSafetyReason(source, dialect),
}

export const register: Register = on => {
  on('engine.create', async ($, e, next) => {
    const beneath = await next(e)
    return { ...beneath, commandLine }
  })
}
