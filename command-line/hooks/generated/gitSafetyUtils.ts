// Generated from linteljs utils/gitSafetyUtils.ts by scripts/sync-command-line.sh. Do not edit: change linteljs and sync.
// A guard cannot vouch for what it cannot read, so an unreadable command is denied.
import {
  commandName,
  COMPUTED,
  type Dialect,
  parseCommand,
  type ParsedCommand,
  skipOptions,
} from './commandParserUtils';

export const GIT_GLOBAL_VALUED = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--exec-path',
  '--super-prefix',
  '--config-env',
]);

const STASH = '`git stash` is banned: a concurrent session\'s lint-staged backup stash can take your changes with it. '
  + 'Stage explicit paths instead, and for a baseline check use a throwaway `git worktree add` at HEAD.';
const RESET = '`git reset` is banned: it rewrites the index or the working tree wholesale. Unstage a file with '
  + '`git restore --staged <path>`, and for a baseline check use a throwaway `git worktree add` at HEAD.';
const NO_VERIFY = '`--no-verify` is banned: it skips the hooks that gate every commit and push. Fix what the hook '
  + 'reports and run the command again without it.';
const AMEND = '`git commit --amend` is banned: it rewrites the last commit rather than '
  + 'recording a new one. Make a new commit instead.';
const ADD_ALL = '`git add -A`, `--all` and `.` are banned: they stage files that are not yours. Stage explicit '
  + 'paths: `git add <path>...`.';
const UNREADABLE_REASON = 'The git safety guard could not read this command, so it cannot rule out a banned git '
  + 'operation (stash, reset, --no-verify, --amend, add -A). Run git on its own line, without unbalanced quotes, '
  + 'shells nested deeper than eight, or PowerShell subexpressions, script blocks and Start-Process around it.';

const beforeSeparator = (arguments_: string[]): string[] => {
  const separator = arguments_.indexOf('--');
  return separator === -1 ? arguments_ : arguments_.slice(0, separator);
};

// Git takes any unambiguous prefix of a long option, so `--amen` is `--amend`.
const isLongOption = (argument: string, option: string, shortest: number): boolean => {
  return argument.length >= shortest && option.startsWith(argument);
};

// Pathspecs that name the whole tree: `.`, `./`, `:/` and `:(top)`, with or without a trailing `.`.
const WHOLE_TREE = /^(?:\.\/?|:\/\.?|:\(top\)\.?)$/u;

const addIsBanned = (arguments_: string[]): boolean => {
  const options = beforeSeparator(arguments_);
  return arguments_
    .some((argument) => {
      return WHOLE_TREE.test(argument);
    }) || options
    .some((argument) => {
      return isLongOption(argument, '--all', '--al'.length) || (/^-[^-]/u.test(argument) && argument.includes('A'));
    });
};

// Short commit options that take a value: the rest of a cluster after one of them is that value.
const COMMIT_VALUED_SHORT = new Set([
  'm',
  'F',
  'c',
  'C',
  't',
]);

// `-n` is `--no-verify` for commit, alone or in a cluster such as `-anm`.
const hasShortNoVerify = (options: string[]): boolean => {
  return options
    .some((option) => {
      if (!/^-[^-]/u.test(option)) {
        return false;
      }

      for (const flag of option.slice(1)) {
        if (flag === 'n') {
          return true;
        }

        if (COMMIT_VALUED_SHORT.has(flag)) {
          return false;
        }
      }

      return false;
    });
};

const MESSAGE_VALUED = new Set<string | undefined>([
  '-m',
  '--message',
  '-F',
  '--file',
]);

// A substituted commit message is the one computed operand no banned flag can hide in.
const hasComputedOperand = (operands: string[]): boolean => {
  return operands
    .some((operand, index) => {
      return operand.includes(COMPUTED)
        && !MESSAGE_VALUED.has(operands[index - 1])
        && !/^(?:-m|--message=)/u.test(operand);
    });
};

const gitVerdict = ({ tokens, opaque }: ParsedCommand): string | undefined => {
  const name = commandName(tokens[0]);

  if (name.includes(COMPUTED)) {
    return UNREADABLE_REASON;
  }

  if (name !== 'git') {
    return undefined;
  }

  const index = opaque ? undefined : skipOptions(tokens, 1, GIT_GLOBAL_VALUED);

  if (index === undefined) {
    return UNREADABLE_REASON;
  }

  const subcommand = tokens[index]?.toLowerCase();
  const operands = tokens.slice(index + 1);
  const options = beforeSeparator(operands);

  if (subcommand === 'stash') {
    return STASH;
  }

  if (subcommand === 'reset') {
    return RESET;
  }

  if (subcommand?.includes(COMPUTED) === true || hasComputedOperand(operands)) {
    return UNREADABLE_REASON;
  }

  if (options
    .some((option) => {
      return isLongOption(option, '--no-verify', '--no-veri'.length);
    }) || (subcommand === 'commit' && hasShortNoVerify(options))) {
    return NO_VERIFY;
  }

  if (subcommand === 'commit' && options
    .some((option) => {
      return isLongOption(option, '--amend', '--am'.length);
    })) {
    return AMEND;
  }

  if (subcommand === 'add' && addIsBanned(operands)) {
    return ADD_ALL;
  }

  return undefined;
};

export const gitSafetyReason = (command: string, dialect: Dialect): string | undefined => {
  const commands = parseCommand(command, dialect);

  if (commands === undefined) {
    return UNREADABLE_REASON;
  }

  let unreadable = false;

  for (const parsed of commands) {
    const verdict = gitVerdict(parsed);

    if (verdict === UNREADABLE_REASON) {
      unreadable = true;
    }
    else if (verdict !== undefined) {
      return `Blocked \`${parsed.tokens
        .join(' ')
        .replaceAll(COMPUTED, '$(...)')}\`. ${verdict}`;
    }
  }

  return unreadable ? UNREADABLE_REASON : undefined;
};
