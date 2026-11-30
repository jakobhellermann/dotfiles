import type { PreRule, PreRuleCheck } from "../engine.ts";
import { tokenize, type Token } from "../lexer.ts";

// rg -rn <pattern> is a grep-ism: in ripgrep, -r is --replace (value-taking),
// not recursion — rg searches recursively by default. The cluster "-rn" is
// parsed as --replace=n, so every match prints the literal "n" instead of the
// matched text. Heuristic: a bare short-flag cluster containing r[nH] is the
// grep-ism. Known trade-off: an unquoted flag VALUE that literally looks like
// the cluster (rg -e -rn x) blocks too — a block with a clear reason is the
// safe direction; quoted values and anything after -- do not fire.

const RG_TOOL = /(^|\/)rg$/;

function blockReason(cluster: string): string {
  return (
    `ripgrep: -r is --replace (takes the replacement text as its value), not recursion — ` +
    `rg searches recursively by default. "${cluster}" is parsed as --replace=<rest>, so every ` +
    `match prints that literal instead of the matched text. Use "rg -n <pattern>" for a ` +
    `recursive search with line numbers.`
  );
}

const EMPTY_REPLACE_REASON =
  `ripgrep: an empty -r/--replace value prints every match as an empty string, so the output ` +
  `looks like matches without content. Drop -r for a plain search; to strip text, use sed.`;

function scanRgArgs(tokens: Token[], toolIndex: number): string | undefined {
  for (let j = toolIndex + 1; j < tokens.length; j++) {
    const t = tokens[j];
    if (t.kind !== "word") return undefined;
    if (t.quote !== "") continue;
    if (t.text === "--") return undefined;
    if (t.text === "--replace=") return EMPTY_REPLACE_REASON;
    if (t.text === "-r" || t.text === "--replace") {
      const value = tokens[j + 1];
      if (value?.kind === "word" && value.text === "") return EMPTY_REPLACE_REASON;
    }
    if (/^-[A-Za-z0-9]+$/.test(t.text) && /r[nH]/.test(t.text)) {
      return blockReason(t.text);
    }
  }
  return undefined;
}

export const rgReplaceIsm: PreRule = {
  id: "block.rg-replace-ism",
  description:
    "block rg calls where -r (ripgrep's --replace) is used in the grep sense of recursion (rg -rn), silently replacing matches with flag text",
  check: (command: string): PreRuleCheck => {
    const tokens = tokenize(command);
    for (let k = 0; k < tokens.length; k++) {
      const t = tokens[k];
      if (t.kind !== "word" || t.quote !== "" || !RG_TOOL.test(t.text)) continue;
      const block = scanRgArgs(tokens, k);
      if (block) return { block };
    }
    return null;
  },
};
