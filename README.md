# claude-code-mods

Two small mods for Claude Code.

## commit-ask

Claude asks before any git command that can create commits runs, whether
Claude or one of its subagents started it: `commit`, `merge`, `revert`,
`cherry-pick`, `am`, `rebase` and `pull`. You pick **Commit** or **Don't
commit**, or type a note that goes back to Claude. If nobody answers, the
command is denied.

It reads the command line roughly as a shell would, so it also catches git
global options in front (`git -C dir commit`, `git -c "user.name=A B" commit`),
commands after `&&`, `;` or `|`, and commands run through `sh -c`, `eval` or
`$(...)`. A `git commit` that is only an argument, as in `grep "git commit"`,
is not asked about. `--abort`, `--quit`, `-h` and `--help` pass without asking
when they come directly after the subcommand (`git merge --abort`).

It fails closed. A `git` behind a wrapper (`timeout 60 git commit`, `watch git
pull`, or a tool it doesn't know) is still asked about. So is the whole line
when a quote never closes, such as an apostrophe in a heredoc body before the
commit.

It can't see git aliases (`git ci`) or scripts that run git themselves.

## fingers

`/fingers` lists every URL, path, `file:line`, SHA, IP, GUID and Jira key in the
last few messages and tool outputs, each with a letter hint, like
[tmux-fingers](https://github.com/Morantron/tmux-fingers).

- Type a hint in lowercase to open it, in uppercase to copy it.
- `1`, `2`, `3` switch between open, copy and reveal in Finder. `Esc` closes.
- `/fingers copy` starts in copy mode. `/fingers 20` reads the last 20 messages.
- Paths count only if they exist, and open resolved against the session folder.

Jira keys open on your Jira site. Set it in `/config` under fingers
(`jiraSite`, e.g. `https://your-site.atlassian.net`). Until you do, keys are
copied.

Opening uses macOS `open` and `pbcopy`, so fingers is for macOS. Files that
macOS would run or install when opened (`.app`, `.command`, `.terminal`,
`.workflow`, `.pkg`, ...) and executable files are revealed in Finder instead,
since a path can come from a repo or page someone else wrote.

## Install

At the prompt of a terminal session:

```
/plugin install commit-ask --marketplace adi-mane/claude-code-mods
/plugin install fingers --marketplace adi-mane/claude-code-mods
```

From a shell:

```
claude plugin install fingers --marketplace adi-mane/claude-code-mods
```

In the desktop app, where `/plugin` does not run: click + next to the prompt
box, then Plugins, Add marketplace with `adi-mane/claude-code-mods`, then Add
plugin.

## Tests

```
claude plugin test ./commit-ask
claude plugin test ./fingers
```

## Licence

MIT
