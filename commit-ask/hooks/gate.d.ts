// Types for gate.js.
export const GATED: string[]
export function split(line: string): { cmds: string[][]; nested: string[]; open: boolean }
export function gatedGit(line: string, depth?: number): string | null
