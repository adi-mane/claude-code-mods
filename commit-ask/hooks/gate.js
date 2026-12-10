// commit-ask gate: finds git commands that create commits in a shell command
// line. Pure JS with no host imports, so the hook and its tests load the same
// file.
//
// It splits the line into simple commands roughly as a shell would (quotes,
// `;`, `&&`, `||`, `|`, `&`, newlines, subshells), skips the words that only
// set up a command (`VAR=x`, `env`, `sudo`, `then`, ...), and looks at what
// follows `git` and its global options. Text that is only an argument, such as
// `grep "git commit"` or `echo "git commit"`, is not a command and is not
// gated. Command strings run by `sh -c`, `eval` and `$(...)` are read too.
//
// It fails closed: `git` anywhere among a simple command's words is checked,
// not only in command position, so an unknown wrapper (`timeout 60 git
// commit`) can't hide it. A quote or substitution left open (an apostrophe in
// a heredoc body, say) would swallow the rest of the line, so then the raw
// line is also matched with a regex, as commit-ask did before this parser.

// Subcommands that create commits or move a branch onto new ones.
export const GATED = ["commit", "merge", "revert", "cherry-pick", "am", "rebase", "pull"];

// Flags that end the operation without creating anything. They count only
// directly after the subcommand: elsewhere they can be an option's value, as
// in `git commit -m --abort`.
const STOPS = new Set(["--abort", "--quit", "-h", "--help"]);

// git global options whose value can be the next word.
const TAKES_VALUE = new Set([
  "-c", "-C", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env",
]);

// Words in front of a command that run it, or are shell syntax around it.
const WRAPPERS = new Set([
  "env", "sudo", "doas", "command", "builtin", "exec", "nohup", "time", "nice", "ionice", "xargs", "stdbuf", "caffeinate",
  "timeout", "gtimeout", "watch", "flock", "setsid", "unbuffer", "chronic", "nocorrect", "noglob",
  "then", "else", "elif", "do", "if", "while", "until", "!", "{", "(",
]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);
const INTERESTING = new Set(["git", "eval", ...SHELLS]);

const basename = (w) => w.slice(w.lastIndexOf("/") + 1);

// Used when the line can't be split reliably (an unclosed quote): any
// `git [global options] <gated subcommand>` in the raw text.
const RAW = new RegExp(
  String.raw`\bgit(?:\s+(?:-[cC]\s+\S+|--[\w-]+(?:=\S+)?|-[A-Za-z]+))*\s+(` +
    GATED.map((g) => g.replace("-", "\\-")).join("|") +
    String.raw`)(?![\w-])`,
);

// Splits a command line into simple commands, each a list of words with quotes
// removed. Substitutions ($(...) and backticks) inside double quotes or bare
// words are returned as extra lines to read, in `nested`.
export function split(line) {
  const cmds = [];
  const nested = [];
  let open = false; // a quote, $( or backtick that never closes
  let words = [];
  let word = "";
  let inWord = false;
  const endWord = () => {
    if (inWord) words.push(word);
    word = "";
    inWord = false;
  };
  const endCmd = () => {
    endWord();
    if (words.length) cmds.push(words);
    words = [];
  };
  // Reads a $( ... ) starting after "$(", returns the index after its ")".
  const substitution = (i) => {
    let depth = 1;
    let j = i;
    let q = "";
    for (; j < line.length; j++) {
      const c = line[j];
      if (q) {
        if (c === "\\" && q === '"') j++;
        else if (c === q) q = "";
        continue;
      }
      if (c === "'" || c === '"') q = c;
      else if (c === "\\") j++;
      else if (c === "(") depth++;
      else if (c === ")" && --depth === 0) break;
    }
    if (j >= line.length) open = true;
    nested.push(line.slice(i, j));
    return j + 1;
  };
  const backtick = (i) => {
    const j = line.indexOf("`", i);
    if (j === -1) open = true;
    const end = j === -1 ? line.length : j;
    nested.push(line.slice(i, end));
    return end + 1;
  };

  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === "\\") {
      if (line[i + 1] === "\n") {
        i += 2;
        continue;
      }
      word += line[i + 1] ?? "";
      inWord = true;
      i += 2;
    } else if (c === "'") {
      const j = line.indexOf("'", i + 1);
      if (j === -1) open = true;
      const end = j === -1 ? line.length : j;
      word += line.slice(i + 1, end);
      inWord = true;
      i = end + 1;
    } else if (c === '"') {
      inWord = true;
      i++;
      while (i < line.length && line[i] !== '"') {
        if (line[i] === "\\" && i + 1 < line.length) {
          word += line[i + 1];
          i += 2;
        } else if (line.startsWith("$(", i)) {
          word += "$(…)";
          i = substitution(i + 2);
        } else if (line[i] === "`") {
          word += "`…`";
          i = backtick(i + 1);
        } else {
          word += line[i++];
        }
      }
      if (i >= line.length) open = true;
      i++;
    } else if (line.startsWith("$(", i)) {
      endCmd();
      i = substitution(i + 2);
    } else if (c === "`") {
      endCmd();
      i = backtick(i + 1);
    } else if (c === "#" && !inWord) {
      const j = line.indexOf("\n", i);
      i = j === -1 ? line.length : j;
    } else if (";&|\n()".includes(c)) {
      endCmd();
      i++;
    } else if (c === " " || c === "\t" || c === "\r") {
      endWord();
      i++;
    } else {
      word += c;
      inWord = true;
      i++;
    }
  }
  endCmd();
  return { cmds, nested, open };
}

// The gated git subcommand one simple command runs, or null. Command strings
// it hands to a shell or eval come back in `inner`.
function inspect(words, inner) {
  let k = 0;
  while (words[k] !== undefined && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[k])) k++;
  if (words[k] === undefined) return null;
  if (WRAPPERS.has(basename(words[k]))) {
    // Wrapper options differ per wrapper, so skip to the command it runs.
    const j = words.findIndex((w, n) => n > k && INTERESTING.has(basename(w)));
    if (j === -1) {
      // `watch "git pull"`: the command is one quoted word.
      for (const w of words.slice(k + 1)) if (/\s/.test(w)) inner.push(w);
    } else {
      k = j;
    }
  }
  const cmd = basename(words[k]);
  if (cmd === "eval") {
    inner.push(words.slice(k + 1).join(" "));
    return null;
  }
  if (SHELLS.has(cmd)) {
    for (let j = k + 1; j < words.length; j++) {
      // -c, or combined flags that include it (-lc, -ec).
      if (/^-[a-z]*c[a-z]*$/.test(words[j]) && words[j + 1] !== undefined) {
        inner.push(words[j + 1]);
        break;
      }
    }
    return null;
  }
  // Every `git` word, not only the one in command position: a wrapper this
  // file doesn't know (`unknown-tool git commit`) must not hide it.
  for (let j = k; j < words.length; j++) {
    if (basename(words[j]) !== "git") continue;
    const sub = gitSub(words, j + 1);
    if (sub) return sub;
  }
  return null;
}

// The gated subcommand of a git call whose arguments start at words[k].
function gitSub(words, k) {
  while (words[k]?.startsWith("-")) {
    k += TAKES_VALUE.has(words[k]) ? 2 : 1;
  }
  const sub = words[k];
  if (!GATED.includes(sub)) return null;
  if (STOPS.has(words[k + 1])) return null;
  return sub;
}

// The first gated git subcommand anywhere in a command line, or null.
export function gatedGit(line, depth = 0) {
  if (typeof line !== "string" || !line.includes("git")) return null;
  // Nested too deep to follow: fall back to the raw match rather than pass.
  if (depth > 4) return line.match(RAW)?.[1] ?? null;
  const { cmds, nested, open } = split(line);
  const inner = [...nested];
  for (const words of cmds) {
    const sub = inspect(words, inner);
    if (sub) return sub;
  }
  for (const s of inner) {
    const sub = gatedGit(s, depth + 1);
    if (sub) return sub;
  }
  // An unclosed quote swallowed the rest of the line, so the split can't be
  // trusted: ask if the raw text holds a gated git command anywhere.
  if (open) return line.match(RAW)?.[1] ?? null;
  return null;
}
