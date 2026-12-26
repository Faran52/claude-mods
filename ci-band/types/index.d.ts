// A run or the Actions service: passed (up), running (degraded), failed (down), or none (cancelled, skipped).
export type Mark = 'failed' | 'none' | 'passed' | 'running'

export type Band = {
  at: number
  branch: string
  runs: [string, Mark][]
  actions: Mark | null
}

declare module 'claude-code' {
  interface PluginState {
    'ci-band': { band: Band | null }
  }
}
