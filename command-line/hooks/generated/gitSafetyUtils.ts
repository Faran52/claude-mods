// Generated from linteljs utils/gitSafetyUtils.ts by scripts/sync-command-line.sh. Do not edit: change linteljs and sync.
// A guard cannot vouch for what it cannot read, so an unreadable command is denied.
import {
  commandName,
  COMPUTED,
  type Dialect,
  GROUP,
  isAssignment,
  parseCommand,
  type ParsedCommand,
  skipOptions,
} from './commandParserUtils';

interface GitCall {
  // The options before the subcommand.
  globals: string[];
  subcommand: string | undefined;
  operands: string[];
}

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
const HOOKS_OFF = '`HUSKY=0` and moving `core.hooksPath` are banned: they skip the hooks that gate every commit and '
  + 'push. Fix what the hook reports and run the command again without them.';
const UNREADABLE_REASON = 'The git safety guard could not read this command, so it cannot rule out a banned git '
  + 'operation (stash, reset, --no-verify, --amend, add -A). Run git on its own line, without a substitution in a '
  + 'command that writes (a commit message in double quotes may hold one), unbalanced quotes, shells nested deeper '
  + 'than eight, or PowerShell subexpressions and Start-Process around it. For `git add`, name each path in the '
  + 'command: `git add <path>...`.';

const beforeSeparator = (arguments_: string[]): string[] => {
  const separator = arguments_.indexOf('--');
  return separator === -1 ? arguments_ : arguments_.slice(0, separator);
};

// Git takes any unambiguous prefix of a long option, so `--amen` is `--amend`.
const isLongOption = (argument: string, option: string, shortest: number): boolean => {
  return argument.length >= shortest && option.startsWith(argument);
};

const PATHSPEC_MAGIC = /^:(?:\([^)]*\)|[!/^]*)/u;

const PATHSPEC_EXCLUDES = /^:(?:\([^)]*exclude[^)]*\)|\/?[!^])/u;

// `./.`, `*`, `../..` and `:(top)**` all name a whole tree: every step of the path is a dot or a bare wildcard.
const isWholeTree = (pathspec: string): boolean => {
  return pathspec
    .replaceAll('\\', '/')
    .replace(PATHSPEC_MAGIC, '')
    .split('/')
    .every((step) => {
      return /^(?:\.{0,2}|\*+|\$\{?PWD\}?)$/u.test(step);
    });
};

const ADD_ALL_OPTIONS: [string, number][] = [
  ['--all', '--a'.length],
  ['--no-ignore-removal', '--no-i'.length],
];

const addIsBanned = (arguments_: string[]): boolean => {
  const options = beforeSeparator(arguments_);
  const excluded = arguments_
    .filter((argument) => {
      return PATHSPEC_EXCLUDES.test(argument);
    });
  const others = arguments_
    .filter((argument) => {
      return !excluded.includes(argument);
    });
  const paths = others
    .filter((argument) => {
      return !argument.startsWith('-');
    });

  // An exclusion alone stands for everything but what it names.
  return (excluded.length > 0 && paths.length === 0) || others.some(isWholeTree) || options
    .some((argument) => {
      const isAll = ADD_ALL_OPTIONS
        .some(([option, shortest]) => {
          return isLongOption(argument, option, shortest);
        });

      return isAll || (/^-[^-]/u.test(argument) && argument.includes('A'));
    });
};

// `-n` is `--no-verify` for commit, alone or in a cluster such as `-anm`; after an option that takes a value, the
// rest of the cluster is that value.
const hasShortNoVerify = (options: string[]): boolean => {
  return options
    .some((option) => {
      return /^-(?!-)[^CFcmt]*n/u.test(option);
    });
};

// `-m <message>`, alone or ending a cluster such as `-am`, and `-F <file>`.
const MESSAGE_OPTION = /^(?:-[^-CFcmt]*[Fm]|--message|--file)$/u;

const takesMessage = (option: string): boolean => {
  return MESSAGE_OPTION.test(option);
};

const JOINED_MESSAGE = /^(?:-[Fm]|--message=|--file=)/u;

const gitCallOf = (tokens: string[]): GitCall | undefined => {
  const index = skipOptions(tokens, 1, GIT_GLOBAL_VALUED);

  if (index === undefined) {
    return undefined;
  }

  const call: GitCall = {
    globals: tokens.slice(1, index),
    subcommand: tokens[index]?.toLowerCase(),
    operands: tokens.slice(index + 1),
  };

  return call;
};

const isComputed = (token: string | undefined): boolean => {
  return token === GROUP || token?.includes(COMPUTED) === true;
};

// A substituted commit message is the one computed operand no banned flag can hide in.
const hasComputedOperand = (operands: string[]): boolean => {
  return operands
    .some((operand, index) => {
      const before = operands.slice(index - 1, index);

      return isComputed(operand)
        && !before.some(takesMessage)
        && !JOINED_MESSAGE.test(operand);
    });
};

// Subcommands with no banned form, so nothing a substitution leaves in their operands can be one.
const NEVER_BANNED = new Set<string | undefined>([
  'blame',
  'branch',
  'cat-file',
  'check-ignore',
  'checkout',
  'cherry',
  'cherry-pick',
  'clone',
  'describe',
  'diff',
  'diff-index',
  'diff-tree',
  'fetch',
  'for-each-ref',
  'grep',
  'log',
  'ls-files',
  'ls-remote',
  'ls-tree',
  'merge-base',
  'mv',
  'name-rev',
  'range-diff',
  'restore',
  'rev-list',
  'rev-parse',
  'revert',
  'rm',
  'shortlog',
  'show',
  'show-ref',
  'status',
  'switch',
  'tag',
  'worktree',
]);

const HOOKS_PATH = /core\.hookspath/iu;

const skipsHooks = (word: string): boolean => {
  return word === 'HUSKY=0' || HOOKS_PATH.test(word);
};

const isComputedHusky = (assignment: string): boolean => {
  return assignment.startsWith('HUSKY=') && isComputed(assignment);
};

const EXPORTS = new Set([
  'declare',
  'export',
  'set',
  'typeset',
]);

const POWERSHELL_VARIABLE = /^\$env:(\w+)=/iu;

const ITEM_SETTERS = new Set([
  'new-item',
  'ni',
  'set-content',
  'set-item',
  'si',
]);

const HUSKY_ITEM = /^(?:-\w+:)?env:[/\\]?husky$/iu;

const ZERO = /^(?:-\w+:)?0$/u;

// `Set-Item env:HUSKY 0`, PowerShell's other way to set a variable, its parameters named or not.
const setsHuskyItem = (tokens: string[]): boolean => {
  const setsHusky = tokens
    .some((token) => {
      return HUSKY_ITEM.test(token);
    });

  return setsHusky && tokens
    .some((token) => {
      return ZERO.test(token);
    });
};

// `export HUSKY=0` and `$env:HUSKY = '0'` set it for every command after.
const exportsHooksOff = ({ tokens }: ParsedCommand): boolean => {
  const name = commandName(tokens[0]);

  if (ITEM_SETTERS.has(name)) {
    return setsHuskyItem(tokens);
  }

  const assignment = tokens
    .join('')
    .replace(POWERSHELL_VARIABLE, '$1=');
  const words = EXPORTS.has(name) ? tokens.slice(1) : [assignment];

  return words
    .some((word) => {
      return isAssignment(word) && skipsHooks(word);
    });
};

const CONFIG_WRITE = /^(?:set|unset|--add|--replace-all|--unset|--unset-all)$/u;

// Reading the key is fine: `git config core.hooksPath` and `--get`.
const configMovesHooks = (operands: string[]): boolean => {
  const key = operands
    .findIndex((operand) => {
      return HOOKS_PATH.test(operand);
    });

  return key !== -1 && operands
    .some((operand, index) => {
      return CONFIG_WRITE.test(operand) || (index > key && !operand.startsWith('-'));
    });
};

const ESCAPED_QUOTE = String.raw`'\''`;

const quoted = (word: string): string => {
  const escaped = word.replaceAll("'", ESCAPED_QUOTE);

  return `'${escaped}'`;
};

const COMMAND_AFTER = new Map<string | undefined, string>([
  ['bisect', 'run'],
  ['submodule', 'foreach'],
]);

const REBASE_EXEC = /^(?:-[a-wyz]*x|--exec(?:=|$))/u;

// The shell commands git runs itself: `rebase --exec`, `bisect run` and `submodule foreach`.
const commandsRunBy = ({ subcommand, operands }: GitCall): string[] => {
  if (subcommand === 'rebase') {
    const entries = [...operands.entries()];

    return entries
      .filter(([, operand]) => {
        return REBASE_EXEC.test(operand);
      })
      .flatMap(([index, operand]) => {
        const joined = operand.replace(REBASE_EXEC, '');

        return joined === '' ? operands.slice(index + 1, index + 2) : joined;
      });
  }

  const after = COMMAND_AFTER.get(subcommand);
  const start = operands
    .findIndex((operand) => {
      return operand === after;
    });
  const words = operands
    .filter((word, index) => {
      return start !== -1 && index > start && word !== '--recursive';
    });

  const line = words
    .map(quoted)
    .join(' ');
  const lines = [line];

  return words.length === 1 ? words : lines;
};

const subcommandVerdict = ({ subcommand, operands }: GitCall): string | undefined => {
  const options = beforeSeparator(operands);

  if (subcommand === 'stash') {
    return STASH;
  }

  if (subcommand === 'reset') {
    return RESET;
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

  if ((subcommand === 'add' || subcommand === 'stage') && addIsBanned(operands)) {
    return ADD_ALL;
  }

  return subcommand === 'config' && configMovesHooks(operands) ? HOOKS_OFF : undefined;
};

const gitVerdict = (parsed: ParsedCommand): string | undefined => {
  const {
    tokens,
    opaque,
    environment,
  } = parsed;
  const name = commandName(tokens[0]);

  if (name.includes(COMPUTED)) {
    return UNREADABLE_REASON;
  }

  if (name !== 'git') {
    return exportsHooksOff(parsed) ? HOOKS_OFF : undefined;
  }

  const call = gitCallOf(tokens);

  if (call === undefined) {
    return UNREADABLE_REASON;
  }

  const {
    globals,
    subcommand,
    operands,
  } = call;
  // Unquoted, a computed global option may hold the subcommand itself.
  const isKnown = !opaque || !globals.some(isComputed);

  if (isKnown && NEVER_BANNED.has(subcommand)) {
    return undefined;
  }

  const verdict = subcommandVerdict(call);

  if (verdict !== undefined) {
    return verdict;
  }

  const settings = [...environment, ...globals];

  if (settings.some(skipsHooks)) {
    return HOOKS_OFF;
  }

  const isUnreadable = opaque || environment.some(isComputedHusky) || hasComputedOperand(operands);

  return isUnreadable || isComputed(subcommand) ? UNREADABLE_REASON : undefined;
};

// Every command in the line, with the ones git runs itself.
const commandsOf = (source: string, dialect: Dialect): ParsedCommand[] | undefined => {
  const commands = parseCommand(source, dialect);

  if (commands === undefined) {
    return undefined;
  }

  const every: ParsedCommand[] = [];

  for (const parsed of commands) {
    const call = commandName(parsed.tokens[0]) === 'git' ? gitCallOf(parsed.tokens) : undefined;
    const run = call === undefined ? [] : commandsRunBy(call);

    every.push(parsed);

    for (const command of run) {
      const nested = commandsOf(command, 'bash');

      if (nested === undefined) {
        return undefined;
      }

      every.push(...nested);
    }
  }

  return every;
};

export const gitSafetyReason = (command: string, dialect: Dialect): string | undefined => {
  const commands = commandsOf(command, dialect);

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
        .replaceAll(COMPUTED, '$(...)')
        .replaceAll(GROUP, '(...)')}\`. ${verdict}`;
    }
  }

  return unreadable ? UNREADABLE_REASON : undefined;
};
