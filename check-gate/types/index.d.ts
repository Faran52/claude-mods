export type CheckStatus = 'none' | 'green' | 'red' | 'stale' | 'hidden'
export type DiffSummary = { added: number; removed: number; comments: number }

declare module 'claude-code' {
  interface PluginState {
    'check-gate': { status: CheckStatus; greenTrees: Record<string, string>; diff: DiffSummary | null }
  }
}
