import type { PostRule, PostRuleCheck, ToolOutput } from "../engine.ts";
import { stripHeredocs } from "../shell.ts";

// `$?` right after a content-consumer pipe reports the LAST pipe stage's exit code
// (e.g. `head`), not the command under test — a silent wrong-exit-code read. Nobody
// wants the status of `head`/`tail`, so the combination is always the trap.

const PIPE_CONSUMER = /\|\s*(?:head|tail|cut|more|less)\b/;
const DOLLAR_QUESTION = /\$\?/;
// `||` before `|` so the logical or is not mistaken for a pipe
const STATEMENT_SEPARATOR = /\s*(?:\|\||&&|;|\n)\s*/;

// A pipe inside `$(...)` or backticks belongs to the substitution, not to the statement's status.
function stripSubstitutions(command: string): string {
  let out = "";
  let depth = 0;
  for (let i = 0; i < command.length; i++) {
    if (command[i] === "$" && command[i + 1] === "(") {
      depth++;
      i++;
      continue;
    }
    if (depth > 0) {
      if (command[i] === "(") depth++;
      else if (command[i] === ")") depth--;
      continue;
    }
    out += command[i];
  }
  return out.replace(/`[^`]*`/g, "");
}

const NOTE =
  "pi-lint: `$?` after this pipeline reports the last pipe stage's exit code (e.g. `head`), " +
  "not the tested command. Measure without the pipe, or use `PIPESTATUS`.";

export const pipeExitCode: PostRule = {
  id: "warn.pipe-exit-code",
  description:
    "annotate commands that read `$?` right after a content-consumer pipe (head/tail/cut/more/less)",
  check: ({ toolName, command }: ToolOutput): PostRuleCheck => {
    if (toolName !== "bash" || !command) return null;

    // `$?` belongs to the statement right before it; only that one decides
    const statements = stripSubstitutions(stripHeredocs(command))
      .split(STATEMENT_SEPARATOR)
      .filter((s) => s.trim() !== "");
    for (let i = 1; i < statements.length; i++) {
      if (DOLLAR_QUESTION.test(statements[i]) && PIPE_CONSUMER.test(statements[i - 1])) {
        return { annotate: NOTE };
      }
    }
    return null;
  },
};
