// Flat shell lexer for bash tool commands: tokens with character offsets,
// quote info, statement separators, and comment handling. Approximation, not
// a full parser — no heredocs, keywords, or variable resolution. Callers must
// treat anything they cannot classify as no-match.

export interface Token {
  kind: "word" | "sep" | "comment";
  text: string;
  quote: "" | "'" | '"';
  start: number;
  end: number;
}

const SEPARATORS = new Set([";", "&", "|", "(", ")", "<", ">", " ", "\t", "\n"]);

export function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === " " || c === "\t" || c === "\n") {
      i++;
      continue;
    }
    if (c === "#") {
      tokens.push({
        kind: "comment",
        text: src.slice(i + 1),
        quote: "",
        start: i,
        end: src.length,
      });
      break;
    }
    if (SEPARATORS.has(c)) {
      tokens.push({ kind: "sep", text: c, quote: "", start: i, end: i + 1 });
      i++;
      continue;
    }
    if (c === "'" || c === '"') {
      const start = i;
      i++;
      let text = "";
      while (i < src.length && src[i] !== c) {
        if (c === '"' && src[i] === "\\") {
          text += src[i + 1] ?? "";
          i += 2;
          continue;
        }
        text += src[i];
        i++;
      }
      i++;
      tokens.push({ kind: "word", text, quote: c as '"' | "'", start, end: i });
      continue;
    }
    const start = i;
    let text = "";
    while (i < src.length && !SEPARATORS.has(src[i]) && src[i] !== '"' && src[i] !== "'") {
      if (src[i] === "\\") {
        text += src[i + 1] ?? "";
        i += 2;
        continue;
      }
      text += src[i];
      i++;
    }
    tokens.push({ kind: "word", text, quote: "", start, end: i });
  }
  return tokens;
}

export function isBoundary(t: Token | undefined): boolean {
  return !t || t.kind !== "word";
}
