// Generated from linteljs constants.ts by scripts/sync-command-line.sh. Do not edit: change linteljs and sync.
// The defaults of the plugin's `context_warn_tokens` and `context_ceiling_tokens` options. A project overrides both
// through its settings env (`CONTEXT_WARN_TOKENS`, `CONTEXT_CEILING_TOKENS`).
export const DEFAULT_CONTEXT_WARN_TOKENS = 130_000;

export const DEFAULT_CONTEXT_CEILING_TOKENS = 150_000;

// The badge and the warning count in thousands: `130K`.
export const TOKENS_PER_K = 1000;

// The last assistant entry sits near the end; one huge tool result past it still fits.
export const TRANSCRIPT_TAIL_BYTES = 4_000_000;

// The first entry's timestamp sits near the start; a long brief still fits.
export const TRANSCRIPT_HEAD_BYTES = 64_000;

export const MS_PER_MINUTE = 60_000;

export const MINUTES_PER_HOUR = 60;

// 256-colour codes: green, amber, red.
export const BADGE_COLOURS = {
  under: 108,
  near: 173,
  over: 167,
} as const;

// 256-colour code for the model badge: steel blue, apart from the context colours.
export const MODEL_BADGE_COLOUR = 110;

// What a check that could not run says: the call is refused rather than let through unchecked.
export const CHECK_FAILED = 'linteljs could not check this call, so it was refused. Try it again.';

// The engine's file calls make no folder, remove nothing and copy no bytes, so those few go to Node, which every
// project the checks guard already runs on.
export const FILE_OPERATION = [
  'const fs = require("node:fs");',
  'const [operation, from, to] = process.argv.slice(1);',
  'if (operation === "mkdir") fs.mkdirSync(from, { recursive: true });',
  'if (operation === "rm") fs.rmSync(from, { force: true });',
  'if (operation === "cp") fs.copyFileSync(from, to);',
].join(' ');
