import type { Register } from 'claude-code'

// `git commit`, also with global options before it (`git -C dir commit`).
const COMMIT = /\bgit(?:\s+(?:-[cC]\s+\S+|--[\w-]+(?:=\S+)?))*\s+commit\b/

const ALLOW = 'Commit'
const DENY = "Don't commit"

export const register: Register = on => {
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    if (!COMMIT.test(e.command)) return next(e)
    const shown = e.command.length > 300 ? `${e.command.slice(0, 300)}…` : e.command
    let answer: string
    try {
      answer = await $.ui.ask(`Allow this commit?\n\n${shown}`, { header: 'Commit', options: [ALLOW, DENY] })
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
