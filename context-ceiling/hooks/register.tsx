// The context ceiling for projects that do not run the linteljs plugin, generated from linteljs (hooks/generated).
import { registerContextCeiling } from './generated/contextCeiling';

import type { Register } from 'claude-code';

export const register: Register = (on, options) => {
  registerContextCeiling(on, options);
};
