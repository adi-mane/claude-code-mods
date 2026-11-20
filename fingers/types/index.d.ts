export type Mode = 'open' | 'copy' | 'reveal'
export type Found = {
  kind: string
  text: string
  value: string
  hint: string
  site: string | null
  context: string
  isWin?: boolean
}
export type Picked = { mode: Mode; list: Found[]; typed: string; cwd: string; home: string; scope: string }

declare module 'claude-code' {
  interface PluginState {
    fingers: { picked: Shaped<Picked> }
  }
}
