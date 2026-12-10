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

// Subcommands that create commits or move a branch onto new ones.
export const GATED = ["commit", "merge", "revert", "cherry-pick", "am", "rebase", "pull"];

// Flags that end the operation without creating anything.
const STOPS = new Set(["--abort", "--quit", "-h", "--help"]);

// git global options whose value can be the next word.
const TAKES_VALUE = new Set([
  "-c", "-C", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env",
]);

// Words in front of a command that run it, or are shell syntax around it.
const WRAPPERS = new Set([
  "env", "sudo", "doas", "command", "builtin", "exec", "nohup", "time", "nice", "ionice", "xargs", "stdbuf", "caffeinate",
  "then", "else", "elif", "do", "if", "while", "until", "!", "{", "(",
]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);
const INTERESTING = new Set(["git", "eval", ...SHELLS]);

const basename = (w) => w.slice(w.lastIndexOf("/") + 1);

// Splits a command line into simple commands, each a list of words with quotes
// removed. Substitutions ($(...) and backticks) inside double quotes or bare
// words are returned as extra lines to read, in `nested`.
export function split(line) {
  const cmds = [];
  const nested = [];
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
    nested.push(line.slice(i, j));
    return j + 1;
  };
  const backtick = (i) => {
    const j = line.indexOf("`", i);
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
  return { cmds, nested };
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
    if (j === -1) return null;
    k = j;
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
  if (cmd !== "git") return null;
  k++;
  while (words[k]?.startsWith("-")) {
    k += TAKES_VALUE.has(words[k]) ? 2 : 1;
  }
  const sub = words[k];
  if (!GATED.includes(sub)) return null;
  if (words.slice(k + 1).some((w) => STOPS.has(w))) return null;
  return sub;
}

// The first gated git subcommand anywhere in a command line, or null.
export function gatedGit(line, depth = 0) {
  if (typeof line !== "string" || !line.includes("git") || depth > 4) return null;
  const { cmds, nested } = split(line);
  const inner = [...nested];
  for (const words of cmds) {
    const sub = inspect(words, inner);
    if (sub) return sub;
  }
  for (const s of inner) {
    const sub = gatedGit(s, depth + 1);
    if (sub) return sub;
  }
  return null;
}
