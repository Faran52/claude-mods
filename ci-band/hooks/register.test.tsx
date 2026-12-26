import type { On } from 'claude-code';
import type { Engine } from 'claude-code/testing';
import { expect, test } from 'claude-code/testing';

const PROMPT = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 1 }, view: {} };
const ABOVE = { plugin: 'engine', component: 'AbovePrompt', surface: 'terminal' } as const;

type Run = [name: string, status: string, conclusion: string];
type World = { now: number; branch: string; runs: Run[]; workflows: string | undefined; actions: string; calls: string[] };

const printed = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } });

const fakeWorld = (on: On, given: Partial<World> = {}): World => {
  const world: World = { now: 1_000_000, branch: 'main', runs: [], workflows: undefined, actions: 'operational', calls: [], ...given };
  on('session.attach', (_, e) => ({ clientId: e.clientId }));
  on('session.root', () => ({ value: '/' }));
  on('clock.now', () => ({ value: world.now }));
  on('env.get', (_, e) => ({ value: e.name === 'CI_BAND_WORKFLOWS' ? world.workflows : undefined }));
  on('http.fetch', () => ({ value: { ok: true, status: 200, headers: {}, text: JSON.stringify({ components: [{ name: 'Actions', status: world.actions }] }) } }));
  on('process.run', (_, e) => {
    const line = e.argv.join(' ');
    world.calls.push(line);
    if (world.branch === '') return printed('', 1);
    if (line.startsWith('gh repo view')) return printed(`${world.branch}\n`);
    const only = e.argv.includes('--workflow') ? e.argv[e.argv.indexOf('--workflow') + 1] : undefined;
    const listed = world.runs.filter(([name]) => only === undefined || name === only)
      .map(([workflowName, status, conclusion]) => ({ workflowName, status, conclusion }));
    return printed(JSON.stringify(listed));
  });
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e);
    return <Text>beneath</Text>;
  });
  return world;
};

const attach = ($: Engine) => $.session.attach({ surface: 'terminal', clientId: 'terminal:default' });

const lineOf = async ($: Engine, props = PROMPT) => {
  const ui = await $.ui.mount({ ...ABOVE, props });
  const line = await ui.find({ type: 'Text', text: /^(?!beneath)/ });
  const beneath = await ui.find({ type: 'Text', text: /^beneath$/ });
  await ui.unmount();
  return { line: line?.text, beneath: beneath?.text };
};

test('names each workflow once, by its latest run', async ($, on) => {
  fakeWorld(on, { runs: [['ci', 'completed', 'success'], ['e2e', 'in_progress', ''], ['ci', 'completed', 'failure'], ['audit', 'completed', 'failure']] });
  await attach($);
  expect(await lineOf($)).toEqual({ line: 'main  ci ✓  e2e ◐  audit ✗  │  actions ✓', beneath: 'beneath' });
});

test('asks for each named workflow alone, in the order given', async ($, on) => {
  const world = fakeWorld(on, { workflows: 'ci, e2e,audit', runs: [['audit', 'completed', 'success'], ['release', 'completed', 'success'], ['e2e', 'completed', 'success'], ['ci', 'completed', 'success']] });
  await attach($);
  expect((await lineOf($)).line).toBe('main  ci ✓  e2e ✓  audit ✓  │  actions ✓');
  expect(world.calls.filter((call) => call.includes('--workflow')).length).toBe(3);
});

test('reads the default branch the repo has', async ($, on) => {
  const world = fakeWorld(on, { branch: 'trunk', runs: [['ci', 'completed', 'success']] });
  await attach($);
  expect((await lineOf($)).line).toBe('trunk  ci ✓  │  actions ✓');
  expect(world.calls.some((call) => call.includes('--branch trunk'))).toBe(true);
});

for (const conclusion of ['cancelled', 'neutral', 'skipped']) {
  test(`draws a ${conclusion} run as neither passed nor failed`, async ($, on) => {
    fakeWorld(on, { runs: [['ci', 'completed', conclusion]] });
    await attach($);
    expect((await lineOf($)).line).toBe('main  ci ○  │  actions ✓');
  });
}

for (const [actions, glyph] of [['degraded_performance', '◐'], ['major_outage', '✗']] as const) {
  test(`draws Actions in ${actions} as ${glyph}`, async ($, on) => {
    fakeWorld(on, { actions, runs: [['ci', 'completed', 'success']] });
    await attach($);
    expect((await lineOf($)).line).toBe(`main  ci ✓  │  actions ${glyph}`);
  });
}

test('draws nothing where gh reads no repository, or there are no runs', async ($, on) => {
  const world = fakeWorld(on, { branch: '' });
  await attach($);
  expect(await lineOf($)).toEqual({ line: undefined, beneath: 'beneath' });
  world.branch = 'main';
  world.now += 180_000;
  await attach($);
  expect((await lineOf($)).line).toBeUndefined();
});

test('gives way to a survey', async ($, on) => {
  fakeWorld(on, { runs: [['ci', 'completed', 'success']] });
  await attach($);
  expect(await lineOf($, { ...PROMPT, hasSurvey: true })).toEqual({ line: undefined, beneath: 'beneath' });
});

test('reads again only after three minutes', async ($, on) => {
  const world = fakeWorld(on, { runs: [['ci', 'in_progress', '']] });
  await attach($);
  world.runs = [['ci', 'completed', 'success']];
  world.now += 179_999;
  await attach($);
  expect((await lineOf($)).line).toContain('ci ◐');
  world.now += 1;
  await attach($);
  expect((await lineOf($)).line).toContain('ci ✓');
});
