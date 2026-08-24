// Slack writes go out under the user's name into team channels; a wrong post
// is public and cannot be cleanly unsent. The user posts messages themselves
// or approves the exact text first — the agent drafts in the chat instead.
// Reads (search, read_channel, read_thread, reactions) stay allowed.

const WRITES = /^mcp__slack__slack_(send_message|send_message_draft|schedule_message)$/;

export const REASON =
  "pi-lint: Slack writes are user-only. Draft the message in the chat; the user posts it " +
  "or explicitly approves the exact text. Reads (slack_search_*, slack_read_*) stay allowed.";

export function slackWriteBlock(toolName: string): string | undefined {
  return WRITES.test(toolName) ? REASON : undefined;
}

// codemode executes MCP tools inside its sandbox, so the write hides in the
// script text rather than appearing as its own tool call.
const CODEMODE_WRITE = /slack_(send_message|send_message_draft|schedule_message)\b/;

export function slackWriteInCodemode(code: unknown): string | undefined {
  if (typeof code !== "string" || !CODEMODE_WRITE.test(code)) return undefined;
  return REASON;
}
