import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { applyPostRules, applyPreRules } from "./engine.ts";
import { POST_RULES, PRE_RULES, TOOL_WRITE_BLOCKS, CODEMODE_BLOCKS } from "./rules.ts";

const FIRES_LOG = path.join(os.homedir(), ".pi/agent/lint-fires.jsonl");

function logFire(record: Record<string, unknown>) {
  try {
    fs.appendFileSync(FIRES_LOG, JSON.stringify(record) + "\n");
  } catch {
    // never fail a tool call because the audit log is unwritable
  }
}

export default function (pi: ExtensionAPI) {
  if (process.env.PI_LINT === "off") return;

  pi.on("tool_result", (event) => {
    const text = event.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
    const command = typeof event.input?.command === "string" ? event.input.command : undefined;
    const outcome = applyPostRules({ toolName: event.toolName, text, command }, POST_RULES);
    if (!outcome) return undefined;
    logFire({
      ts: new Date().toISOString(),
      ruleIds: [outcome.ruleId],
      blocked: false,
      tool: event.toolName,
      input: event.input,
    });
    return { content: [...event.content, { type: "text", text: outcome.note }] };
  });

  pi.on("tool_call", (event) => {
    const codemodeBlock =
      event.toolName === "codemode"
        ? CODEMODE_BLOCKS.flatMap((rule) => {
            const reason = rule.check(event.input?.code);
            return reason ? { id: rule.id, reason } : [];
          })
        : [];
    const directBlock = TOOL_WRITE_BLOCKS.slackWriteBlock(event.toolName);
    if (codemodeBlock.length > 0 || directBlock) {
      logFire({
        ts: new Date().toISOString(),
        ruleIds: [...codemodeBlock.map((b) => b.id), ...(directBlock ? ["block.slack-write"] : [])],
        blocked: true,
        tool: event.toolName,
        input: event.input,
      });
      return { block: true, reason: directBlock ?? codemodeBlock[0].reason };
    }
    if (event.toolName !== "bash") return;
    const command = event.input.command;
    if (typeof command !== "string" || command === "") return;

    const result = applyPreRules(command, PRE_RULES, event.input);
    if (result.fired.length > 0) {
      logFire({
        ts: new Date().toISOString(),
        ruleIds: result.fired.map((f) => f.ruleId),
        blocked: result.block !== undefined,
        command,
        rewritten: result.command,
      });
    }
    if (result.block) {
      return { block: true, reason: result.block };
    }
    if (result.command !== command) {
      event.input.command = result.command;
    }
    return undefined;
  });
}
