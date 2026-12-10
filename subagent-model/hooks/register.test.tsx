import type { On } from 'claude-code';
import { expect, test } from 'claude-code/testing';

type Row = { label: string; model?: string; body?: string };

// The engine's own row, standing beneath the mod: it draws the label and the body it was handed.
const fakeRow = (on: On) => {
  on('ui.render', ($, e) => {
    const { Box, Text } = $.ui.resolve(e);
    const { label, body } = e.props as Row;
    return (
      <Box flexDirection="column">
        <Text>{`label: ${label}`}</Text>
        <Text>{`body: ${body ?? 'none'}`}</Text>
      </Box>
    );
  });
};

const rowOf = (props: Row) => ({ plugin: 'engine', component: 'AgentRow', props, surface: 'terminal' }) as never;

test('adds the model to the row and keeps its body', async ($, on) => {
  fakeRow(on);
  const ui = await $.ui.mount(rowOf({ label: 'Fix the gate', model: 'opus', body: 'reading files' }));
  const label = await ui.find({ type: 'Text', text: /^label/ });
  const body = await ui.find({ type: 'Text', text: /^body/ });
  await ui.unmount();
  expect(label?.text).toBe('label: Fix the gate · opus');
  expect(body?.text).toBe('body: reading files');
});

for (const model of [undefined, '']) {
  test(`leaves a row with ${model === undefined ? 'no' : 'an empty'} model as the engine draws it`, async ($, on) => {
    fakeRow(on);
    const ui = await $.ui.mount(rowOf({ label: 'Fix the gate', body: 'reading files', ...(model === undefined ? {} : { model }) }));
    const label = await ui.find({ type: 'Text', text: /^label/ });
    const body = await ui.find({ type: 'Text', text: /^body/ });
    await ui.unmount();
    expect(label?.text).toBe('label: Fix the gate');
    expect(body?.text).toBe('body: reading files');
  });
}
