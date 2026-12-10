// Types for matcher.js.
export type Match = {
  kind: string; text: string; value: string; row: number; col: number; end: number; context: string
  hint?: string; site?: string | null; needsCheck?: boolean; isAbs?: boolean; isWin?: boolean; line?: number; column?: number
}
export type Plan = { action: 'open' | 'copy' | 'reveal'; target: string; note?: string }
export function setJiraSite(url: string | undefined): void
export function jiraBaseUrl(): string
export const ALPHABET: string
export const KINDS: string[]
export function stripAnsi(s: string): string
export function trimTrailing(s: string): string
export function scan(text: string, opts?: { width?: number }): Match[]
export function toCheck(found: Match[]): string[]
export function site(url: string): string | null
export function finalize(found: Match[], exists?: Set<string> | null): (Match & { site: string | null })[]
export function hints(n: number, alphabet?: string): string[]
export function withHints<T>(list: T[], alphabet?: string): (T & { hint: string })[]
export function plan(m: { kind: string; text: string; value: string; isWin?: boolean }, opts?: { mode?: 'open' | 'copy'; reveal?: boolean; remote?: boolean; cwd?: string; home?: string }): Plan
export function runsWhenOpened(p: string): boolean
export function resolvePath(p: string, cwd: string, home: string): string
export function press<T extends { hint: string }>(list: T[], typed: string): { state: 'done'; match: T } | { state: 'more' | 'none'; match?: undefined }
