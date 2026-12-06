# claude-code-mods

Two small mods for Claude Code.

## commit-ask

Claude asks before any `git commit` runs, whether Claude or one of its
subagents started it. You pick **Commit** or **Don't commit**, or type a note
that goes back to Claude. If nobody answers, the commit is denied.

It matches `git commit` with global options in front too (`git -C dir commit`).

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

Opening uses macOS `open` and `pbcopy`, so fingers is for macOS.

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
claude plugin test ./fingers
```

## Licence

MIT
