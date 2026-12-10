export type CommandLineDialect = 'bash' | 'powershell'

// One simple command a line runs, wrappers such as `env`, `command` and `bash -c` unwrapped. `opaque` means part of
// it is computed where it runs, so nothing can vouch for what it is.
export type CommandLineCommand = { tokens: [string, ...string[]]; opaque: boolean }

// One git command: the subcommand and what follows it, and the folder its `-C` options name (joined, as written).
export type CommandLineGit = { subcommand: string; args: string[]; directory?: string }

// Calls on a noun cross the engine, so each resolves asynchronously.
export type CommandLine = {
  // Every simple command the line runs, or undefined when the line cannot be read.
  parse: (source: string, dialect?: CommandLineDialect) => Promise<CommandLineCommand[] | undefined>
  // The git commands the line runs, or undefined when the line, or a git command in it, cannot be read.
  git: (source: string, dialect?: CommandLineDialect) => Promise<CommandLineGit[] | undefined>
  // Why the line must not run: git stash, reset, --no-verify, --amend or a whole-tree add, or an unreadable line.
  gitSafetyReason: (source: string, dialect?: CommandLineDialect) => Promise<string | undefined>
}

declare module 'claude-code' {
  interface EngineInterface {
    commandLine: CommandLine
  }
}
