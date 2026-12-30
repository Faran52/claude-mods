// Generated from linteljs command-parser/constants.ts by scripts/sync-command-line.sh. Do not edit: change linteljs and sync.
// The options that take the next word, by the wrapper they belong to.
export const ENV_VALUED = new Set([
  '-u',
  '--unset',
  '-C',
  '--chdir',
  '-a',
  '--argv0',
  '-P',
]);

export const ENV_FLAGS = new Set([
  '-',
  '-0',
  '--null',
  '-i',
  '--ignore-environment',
  '-v',
  '--debug',
]);

export const POWERSHELL_VALUED = new Set([
  '-configurationname',
  '-custompipename',
  '-executionpolicy',
  '-ex',
  '-ep',
  '-inputformat',
  '-outputformat',
  '-settingsfile',
  '-windowstyle',
  '-workingdirectory',
  '-wd',
  '-version',
]);

export const START_PROCESS_VALUED = new Set([
  '-argumentlist',
  '-args',
  '-credential',
  '-redirectstandarderror',
  '-redirectstandardinput',
  '-redirectstandardoutput',
  '-verb',
  '-windowstyle',
  '-workingdirectory',
]);

export const EXEC_VALUED = new Set(['-a', '--argv0']);

export const SUDO_VALUED = new Set([
  '-u',
  '--user',
  '-g',
  '--group',
  '-h',
  '--host',
  '-p',
  '--prompt',
  '-C',
  '--close-from',
  '-r',
  '--role',
  '-t',
  '--type',
]);

export const TIME_VALUED = new Set([
  '-f',
  '--format',
  '-o',
  '--output',
]);

export const TIMEOUT_VALUED = new Set([
  '-k',
  '--kill-after',
  '-s',
  '--signal',
]);

export const NICE_VALUED = new Set(['-n', '--adjustment']);

export const IONICE_VALUED = new Set([
  '-c',
  '--class',
  '-n',
  '--classdata',
]);

export const STDBUF_VALUED = new Set([
  '-i',
  '--input',
  '-o',
  '--output',
  '-e',
  '--error',
]);

export const CAFFEINATE_VALUED = new Set(['-t', '-w']);

export const DOAS_VALUED = new Set(['-C', '-u']);

export const FLOCK_VALUED = new Set([
  '-E',
  '--conflict-exit-code',
  '-w',
  '--wait',
  '--timeout',
]);

export const WATCH_VALUED = new Set([
  '-n',
  '--interval',
  '-q',
  '--equexit',
]);

export const XARGS_VALUED = new Set([
  '-a',
  '--arg-file',
  '-d',
  '--delimiter',
  '-E',
  '-I',
  '-J',
  '-L',
  '-n',
  '--max-args',
  '-P',
  '--max-procs',
  '-R',
  '-S',
  '-s',
  '--max-chars',
]);
