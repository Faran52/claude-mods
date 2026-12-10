export interface ContextReading {
  tokens: number;
  isPastWarn: boolean;
  isPastCeiling: boolean;
  wrapUpCalls: number;
}

declare module 'claude-code' {
  interface PluginState {
    'context-ceiling': {
      context: StateFamily<ContextReading>;
    };
  }
}
