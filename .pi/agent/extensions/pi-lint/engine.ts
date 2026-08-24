// pi-lint engine: PRE_RULES run before execution; check() returns { fix } to
// rewrite the command, { block } to stop it, or null. POST_RULES run on tool
// results; check() returns { annotate } to append a note for the model, or null.

export type PreRuleCheck = { fix?: string; block?: string } | null;

export interface PreRule {
  /** logged in lint-fires.jsonl when the rule fixes the command */
  id: string;
  /** logged when the rule blocks; defaults to id */
  blockId?: string;
  description: string;
  check: (command: string, input?: Record<string, unknown>) => PreRuleCheck;
}

export interface PreRuleOutcome {
  ruleId: string;
  command: string;
}

export interface PreRulesResult {
  command: string;
  block?: string;
  fired: PreRuleOutcome[];
}

export interface ToolOutput {
  toolName: string;
  text: string;
  /** the bash command for tool_result events; absent when the tool has no command input */
  command?: string;
}

export type PostRuleCheck = { annotate: string } | null;

export interface PostRule {
  /** logged in lint-fires.jsonl when the rule annotates */
  id: string;
  description: string;
  check: (output: ToolOutput) => PostRuleCheck;
}

export interface PostRuleOutcome {
  ruleId: string;
  note: string;
}

/** First matching rule wins, so one denial yields one note. */
export function applyPostRules(output: ToolOutput, rules: PostRule[]): PostRuleOutcome | undefined {
  for (const rule of rules) {
    const check = rule.check(output);
    if (check) return { ruleId: rule.id, note: check.annotate };
  }
  return undefined;
}

export function applyPreRules(
  command: string,
  rules: PreRule[],
  input?: Record<string, unknown>,
): PreRulesResult {
  let current = command;
  const fired: PreRuleOutcome[] = [];
  for (const rule of rules) {
    const check = rule.check(current, input);
    if (!check) continue;
    if (check.block) {
      fired.push({ ruleId: rule.blockId ?? rule.id, command: current });
      return { command: current, block: check.block, fired };
    }
    if (check.fix !== undefined && check.fix !== current) {
      current = check.fix;
      fired.push({ ruleId: rule.id, command: current });
    }
  }
  return { command: current, fired };
}
