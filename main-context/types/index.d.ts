export type Badge = { tokens: number; model: string }

declare module 'claude-code' {
  interface PluginState {
    'main-context': { badge: Badge | null }
  }
}
