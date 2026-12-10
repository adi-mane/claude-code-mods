// fingers matcher: finds URLs, paths, file:line refs, SHAs, IPs, Jira keys and
// GUIDs in terminal text, dedupes them and gives each a short hint.
// Pure JS with no host imports, so the mod and its unit tests
// (matcher.test.ts) load the same file.

// Jira site for ticket keys, from the mod's jiraSite setting. When it is
// empty, keys are copied instead of opened.
let jiraBase = "";
export function setJiraSite(url) {
  const u = String(url ?? "").trim().replace(/\/+$/, "");
  jiraBase = !u ? "" : /\/browse$/.test(u) ? u + "/" : u + "/browse/";
}
export function jiraBaseUrl() {
  return jiraBase;
}
export const ALPHABET = "asdfjklghqwertyuiopzxcvbnm";

// Display and claim order. A span claimed by an earlier kind can't be matched
// again by a later one (an IP inside a URL stays part of the URL).
export const KINDS = ["url", "path", "fileline", "sha", "ip", "jira", "guid"];
const CLAIM_ORDER = ["url", "fileline", "path", "guid", "sha", "ip", "jira"];

const ANSI = /\x1b\[[0-?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
export function stripAnsi(s) {
  return s.replace(ANSI, "");
}

// Characters a URL may contain (RFC 3986 plus %), used for wrap continuation.
const URL_CHARS = /^[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+$/;
const URL_RE = /\bhttps?:\/\/[^\s<>"'`{}|\\^]+/g;

function count(s, ch) {
  let n = 0;
  for (const c of s) if (c === ch) n++;
  return n;
}

// Drops trailing punctuation that belongs to the sentence, and closing
// brackets that have no opening partner inside the match.
export function trimTrailing(s) {
  const pairs = { ")": "(", "]": "[", "}": "{", ">": "<" };
  for (;;) {
    const last = s[s.length - 1];
    if (last && ".,;:!?'\"*_~".includes(last)) {
      s = s.slice(0, -1);
      continue;
    }
    if (last && pairs[last] && count(s, pairs[last]) < count(s, last)) {
      s = s.slice(0, -1);
      continue;
    }
    return s;
  }
}

// Leading decoration on a continuation row: indentation, box drawing, the
// tool-output elbow Claude Code draws.
const ROW_LEAD = /^[\s│┃|⎿>]*/;

function continuation(url, line, next, width) {
  if (next == null) return null;
  const lead = next.match(ROW_LEAD)[0];
  const rest = next.slice(lead.length);
  // A list bullet or number starts a new item, never a wrapped URL.
  if (/^(?:[-*+•]|\d+[.)])\s/.test(rest)) return null;
  const tok = rest.match(/^\S+/)?.[0];
  if (!tok || !URL_CHARS.test(tok)) return null;
  if (width) {
    // Known width: the row must have been full.
    if (line.length < width - 1) return null;
  } else {
    // Unknown width: only long rows, and the join must look like URL structure.
    if (line.length < 50) return null;
    const sepEnd = /[/?&=#%\-_.+]$/.test(url);
    const structural = /[/?&=#%]/.test(tok) || /\d/.test(tok) || /[-_]/.test(tok);
    if (!sepEnd && !structural) return null;
    // Prose after the token ("foo/bar and then") means it's a new sentence.
    if (/^\S+\s+[a-z]+\s+[a-z]+/.test(rest) && !/[/?&=#%]/.test(tok)) return null;
  }
  return { lead: lead.length, tok };
}

const PATH_RE =
  /(?<![\w:/.~\-@%+=…])((?:~|\.{1,2})?\/[\w.@+\-%~,=]+(?:\/[\w.@+\-%~,=]*)*|[\w.\-]+(?:\/[\w.@+\-%~,=]+)+\/?|[\w\-]+\.[A-Za-z][A-Za-z0-9]{0,7}|[A-Za-z]:\\(?:[\w.@+\-%~,=]+\\?)*)((?::\d+){1,2})?/g;
const SHA_RE = /(?<![\w\-./])[0-9a-f]{7,40}(?![\w\-])/g;
const GUID_RE = /(?<![\w\-])[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?![\w\-])/g;
const OCTET = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
const IP_RE = new RegExp(`(?<![\\w.])(?:${OCTET}\\.){3}${OCTET}(?:/\\d{1,2}|:\\d{1,5})?(?!\\w|\\.\\d)`, "g");
const JIRA_RE = /(?<![\w\-/.])([A-Z][A-Z0-9]{1,14})-(\d{1,6})(?![\w\-])/g;
const JIRA_DENY = new Set(
  "UTF SHA ISO GPT TLS SSL AES RFC CVE HTTP IPV ARM MD PEP ES COVID BS EN IEC IEEE WCAG KB MS TCP UDP LTS RHEL OPUS SONNET HAIKU FABLE CLAUDE WIN SQL TSQL PII PCI SOC NIST X509 BASE PDF A4 AZ DP MB H264 H265 MP".split(" "),
);
const FILE_EXT_DENY = /^(?:e\.g|i\.e|etc|vs|v\d+(?:\.\d+)*|\d+(?:\.\d+)+)$/i;

function overlaps(claims, a, b) {
  return claims.some(([s, e]) => a < e && b > s);
}

// One raw candidate per occurrence: {kind, text, value, row, col, end, context, ...}
export function scan(text, opts = {}) {
  const lines = stripAnsi(text).split(/\r?\n/);
  const claims = lines.map(() => []);
  // Paths that only count if they exist claim softly: a later match under one
  // is dropped in finalize() only when that path is confirmed.
  const soft = lines.map(() => []);
  const found = [];
  const add = (m) => {
    found.push(m);
  };
  const ctx = (line, start, end) => {
    const t = line.replace(/\s+/g, " ");
    if (t.length <= 110) return t.trim();
    const s = Math.max(0, start - 40);
    return (s > 0 ? "…" : "") + line.slice(s, Math.max(end, s + 100)).trim() + "…";
  };

  for (const kind of CLAIM_ORDER) {
    lines.forEach((line, row) => {
      const take = (start, end) => {
        if (overlaps(claims[row], start, end)) return false;
        claims[row].push([start, end]);
        return true;
      };
      const shadow = (start, end) => soft[row].filter(([s, e]) => start < e && end > s).map(([, , v]) => v);
      if (kind === "url") {
        for (const m of line.matchAll(URL_RE)) {
          let url = trimTrailing(m[0]);
          const start = m.index;
          if (!take(start, start + url.length)) continue;
          // Join rows when the URL was hard-wrapped at the right edge.
          let r = row;
          let cur = line;
          let endCol = start + url.length;
          while (endCol === cur.trimEnd().length) {
            const c = continuation(url, cur, lines[r + 1], opts.width);
            if (!c) break;
            const piece = trimTrailing(c.tok);
            const whole = piece.length === c.tok.length;
            url += piece;
            r += 1;
            cur = lines[r];
            claims[r].push([c.lead, c.lead + piece.length]);
            endCol = c.lead + piece.length;
            if (!whole) break;
          }
          add({ kind: "url", text: url, value: url, row, col: start, end: start + m[0].length, context: ctx(line, start, start + url.length) });
        }
      } else if (kind === "path" || kind === "fileline") {
        for (const m of line.matchAll(PATH_RE)) {
          const raw = m[1];
          const lineRef = m[2];
          if ((kind === "fileline") !== Boolean(lineRef)) continue;
          let p = raw;
          if (!/^\.+$/.test(p)) p = trimTrailing(p);
          if (!p || p === "/" || p === "~" || /^\.+\/?$/.test(p)) continue;
          if (/^\/\//.test(p)) continue; // protocol-relative or comment
          const start = m.index;
          const end = start + p.length + (lineRef && p.length === raw.length ? lineRef.length : 0);
          const isWin = /^[A-Za-z]:\\/.test(p);
          const isAbs = p.startsWith("/") || p.startsWith("~/") || isWin;
          const bare = !p.includes("/") && !isWin; // file.ext with no folder
          if (bare && FILE_EXT_DENY.test(p)) continue;
          if (bare && /^\d/.test(p)) continue;
          const segments = p.split(/[\\/]/).filter(Boolean).length;
          const needsCheck = !isAbs || segments < 2;
          if (!isAbs && /^[\d./]+$/.test(p)) continue; // CIDR, date, fraction
          const shownLine = lineRef && p.length === raw.length ? lineRef : "";
          const k = shownLine ? "fileline" : "path";
          if (k !== kind) continue;
          if (overlaps(claims[row], start, end)) continue;
          if (needsCheck) soft[row].push([start, end, p]);
          else claims[row].push([start, end]);
          const [ln, colNo] = shownLine.split(":").filter(Boolean).map(Number);
          add({ kind: k, text: p + shownLine, value: p, line: ln, column: colNo, row, col: start, end, needsCheck, isAbs, isWin, context: ctx(line, start, end) });
        }
      } else {
        const re = { sha: SHA_RE, guid: GUID_RE, ip: IP_RE, jira: JIRA_RE }[kind];
        for (const m of line.matchAll(re)) {
          const s = m[0];
          if (kind === "sha" && !(/\d/.test(s) && /[a-f]/.test(s))) continue;
          if (kind === "jira" && JIRA_DENY.has(m[1])) continue;
          const start = m.index;
          if (!take(start, start + s.length)) continue;
          const value = kind === "jira" && jiraBase ? jiraBase + s : s;
          add({ kind, text: s, value, row, col: start, end: start + s.length, under: shadow(start, start + s.length), context: ctx(line, start, start + s.length) });
        }
      }
    });
  }
  return found;
}

// The path texts finalize() needs confirmed, for one batched existence check.
export function toCheck(found) {
  return [...new Set(found.filter((m) => m.needsCheck).map((m) => m.value))];
}

// Label for links people recognise by site.
export function site(url) {
  if (/^https?:\/\/[^/]*outlook\.(office|office365|live)\.com/i.test(url)) return "outlook";
  if (/^https?:\/\/[^/]*teams\.(microsoft|live)\.com/i.test(url)) return "teams";
  if (/^https?:\/\/[^/]*sharepoint\.com/i.test(url)) return "sharepoint";
  if (/^https?:\/\/(www\.)?claude\.ai\//i.test(url)) return "claude";
  if (/^https?:\/\/[^/]*atlassian\.net\//i.test(url)) return "jira";
  return null;
}

// Keeps paths the caller confirmed (exists: Set of path text), sorts by kind
// then bottom row first, and dedupes identical text.
export function finalize(found, exists = null) {
  const ok = (m) => !m.needsCheck || (exists && exists.has(m.value));
  const keep = found.filter((m) => ((m.kind === "path" || m.kind === "fileline") ? ok(m) : !(m.under ?? []).some((p) => exists && exists.has(p))));
  const rank = (k) => KINDS.indexOf(k);
  keep.sort((a, b) => rank(a.kind) - rank(b.kind) || b.row - a.row || a.col - b.col);
  const seen = new Set();
  const out = [];
  for (const m of keep) {
    if (seen.has(m.text)) continue;
    seen.add(m.text);
    out.push({ ...m, site: m.kind === "url" ? site(m.value) : null });
  }
  return out;
}

// Prefix-free hints: single letters while they last, then two-letter hints
// under prefixes taken from the end of the alphabet.
export function hints(n, alphabet = ALPHABET) {
  const k = alphabet.length;
  if (n <= k) return [...alphabet.slice(0, n)];
  const p = Math.min(k, Math.ceil((n - k) / (k - 1)));
  const singles = alphabet.slice(0, k - p);
  const prefixes = alphabet.slice(k - p);
  const out = [...singles];
  for (const a of prefixes) for (const b of alphabet) out.push(a + b);
  return out.slice(0, n);
}

export function withHints(list, alphabet = ALPHABET) {
  const hs = hints(list.length, alphabet);
  return list.map((m, i) => ({ ...m, hint: hs[i] }));
}

// What "open" does for a match: {action: "open"|"copy"|"reveal", target}.
export function plan(m, { mode = "open", reveal = false, remote = false, cwd = "", home = "" } = {}) {
  const copy = { action: "copy", target: m.text };
  if (mode === "copy") return copy;
  if (m.kind === "url" || (m.kind === "jira" && m.value !== m.text)) return { action: "open", target: m.value };
  if (m.kind === "path" || m.kind === "fileline") {
    if (remote || m.isWin) return { ...copy, note: "path is on another machine" };
    const abs = resolvePath(m.value, cwd, home);
    if (!reveal && runsWhenOpened(abs)) return { action: "reveal", target: abs, note: "opening it would run it" };
    return { action: reveal ? "reveal" : "open", target: abs };
  }
  return copy; // sha, ip, guid, and Jira keys when no site is set
}

// macOS runs these, or installs them, when they are opened rather than
// showing them. fingers reveals them in Finder instead.
const RUNS_WHEN_OPENED =
  /\.(?:app|command|terminal|tool|workflow|action|prefpane|saver|qlgenerator|mdimporter|pkg|mpkg|mobileconfig|fileloc|inetloc|webloc|jar|scpt|scptd|applescript|osax|kext|systemextension)\/?$/i;
export function runsWhenOpened(p) {
  return RUNS_WHEN_OPENED.test(String(p ?? ""));
}

export function resolvePath(p, cwd, home) {
  if (p.startsWith("~/")) return home.replace(/\/$/, "") + p.slice(1);
  if (p.startsWith("/")) return p;
  const base = (cwd || home || "").replace(/\/$/, "");
  const parts = (base + "/" + p).split("/");
  const out = [];
  for (const s of parts) {
    if (s === "" || s === ".") continue;
    if (s === "..") out.pop();
    else out.push(s);
  }
  return "/" + out.join("/");
}

// Key handling for a hint buffer. Returns {state: "more"|"done"|"none", match}.
export function press(list, typed) {
  const exact = list.find((m) => m.hint === typed);
  if (exact) return { state: "done", match: exact };
  if (list.some((m) => m.hint.startsWith(typed))) return { state: "more" };
  return { state: "none" };
}
