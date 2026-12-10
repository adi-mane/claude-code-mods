// fingers for Claude Code: /fingers lists every URL, path, file:line, Jira key,
// SHA, IP and GUID in the last messages and tool outputs, each with a letter
// hint. Jira keys open on the site in the jiraSite setting (copied when it is
// unset). Type the hint: lowercase opens it, uppercase (shift) copies it; 1, 2, 3
// switch the mode to open, copy or reveal in Finder; Esc closes.
// `/fingers copy` starts in copy mode; `/fingers 20` reads the last 20 messages.
// Claude Code mods can't bind a global key, hence the command.

import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Found, Mode, Picked } from '../types'
import { scan, finalize, withHints, toCheck, plan, press, setJiraSite } from './matcher.js'

const PANE = 'fingers'
const DEFAULT_MESSAGES = 8
const MAX = 60
const PER_BLOCK = 20000

const EMPTY: Picked = { mode: 'open', list: [], typed: '', cwd: '', home: '', scope: '' }
const picked = atom({ plugin: 'fingers', key: 'picked' } as const, EMPTY, { shape: 'picked-1' })

// The text of the last `n` messages, newest last: replies, tool inputs and
// tool outputs, each block cut to its last PER_BLOCK characters.
function gather(messages: readonly any[], n: number): string {
  const parts: string[] = []
  const add = (s: unknown) => {
    if (typeof s !== 'string' || !s) return
    parts.push(s.length > PER_BLOCK ? s.slice(-PER_BLOCK) : s)
  }
  for (const m of messages.slice(-n)) {
    add(m.text)
    for (const u of m.toolUses ?? []) {
      for (const v of Object.values(u.input ?? {})) add(v)
      add(u.text)
    }
    for (const r of m.toolResults ?? []) add(r.text)
  }
  return parts.join('\n')
}

export const register: Register = (on, options) => {
  setJiraSite(typeof options.jiraSite === 'string' ? options.jiraSite : '')

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'fingers',
      description: 'Hints for URLs, paths, Jira keys and SHAs in the last messages; type one to open it',
      argumentHint: '[copy|reveal] [messages]',
    })
    return next(e)
  })

  on('command.run', { command: 'fingers' }, async ($, e) => {
    const words = e.args.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const mode: Mode = words.includes('copy') ? 'copy' : words.includes('reveal') ? 'reveal' : 'open'
    // At least one: slice(-0) would read the whole conversation.
    const n = Math.max(1, Number(words.find(w => /^\d+$/.test(w)) ?? DEFAULT_MESSAGES))

    const cwd = await $.session.cwd()
    const text = gather(await $.session.messages(), n)
    const found = scan(text)

    // One shell for every existence check; its first line is $HOME.
    const ask = toCheck(found)
    const run = await $.process.run(
      ['/bin/sh', '-c', 'printf "%s\\n" "$HOME"; for p do q=$p; case $p in "~/"*) q=$HOME/${p#"~/"};; esac; [ -e "$q" ] && printf "%s\\n" "$p"; done; exit 0', 'sh', ...ask],
      { cwd, timeoutMs: 8000 },
    ).catch(() => undefined)
    const lines = (run?.stdout ?? '').split('\n')
    const home = lines[0] ?? ''
    const exists = new Set(lines.slice(1).filter(Boolean))

    const list: Found[] = withHints(finalize(found, exists).slice(0, MAX)).map((m: any) => ({
      kind: m.kind,
      text: m.text,
      value: m.value,
      hint: m.hint,
      site: m.site ?? null,
      context: m.context ?? '',
      ...(m.isWin ? { isWin: true } : {}),
    }))
    await update($, picked, () => ({ mode, list, typed: '', cwd, home, scope: `last ${n} messages` }))
    await $.ui.open({ id: PANE, title: 'fingers', focus: true, closeOnEscape: true, holdToasts: true })
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Input, Button } = $.ui.resolve(e)
    const p = await read($, picked)

    const act = async (m: Found, mode: Mode) => {
      const step = plan(m, { mode: mode === 'copy' ? 'copy' : 'open', reveal: mode === 'reveal', cwd: p.cwd, home: p.home })
      await $.ui.close({ id: PANE })
      if (step.action === 'copy') {
        const done = await $.ui.copy({ text: step.target })
        if (!done.isCopied) await $.process.run(['pbcopy'], { stdin: step.target }).catch(() => undefined)
        $.ui.toast(`copied ${step.target.slice(0, 120)}`)
        return
      }
      let action = step.action
      let why = step.note
      // An executable file runs when opened from a path someone else wrote
      // (a repo listing, a web page), so show it in Finder instead.
      if (action === 'open' && (m.kind === 'path' || m.kind === 'fileline')) {
        const x = await $.process
          .run(['/bin/sh', '-c', '[ -f "$1" ] && [ -x "$1" ]', 'sh', step.target], { timeoutMs: 4000 })
          .catch(() => undefined)
        if (x?.exitCode === 0) {
          action = 'reveal'
          why = 'it is executable, and opening would run it'
        }
      }
      const argv = action === 'reveal' ? ['open', '-R', step.target] : ['open', step.target]
      const r = await $.process.run(argv).catch((err: unknown) => ({ exitCode: 1, stderr: String(err) }))
      if (r.exitCode !== 0) $.ui.toast(`fingers: couldn't open ${step.target.slice(0, 120)}`)
      else if (mode !== 'reveal' && action === 'reveal' && why) $.ui.toast(`revealed in Finder instead of opening: ${why}`)
    }

    const typedInto = async (value: string) => {
      const v = value.trim()
      const last = v.slice(-1)
      const modes: Record<string, Mode> = { '1': 'open', '2': 'copy', '3': 'reveal' }
      const nextMode = modes[last]
      if (nextMode) {
        await update($, picked, s => ({ ...s, mode: nextMode, typed: '' }))
        return
      }
      const letters = v.replace(/[^A-Za-z]/g, '')
      if (!letters) return update($, picked, s => ({ ...s, typed: '' }))
      const lower = letters.toLowerCase()
      const r = press(p.list, lower)
      if (r.state === 'done' && r.match) {
        // Uppercase anywhere in the hint means shift: copy.
        await act(r.match, letters !== lower ? 'copy' : p.mode)
      } else {
        await update($, picked, s => ({ ...s, typed: r.state === 'more' ? lower : '' }))
      }
    }

    const title = { open: 'Open', copy: 'Copy', reveal: 'Reveal in Finder' }[p.mode]
    // The pane's own body height (e.viewport is the whole terminal).
    const room = Math.max(3, (e.props.scroll?.bodyRows ?? 20) - 4)
    return (
      <Box flexDirection="column">
        <Text>
          <Text bold>{title}</Text>
          <Text dimColor>
            {' '}from the {p.scope} · type a hint: lowercase {p.mode === 'open' ? 'opens' : p.mode === 'copy' ? 'copies' : 'reveals'}, uppercase copies · 1 open 2 copy 3 reveal · Esc
          </Text>
        </Text>
        <Input key="hint" label="hint" placeholder="a s d f…" value={p.typed} autoFocus onInput={v => void typedInto(v)} onSubmit={v => void typedInto(v)} />
        {p.list.length === 0 && <Text dimColor>Nothing to open in the {p.scope}.</Text>}
        {p.list.slice(0, room).map(m => (
          <Button key={`m-${m.hint}`} plain onPress={() => void act(m, p.mode)}>
            {(p.typed && !m.hint.startsWith(p.typed) ? '  ' : m.hint.padEnd(2))}{' '}
            <Text dimColor>{(m.site ?? m.kind).padEnd(9)}</Text> {m.text.length > 160 ? m.text.slice(0, 157) + '…' : m.text}
          </Button>
        ))}
        {p.list.length > room && <Text dimColor>{p.list.length - room} more below the pane's height</Text>}
      </Box>
    )
  })
}
