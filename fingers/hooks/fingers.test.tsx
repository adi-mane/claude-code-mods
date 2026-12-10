import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'fingers',
  component: 'Pane',
  requestId: 'fingers',
  props: {
    title: 'fingers',
    isFocused: true,
    bodyColumns: 120,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const MESSAGES = [
  { role: 'user', text: 'look at PROJ-1463', toolUses: [] },
  {
    role: 'assistant',
    text: 'Opened https://example.com/docs. Commit 92ad3b9 touched mods/x.js',
    toolUses: [{ tool_use_id: 'u1', tool: 'Bash', input: { command: 'ping 192.0.2.19' }, text: 'ok' }],
  },
]

type World = { messages?: any[]; exists?: string[]; executables?: string[] }

function engine(on: any, calls: { argv: string[]; stdin?: string }[], copies: string[], world: World = {}) {
  const messages = world.messages ?? MESSAGES
  const exists = world.exists ?? ['mods/x.js']
  on('command.register', () => ({ value: { command: 'fingers' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.copy', (_: any, e: any) => {
    copies.push(e.text)
    return { value: { isCopied: true } }
  })
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.messages', () => ({ value: messages }))
  on('process.run', (_: any, e: any) => {
    calls.push({ argv: e.argv, stdin: e.stdin })
    // The executable check: exits 0 for an executable file.
    if (e.argv[0] === '/bin/sh' && e.argv[2].includes('-x')) {
      return { value: { exitCode: (world.executables ?? []).includes(e.argv[4]) ? 0 : 1, stdout: '', stderr: '' } }
    }
    // The existence check: $HOME first, then the paths that exist.
    if (e.argv[0] === '/bin/sh') return { value: { exitCode: 0, stdout: ['/Users/a', ...exists, ''].join('\n'), stderr: '' } }
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
}

test('lists matches from the last messages and opens a URL by its hint', async ($, on) => {
  const calls: { argv: string[] }[] = []
  const copies: string[] = []
  engine(on, calls, copies)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'fingers', args: '' } as any)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const url = await ui.find({ type: 'Button', text: /example\.com\/docs/ })
  expect(url).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /PROJ-1463/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /92ad3b9/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /192\.0\.2\.19/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /mods\/x\.js/ })).toBeDefined()

  // URLs come first, so the URL holds hint "a".
  await ui.input({ key: 'hint', text: 'a', kind: 'change' } as any)
  expect(calls.some(c => c.argv[0] === 'open' && c.argv[1] === 'https://example.com/docs')).toBe(true)
  await ui.unmount()
})

test('uppercase hint copies instead of opening', async ($, on) => {
  const calls: { argv: string[] }[] = []
  const copies: string[] = []
  engine(on, calls, copies)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'fingers', args: '' } as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.input({ key: 'hint', text: 'A', kind: 'change' } as any)
  expect(copies).toContain('https://example.com/docs')
  expect(calls.some(c => c.argv[0] === 'open')).toBe(false)
  await ui.unmount()
})

test('a path opens resolved against the session folder', async ($, on) => {
  const calls: { argv: string[] }[] = []
  engine(on, calls, [])
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'fingers', args: '' } as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // Order: url (a), path (s).
  await ui.input({ key: 'hint', text: 's', kind: 'change' } as any)
  expect(calls.some(c => c.argv[0] === 'open' && c.argv[1] === '/repo/mods/x.js')).toBe(true)
  await ui.unmount()
})

test('a Jira key opens on the site set in jiraSite', { options: { jiraSite: 'https://example.atlassian.net' } }, async ($, on) => {
  const calls: { argv: string[] }[] = []
  engine(on, calls, [])
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'fingers', args: '' } as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // Order: url (a), path (s), sha (d), ip (f), jira (j).
  await ui.input({ key: 'hint', text: 'j', kind: 'change' } as any)
  expect(calls.some(c => c.argv[0] === 'open' && c.argv[1] === 'https://example.atlassian.net/browse/PROJ-1463')).toBe(true)
  await ui.unmount()
})

test('with no Jira site set, a Jira key is copied', async ($, on) => {
  const calls: { argv: string[] }[] = []
  const copies: string[] = []
  engine(on, calls, copies)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'fingers', args: '' } as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.input({ key: 'hint', text: 'j', kind: 'change' } as any)
  expect(copies).toContain('PROJ-1463')
  expect(calls.some(c => c.argv[0] === 'open')).toBe(false)
  await ui.unmount()
})

test('a file that would run when opened is revealed in Finder instead', async ($, on) => {
  const calls: { argv: string[] }[] = []
  const messages = [{ role: 'assistant', text: 'cloned: tools/setup.command', toolUses: [] }]
  engine(on, calls, [], { messages, exists: ['tools/setup.command'] })
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'fingers', args: '' } as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.input({ key: 'hint', text: 'a', kind: 'change' } as any)
  expect(calls.some(c => c.argv.join(' ') === 'open -R /repo/tools/setup.command')).toBe(true)
  expect(calls.some(c => c.argv.join(' ') === 'open /repo/tools/setup.command')).toBe(false)
  await ui.unmount()
})

test('an executable file is revealed in Finder instead of opened', async ($, on) => {
  const calls: { argv: string[] }[] = []
  const messages = [{ role: 'assistant', text: 'built bin/tool.sh', toolUses: [] }]
  engine(on, calls, [], { messages, exists: ['bin/tool.sh'], executables: ['/repo/bin/tool.sh'] })
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'fingers', args: '' } as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.input({ key: 'hint', text: 'a', kind: 'change' } as any)
  expect(calls.some(c => c.argv.join(' ') === 'open -R /repo/bin/tool.sh')).toBe(true)
  expect(calls.some(c => c.argv.join(' ') === 'open /repo/bin/tool.sh')).toBe(false)
  await ui.unmount()
})

test('/fingers 0 reads one message, not the whole conversation', async ($, on) => {
  const calls: { argv: string[] }[] = []
  const messages = [
    { role: 'assistant', text: 'old https://old.example.com/x', toolUses: [] },
    { role: 'assistant', text: 'new https://new.example.com/y', toolUses: [] },
  ]
  engine(on, calls, [], { messages, exists: [] })
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'fingers', args: '0' } as any)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Button', text: /new\.example\.com/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /old\.example\.com/ })).toBeUndefined()
  await ui.unmount()
})
