export type Board = { running: number; queue: number; api: number; backlog: number; waiting: number; pending: number }

declare module 'claude-code' {
  interface PluginState {
    lanes: { board: Board | null }
  }
}
