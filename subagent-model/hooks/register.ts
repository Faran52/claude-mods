import type { Register } from 'claude-code';

export const register: Register = (on) => {
  on('ui.render', { component: 'AgentRow' }, ($, e, next) => {
    const { model, label } = e.props;
    if (!model) return next(e);
    // Only the label changes: a body is the person's own status line for the agent, drawn from their settings.
    return next({ ...e, props: { ...e.props, label: `${label} · ${model}` } });
  });
};
