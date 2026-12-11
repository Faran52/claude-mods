import type { On } from 'claude-code';
import type { Engine } from 'claude-code/testing';
import { expect, test } from 'claude-code/testing';

const HINT = { plugin: 'engine', component: 'PromptHint', props: { isDraft: false, isWorking: false, hint: 'engine hint' }, surface: 'terminal' } as const;
const COLOURS = { under: '#87af87', near: '#d7875f', over: '#d75f5f', model: '#87afd7' };

type Session = { tokens: number | undefined; model: string; env: Record<string, string>; timers: number[]; compactAt?: number; breakdowns: number };

const fakeSession = (on: On, given: Partial<Session> = {}): Session => {
  const session: Session = { tokens: 12_345, model: 'claude-opus-5-5[1m]', env: {}, timers: [], breakdowns: 0, ...given };
  on('session.start', (_, e) => ({ cwd: e.cwd }));
  on('session.usage', (_, e) => {
    const context = { tokens: session.tokens, window: 200_000 };
    if (e.breakdown === undefined) return { value: { startedAt: 0, context, rateLimits: [] } };
    session.breakdowns += 1;
    const breakdown = { isAutoCompactEnabled: session.compactAt !== undefined, autoCompactThreshold: session.compactAt };
    return { value: { startedAt: 0, context: { ...context, breakdown }, rateLimits: [] } };
  });
  on('session.model', () => ({ value: session.model }));
  on('env.get', (_, e) => ({ value: session.env[e.name] }));
  on('ui.status', () => ({ value: undefined }));
  on('clock.every', (_, e) => {
    session.timers.push(e.ms);
    return { value: undefined };
  });
  on('turn.complete', () => ({ text: '' }));
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e);
    return <Text>engine hint</Text>;
  });
  return session;
};

const start = ($: Engine) => $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
const endTurn = ($: Engine) => $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' });

const badgeOf = async ($: Engine) => {
  const ui = await $.ui.mount(HINT);
  const context = await ui.find({ type: 'Text', text: /\[CTX/ });
  const model = await ui.find({ type: 'Text', text: /^ \[/ });
  const beneath = await ui.find({ type: 'Text', text: /engine hint/ });
  await ui.unmount();
  return { context, model, beneath };
};

test('draws nothing of its own before the session starts', async ($, on) => {
  fakeSession(on);
  const { context, beneath } = await badgeOf($);
  expect(context).toBeUndefined();
  expect(beneath?.text).toBe('engine hint');
});

test('badges the context in thousands and the model, ahead of the hint beneath', async ($, on) => {
  fakeSession(on);
  await start($);
  const { context, model, beneath } = await badgeOf($);
  expect(context?.text).toBe('[CTX 12K]');
  expect(model?.text).toBe(' [OPUS 5.5]  ');
  expect(beneath?.text).toBe('engine hint');
});

test('reads a context the engine has not measured as zero', async ($, on) => {
  fakeSession(on, { tokens: undefined });
  await start($);
  expect((await badgeOf($)).context?.text).toBe('[CTX 0K]');
});

for (const [id, name] of [
  ['claude-opus-5-5[1m]', 'OPUS 5.5'],
  ['claude-fable-5-2', 'FABLE 5.2'],
  ['claude-sonnet-5', 'SONNET 5'],
  ['claude-haiku-5-5-20261001', 'HAIKU 5.5'],
  ['claude-opus-5-20261001', 'OPUS 5'],
  ['claude-haiku-5-5@20261001', 'HAIKU 5.5'],
  ['us.anthropic.claude-opus-5-5-v1:0', 'OPUS 5.5'],
  ['gpt-oss', 'gpt-oss'],
] as const) {
  test(`names ${id} as ${name}`, async ($, on) => {
    fakeSession(on, { model: id });
    await start($);
    expect((await badgeOf($)).model?.text).toBe(` [${name}]  `);
  });
}

for (const [tokens, colour] of [
  [129_999, COLOURS.under],
  [130_000, COLOURS.near],
  [149_999, COLOURS.near],
  [150_000, COLOURS.over],
] as const) {
  test(`colours ${String(tokens)} tokens ${colour} against the default limits`, async ($, on) => {
    fakeSession(on, { tokens });
    await start($);
    const { context, model } = await badgeOf($);
    expect(context?.props.color).toBe(colour);
    expect(model?.props.color).toBe(COLOURS.model);
  });
}

test('takes the limits from the environment', async ($, on) => {
  const session = fakeSession(on, { tokens: 285_000, env: { CONTEXT_WARN_TOKENS: '280000', CONTEXT_CEILING_TOKENS: '300000' } });
  await start($);
  expect((await badgeOf($)).context?.props.color).toBe(COLOURS.near);
  session.tokens = 300_000;
  await endTurn($);
  expect((await badgeOf($)).context?.props.color).toBe(COLOURS.over);
});

for (const value of ['', 'many', '0', '-5']) {
  test(`falls back to the default limits when the environment says "${value}"`, async ($, on) => {
    fakeSession(on, { tokens: 140_000, env: { CONTEXT_WARN_TOKENS: value, CONTEXT_CEILING_TOKENS: value } });
    await start($);
    expect((await badgeOf($)).context?.props.color).toBe(COLOURS.near);
  });
}

test('sets no timer: it refreshes on main-loop steps and turn ends', async ($, on) => {
  const session = fakeSession(on);
  await start($);
  expect(session.timers).toEqual([]);
});

test('refreshes when the main turn ends', async ($, on) => {
  const session = fakeSession(on);
  await start($);
  session.tokens = 50_000;
  await endTurn($);
  expect((await badgeOf($)).context?.text).toBe('[CTX 50K]');
});

test('shows the point auto-compaction runs at beside the context', async ($, on) => {
  fakeSession(on, { tokens: 350_400, compactAt: 367_000 });
  await start($);
  expect((await badgeOf($)).context?.text).toBe('[CTX 350K/367K]');
});

test('reads the compaction point once per model, not on every refresh', async ($, on) => {
  const session = fakeSession(on, { model: 'claude-haiku-5-5', compactAt: 180_000 });
  await start($);
  await endTurn($);
  await endTurn($);
  expect(session.breakdowns).toBe(1);
  session.model = 'claude-fable-5-2';
  await endTurn($);
  expect(session.breakdowns).toBe(2);
});
