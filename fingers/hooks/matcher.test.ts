import { expect, test } from 'claude-code/testing'

import { finalize, hints, plan, runsWhenOpened, scan, setJiraSite, site } from './matcher.js'

// [kind, text] of what one piece of text yields; `exists` are the relative
// paths the existence check confirmed.
const found = (text: string, exists: string[] = []) =>
  finalize(scan(text), new Set(exists)).map(m => [m.kind, m.text])

test('URLs keep balanced brackets and drop sentence punctuation', () => {
  expect(found('see [docs](https://ex.com/a_(b)) now')).toEqual([['url', 'https://ex.com/a_(b)']])
  expect(found('(https://ex.com/path).')).toEqual([['url', 'https://ex.com/path']])
})

test('file:line:column is one match', () => {
  expect(found('at /src/app/main.ts:42:7 here')).toEqual([['fileline', '/src/app/main.ts:42:7']])
})

test('versions and abbreviations are not paths', () => {
  expect(found('v1.2.3, e.g. node 22.1.0')).toEqual([])
})

test('IPs with a port or a prefix length', () => {
  expect(found('ports 10.0.0.1:8080 and 10.0.0.0/16')).toEqual([
    ['ip', '10.0.0.1:8080'],
    ['ip', '10.0.0.0/16'],
  ])
})

test('a URL hard-wrapped over two rows is joined, prose after a long row is not', () => {
  const row = 'Download it from https://example.com/a/very/long/path/that/keeps/going/and-going/'
  expect(found(`${row}\n  part2/file.tar.gz`)).toEqual([
    ['url', 'https://example.com/a/very/long/path/that/keeps/going/and-going/part2/file.tar.gz'],
  ])
  const prose = 'Download it from https://example.com/a/very/long/path/that/keeps/going/and-goingx'
  expect(found(`${prose}\nand then something else here`)).toEqual([
    ['url', 'https://example.com/a/very/long/path/that/keeps/going/and-goingx'],
  ])
})

test('relative paths count only once confirmed', () => {
  expect(found('edited mods/x.js')).toEqual([])
  expect(found('edited mods/x.js', ['mods/x.js'])).toEqual([['path', 'mods/x.js']])
})

test('Jira keys, but not exam or codec codes', () => {
  expect(found('look at AZ-104, MP-3, H264-1, UTF-8 and PROJ-12')).toEqual([['jira', 'PROJ-12']])
})

test('a Jira key opens on the configured site, else it is copied', () => {
  setJiraSite('https://example.atlassian.net/')
  const [m] = finalize(scan('PROJ-12'))
  expect(plan(m)).toEqual({ action: 'open', target: 'https://example.atlassian.net/browse/PROJ-12' })
  setJiraSite('')
  const [k] = finalize(scan('PROJ-12'))
  expect(plan(k)).toEqual({ action: 'copy', target: 'PROJ-12' })
})

test('site labels', () => {
  expect(site('https://outlook.office.com/mail/inbox')).toBe('outlook')
  expect(site('https://teams.microsoft.com/l/message/1')).toBe('teams')
  expect(site('https://acme.sharepoint.com/sites/x')).toBe('sharepoint')
  expect(site('https://claude.ai/code/x')).toBe('claude')
  expect(site('https://acme.atlassian.net/browse/X-1')).toBe('jira')
  expect(site('https://example.com/')).toBe(null)
})

test('hints stay prefix-free past one letter each', () => {
  for (const n of [1, 26, 27, 60, 200]) {
    const h = hints(n)
    expect(h.length).toBe(n)
    expect(new Set(h).size).toBe(n)
    const clash = h.find(a => h.some(b => b !== a && b.startsWith(a)))
    expect(clash).toBeUndefined()
  }
})

test('files macOS would run are revealed, paths resolve against the folder', () => {
  expect(runsWhenOpened('/x/Tool.app')).toBe(true)
  expect(runsWhenOpened('/x/Tool.app/')).toBe(true)
  expect(runsWhenOpened('/x/run.command')).toBe(true)
  expect(runsWhenOpened('/x/notes.md')).toBe(false)
  const m = { kind: 'path', text: 'tools/go.command', value: 'tools/go.command' }
  expect(plan(m, { cwd: '/repo', home: '/Users/a' })).toEqual({
    action: 'reveal',
    target: '/repo/tools/go.command',
    note: 'opening it would run it',
  })
  const md = { kind: 'path', text: '../a/b.md', value: '../a/b.md' }
  expect(plan(md, { cwd: '/repo/sub', home: '/Users/a' })).toEqual({ action: 'open', target: '/repo/a/b.md' })
  const home = { kind: 'path', text: '~/x.txt', value: '~/x.txt' }
  expect(plan(home, { mode: 'open', reveal: true, cwd: '/repo', home: '/Users/a' })).toEqual({ action: 'reveal', target: '/Users/a/x.txt' })
})
