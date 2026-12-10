import { expect, test } from 'claude-code/testing'

import { gatedGit } from './gate.js'

// [command, gated subcommand or null]
const TABLE: [string, string | null][] = [
  ['git commit -m x', 'commit'],
  ['git -C repo commit', 'commit'],
  ['cd a && git commit -am y', 'commit'],
  ['git -c "user.name=A B" commit -m x', 'commit'],
  ['git --git-dir .git --work-tree . commit -m x', 'commit'],
  ['git -c core.x=1 -C d --no-pager commit', 'commit'],
  ['git -P commit -m x', 'commit'],
  ['/usr/bin/git commit', 'commit'],
  ['GIT_AUTHOR_NAME=x git commit', 'commit'],
  ['env -i git commit', 'commit'],
  ['sudo -u me git commit', 'commit'],
  ['(cd a && git commit)', 'commit'],
  ['for f in a; do git commit -m $f; done', 'commit'],
  ['git add . &&\ngit commit -m "x"', 'commit'],
  ['git commit -m "msg with ; and && git status"', 'commit'],
  ['bash -c "git commit -m x"', 'commit'],
  ["sh -lc 'cd x; git commit'", 'commit'],
  ['eval "git commit -m x"', 'commit'],
  ['echo "$(git commit -m x)"', 'commit'],
  ['x=`git commit -m y`', 'commit'],
  ['git merge feature --no-ff -m x', 'merge'],
  ['git revert HEAD --no-edit', 'revert'],
  ['git cherry-pick abc123', 'cherry-pick'],
  ['git am < p.patch', 'am'],
  ['git rebase --continue', 'rebase'],
  ['git pull', 'pull'],
  // Not commands that create commits.
  ['grep -rn "git commit" docs/', null],
  ['rg "git merge" -n', null],
  ['echo "run git commit later"', null],
  ['printf "%s" "git commit"', null],
  ['git add -A # then git commit later', null],
  ['git status', null],
  ['git log --grep commit', null],
  ['git stash', null],
  ['git commit-tree x', null],
  ['git merge --abort', null],
  ['git commit --help', null],
]

test('finds the git commands that create commits', () => {
  for (const [cmd, want] of TABLE) expect([cmd, gatedGit(cmd)]).toEqual([cmd, want])
})

// Stands for the engine: answers $.ui.ask (an AskUserQuestion call) with
// `answer`, or dismisses it when `answer` is null, and records what Bash ran.
function engine(on: any, ran: string[], answer: string | null, asked: string[] = []) {
  on('tool.call', (_: any, e: any) => {
    if (e.tool === 'AskUserQuestion') {
      const q = e.questions[0].question
      asked.push(q)
      if (answer === null) return { deny: 'dismissed' }
      return { result: { questions: e.questions, answers: { [q]: answer } }, text: answer }
    }
    ran.push(e.command)
    return { result: { stdout: '', stderr: '', interrupted: false }, text: 'ok' }
  })
}

test('a commit runs when the user picks Commit', async ($, on) => {
  const ran: string[] = []
  engine(on, ran, 'Commit')
  const r: any = await $.tool.call({ tool: 'Bash', command: 'git commit -m x' } as any)
  expect(r.deny).toBeUndefined()
  expect(ran).toEqual(['git commit -m x'])
})

test("a commit is denied when the user picks Don't commit", async ($, on) => {
  const ran: string[] = []
  engine(on, ran, "Don't commit")
  const r: any = await $.tool.call({ tool: 'Bash', command: 'git -c "user.name=A B" commit -m x' } as any)
  expect(typeof r.deny).toBe('string')
  expect(r.deny).toContain('declined')
  expect(ran).toEqual([])
})

test('a note typed instead of an option goes back to Claude', async ($, on) => {
  const ran: string[] = []
  engine(on, ran, 'squash it first')
  const r: any = await $.tool.call({ tool: 'Bash', command: 'git merge feature' } as any)
  expect(typeof r.deny).toBe('string')
  expect(r.deny).toContain('squash it first')
  expect(ran).toEqual([])
})

test('nobody answering denies the commit', async ($, on) => {
  const ran: string[] = []
  engine(on, ran, null)
  const r: any = await $.tool.call({ tool: 'Bash', command: 'git commit -m x' } as any)
  expect(r.deny).toContain('nobody approved')
  expect(ran).toEqual([])
})

test('other commands run without asking', async ($, on) => {
  const ran: string[] = []
  const asked: string[] = []
  engine(on, ran, 'Commit', asked)
  await $.tool.call({ tool: 'Bash', command: 'grep -rn "git commit" docs/' } as any)
  expect(asked).toEqual([])
  expect(ran).toEqual(['grep -rn "git commit" docs/'])
})

test('the question names a gated command other than commit', async ($, on) => {
  const asked: string[] = []
  engine(on, [], 'Commit', asked)
  await $.tool.call({ tool: 'Bash', command: 'git cherry-pick abc123' } as any)
  expect(asked[0]).toContain('git cherry-pick')
})
