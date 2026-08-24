import type { PreRule, PreRuleCheck } from "../engine.ts";
import { isBoundary, tokenize, type Token } from "../lexer.ts";

// pgrep/pkill -f <pattern> matches the tool call's own process: pi runs bash
// as `bash -c '<command>'`, and the pattern is part of that command line.
// pkill then kills its own shell (exit 143). For a pattern whose first char
// is a literal, bracketing the first char ("[s]weep" for "sweep") preserves
// the match semantics while excluding the literal pattern text from matching
// itself. Everything that cannot be rewritten safely is blocked with instructions.

const PATTERN_TOOL = /(^|\/)(pkill|pgrep)$/;
const SHORT_NO_VALUE = new Set(["f", "l", "a", "c", "q", "w", "x", "i", "v", "z", "I", "n", "o"]);
const SHORT_VALUE = new Set(["d", "F", "g", "G", "P", "s", "t", "u", "U"]);
const LONG_NO_VALUE = new Set([
  "full",
  "oldest",
  "newest",
  "list-name",
  "ignore-case",
  "count",
  "quiet",
  "exact",
  "no-headers",
  "inverse",
  "help",
  "version",
]);
const LONG_VALUE = new Set([
  "delimiter",
  "pidfile",
  "pgroup",
  "group",
  "parent",
  "session",
  "terminal",
  "euid",
  "uid",
  "cgroup",
  "ns",
  "signal",
  "logfile",
]);

interface Invocation {
  kind: "fix" | "block" | "skip";
  fix?: { start: number; end: number; text: string };
  pattern?: string;
  reason?: string;
  subject?: string;
}

// Analyze one pgrep/pkill occurrence: locate its pattern argument, decide
// whether the pattern matches the surrounding command (self-match), and
// produce a bracket-trick rewrite or a block reason.
function analyzeInvocation(tokens: Token[], toolIndex: number, command: string): Invocation {
  let full = false;
  let j = toolIndex + 1;
  let pattern: Token | undefined;
  while (j < tokens.length) {
    const t = tokens[j];
    if (t.kind !== "word") return { kind: "skip" };
    if (t.quote !== "") {
      pattern = t;
      break;
    }
    const text = t.text;
    if (text === "--") {
      const next = tokens[j + 1];
      if (isBoundary(next)) return { kind: "skip" };
      pattern = next;
      break;
    }
    if (text.startsWith("--")) {
      const body = text.slice(2);
      if (body.includes("=")) {
        j++;
        continue;
      }
      if (LONG_VALUE.has(body)) {
        if (isBoundary(tokens[j + 1])) return { kind: "skip" };
        j += 2;
        continue;
      }
      if (LONG_NO_VALUE.has(body)) {
        if (body === "full") full = true;
        j++;
        continue;
      }
      return { kind: "block", reason: `unknown long flag "${text}"`, subject: text };
    }
    if (text.startsWith("-")) {
      const body = text.slice(1);
      if (/^\d+$/.test(body) || /^[A-Z][A-Za-z0-9]+$/.test(body)) {
        j++;
        continue;
      }
      if (!/^[A-Za-z]+$/.test(body)) {
        return { kind: "block", reason: `unrecognized flag "${text}"`, subject: text };
      }
      const chars = [...body];
      if (chars.some((ch) => !SHORT_NO_VALUE.has(ch) && !SHORT_VALUE.has(ch))) {
        return { kind: "block", reason: `unknown short flag "${text}"`, subject: text };
      }
      if (chars.some((ch) => SHORT_VALUE.has(ch))) {
        if (chars.length > 1) {
          return {
            kind: "block",
            reason: `combined flag "${text}" mixes a value-taking flag with others`,
            subject: text,
          };
        }
        if (isBoundary(tokens[j + 1])) return { kind: "skip" };
        j += 2;
        continue;
      }
      if (chars.includes("f")) full = true;
      j++;
      continue;
    }
    pattern = t;
    break;
  }
  if (!pattern || !full) return { kind: "skip" };

  const p = pattern.text;
  if (p.startsWith("[")) {
    // Already bracketed: the trick only protects this shell as long as
    // the target string does not appear anywhere else in the command
    // (a path, an env value, another argument). If it does, the regex
    // still matches the calling shell and bracketing protects nothing.
    try {
      if (new RegExp(p).test(command)) {
        return {
          kind: "block",
          reason:
            "the pattern is already bracketed, but the target string appears elsewhere " +
            "in this command, so the regex still matches the calling shell",
          subject: p,
        };
      }
    } catch {
      // fall through: untestable regex is skipped like below
    }
    return { kind: "skip" };
  }
  let selfMatch: boolean;
  try {
    selfMatch = new RegExp(p).test(command);
  } catch {
    return { kind: "skip" };
  }
  if (!selfMatch) return { kind: "skip" };

  if (!/^[A-Za-z0-9_]/.test(p)) {
    return {
      kind: "block",
      reason: `the pattern's first char ("${p[0]}") is a regex metachar, so the bracket-trick rewrite is not semantics-preserving`,
      subject: p,
    };
  }
  const inner = `[${p[0]}]${p.slice(1)}`;
  if (pattern.quote === "'") {
    return {
      kind: "fix",
      fix: { start: pattern.start, end: pattern.end, text: `'${inner}'` },
      pattern: p,
    };
  }
  if (pattern.quote === '"') {
    return {
      kind: "fix",
      fix: { start: pattern.start, end: pattern.end, text: `"${inner}"` },
      pattern: p,
    };
  }
  if (/^[A-Za-z0-9_./=-]+$/.test(p)) {
    return {
      kind: "fix",
      fix: { start: pattern.start, end: pattern.end, text: `'${inner}'` },
      pattern: p,
    };
  }
  return {
    kind: "block",
    reason: `the unquoted pattern contains shell-sensitive chars; quote it and bracket the first char yourself (e.g. '[${p[0]}]${p.slice(1)}' in quotes)`,
    subject: p,
  };
}

function blockReason(detail: string, pattern: string): string {
  return (
    `pgrep/pkill -f with pattern "${pattern}" matches this command's own shell process: ` +
    `the tool runs as \`bash -c '<command>'\`, and the pattern is part of that command line, ` +
    `so pkill kills its own shell (exit 143) and pgrep lists it. ${detail}. ` +
    `Rewrite the call: bracket the pattern's first char so it cannot match itself ` +
    `('[k]eyword' instead of 'keyword'), kill by port instead (ss -ltnp -> PID, fuser -k <port>/tcp), ` +
    `or exclude the own PID from the list (pgrep -f <pattern> | grep -vw $$).`
  );
}

function blockReasonElsewhere(pattern: string): string {
  return (
    `pgrep/pkill -f with pattern "${pattern}": the bracket trick is not enough here - ` +
    `the target string also appears elsewhere in this command (as a path, env value ` +
    `or another argument), so the tool's own shell still matches: pkill kills the ` +
    `calling shell (exit 143), pgrep lists it as a bogus hit. ` +
    `Split the call so the command does not contain the target string at all ` +
    `(kill $(cat <pidfile>), port lookup via ss -ltnp), ` +
    `or move the pattern-bearing parts into a separate tool call.`
  );
}

interface AnalysisResult {
  fixes: Array<{ start: number; end: number; text: string }>;
  block?: string;
}

function analyzeCommand(command: string): AnalysisResult {
  const tokens = tokenize(command);
  const fixes: AnalysisResult["fixes"] = [];
  const fixedPatterns: string[] = [];
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.kind !== "word" || t.quote !== "" || !PATTERN_TOOL.test(t.text)) continue;
    const invocation = analyzeInvocation(tokens, k, command);
    if (invocation.kind === "block") {
      return {
        fixes,
        block: invocation.reason?.includes("already bracketed")
          ? blockReasonElsewhere(invocation.subject ?? "")
          : blockReason(
              invocation.reason ?? "pi-lint could not rewrite the pattern safely",
              invocation.subject ?? "",
            ),
      };
    }
    if (invocation.kind === "fix" && invocation.fix) {
      fixes.push(invocation.fix);
      fixedPatterns.push(invocation.pattern ?? "");
    }
  }
  if (fixes.length > 0) {
    // The bracket rewrite only removes the pattern's own literal from
    // self-matching. Re-test every rewritten pattern against the
    // REWRITTEN command: if the target string survives anywhere else,
    // the regex still matches the calling shell and the fix would be a
    // silent no-op protection.
    let rewritten = command;
    const sorted = [...fixes].sort((a, b) => b.start - a.start);
    for (const f of sorted)
      rewritten = rewritten.slice(0, f.start) + f.text + rewritten.slice(f.end);
    for (const p of fixedPatterns) {
      try {
        if (new RegExp(p).test(rewritten)) {
          return { fixes, block: blockReasonElsewhere(p) };
        }
      } catch {
        // untestable regex: leave the fix in place
      }
    }
  }
  return { fixes };
}

export const patternKill: PreRule = {
  id: "fix.pattern-kill-self-match",
  blockId: "block.pattern-kill-self-match",
  description:
    "bracket pgrep/pkill -f patterns so they cannot match the calling shell itself; block calls that cannot be rewritten safely",
  check: (command: string): PreRuleCheck => {
    const { fixes, block } = analyzeCommand(command);
    if (block) return { block };
    if (fixes.length === 0) return null;
    fixes.sort((a, b) => b.start - a.start);
    let out = command;
    for (const f of fixes) out = out.slice(0, f.start) + f.text + out.slice(f.end);
    return { fix: out };
  },
};
