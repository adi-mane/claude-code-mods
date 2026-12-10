import type { Register } from 'claude-code'

import { gatedGit } from './gate.js'

const ALLOW = 'Commit'
const DENY = "Don't commit"

export const register: Register = on => {
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const sub = gatedGit(e.command)
    if (!sub) return next(e)
    const shown = e.command.length > 300 ? `${e.command.slice(0, 300)}…` : e.command
    const what = sub === 'commit' ? 'this commit' : `this git ${sub} (it can create commits)`
    let answer: string
    try {
      answer = await $.ui.ask(`Allow ${what}?\n\n${shown}`, { header: 'Commit', options: [ALLOW, DENY] })
    } catch {
      return { deny: `${$.plugin.name}: nobody approved this commit, so it did not run. Ask the user first.` }
    }
    if (answer === ALLOW) return next(e)
    const note = answer === DENY ? '' : ` They said: ${answer}`
    return { deny: `${$.plugin.name}: the user declined this commit.${note}` }
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `${$.plugin.name}: its commit check failed, so the commit did not run.` },
  )
}
