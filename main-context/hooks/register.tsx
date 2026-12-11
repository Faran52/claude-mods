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

const inK = (tokens: number) => `${String(Math.floor(tokens / TOKENS_PER_K))}K`;

const tokensOf = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

// The point where auto-compaction runs sits below the compaction window by the engine's reserve, so the badge shows
// that point rather than the window. It moves only with the model, and the breakdown that carries it counts the whole
// conversation, so it is read once per model, not on every step.
const thresholds = new Map<string, number | null>();

const thresholdOf = async ($: Engine, model: string): Promise<number | null> => {
  const cached = thresholds.get(model);
  if (cached !== undefined) return cached;
  const { context } = await $.session.usage({ breakdown: 'summary' });
  const threshold = context.breakdown?.isAutoCompactEnabled === true ? (context.breakdown.autoCompactThreshold ?? null) : null;
  thresholds.set(model, threshold);
  return threshold;
};

const refresh = async ($: Engine) => {
  const [{ context }, model] = await Promise.all([$.session.usage(), $.session.model()]);
  const compactAt = await thresholdOf($, model);
  await update($, badge, () => ({ tokens: context.tokens ?? 0, compactAt, model: modelNameOf(model) }));
};

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    const started = await next(e);
    await refresh($);
    return started;
  });

  // The context moves only when the main loop takes a step, so the badge follows steps and turn ends, not a timer.
  on('turn.step', async function* ($, e, next) {
    const stepped = yield* next(e);
    if (e.agentId === undefined) await refresh($);
    return stepped;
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
        <Text color={colour}>{`[CTX ${inK(current.tokens)}${current.compactAt === null ? '' : `/${inK(current.compactAt)}`}]`}</Text>
        <Text color={COLOURS.model}>{` [${current.model}]  `}</Text>
        {await next(e)}
      </Box>
    );
  });
};
