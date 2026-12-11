export type Badge = { tokens: number; compactAt: number | null; model: string }

declare module 'claude-code' {
  interface PluginState {
    'main-context': { badge: Badge | null }
  }
}
