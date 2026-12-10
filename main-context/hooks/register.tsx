import { atom, read, update } from 'claude-code';
import type { EngineInterface as Engine, Register } from 'claude-code';

const badge = atom({ plugin: 'main-context', key: 'badge' } as const, null);

const TOKENS_PER_K = 1000;
const DEFAULT_WARN = 130_000;
const DEFAULT_CEILING = 150_000;
const COLOURS = { under: '#87af87', near: '#d7875f', over: '#d75f5f', model: '#87afd7' } as const;

// `claude-opus-5-5[1m]`, Vertex's `claude-opus-5-5@20261001` and Bedrock's `us.anthropic.claude-opus-5-5-v1:0` all read
// `OPUS 5.5`; anything else is shown as given.
const modelNameOf = (id: string): string => {
  const match = /^(?:[a-z]+\.)*(?:anthropic\.)?claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?=-|\[|@|$)/u.exec(id);
  if (match === null) return id;
  const [, family = '', major = '', minor] = match;
  return minor === undefined ? `${family.toUpperCase()} ${major}` : `${family.toUpperCase()} ${major}.${minor}`;
};

const tokensOf = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const refresh = async ($: Engine) => {
  const [{ context }, model] = await Promise.all([$.session.usage(), $.session.model()]);
  await update($, badge, () => ({ tokens: context.tokens ?? 0, model: modelNameOf(model) }));
};

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    const started = await next(e);
    await refresh($);
    return started;
  });

  // The context moves only when the main loop takes a step or compacts, so the badge follows those, not a timer.
  on('turn.step', async function* ($, e, next) {
    const stepped = yield* next(e);
    if (e.agentId === undefined) await refresh($);
    return stepped;
  });

  on('session.compact', async ($, e, next) => {
    const done = await next(e);
    if (e.agentId === undefined) await refresh($);
    return done;
  });

  on('turn.complete', async ($, e, next) => {
    const done = await next(e);
    if (e.agentId === undefined) await refresh($);
    return done;
  });

  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    const current = await read($, badge);
    if (current === null) return next(e);
    const warn = tokensOf((await $.env.get('MAIN_CONTEXT_WARN_TOKENS')) ?? (await $.env.get('CONTEXT_WARN_TOKENS')), DEFAULT_WARN);
    const ceiling = tokensOf((await $.env.get('MAIN_CONTEXT_CEILING_TOKENS')) ?? (await $.env.get('CONTEXT_CEILING_TOKENS')), DEFAULT_CEILING);
    const colour = current.tokens < warn ? COLOURS.under : current.tokens < ceiling ? COLOURS.near : COLOURS.over;
    const { Box, Text } = $.ui.resolve(e);
    return (
      <Box flexDirection="row">
        <Text color={colour}>{`[CTX ${String(Math.floor(current.tokens / TOKENS_PER_K))}K]`}</Text>
        <Text color={COLOURS.model}>{` [${current.model}]  `}</Text>
        {await next(e)}
      </Box>
    );
  });
};
