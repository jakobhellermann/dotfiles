// Rule registry: one file per rule under rules/, registered here.
import type { PostRule, PreRule } from "./engine.ts";
import { bgWatcherLog } from "./rules/bg-watcher-log.ts";
import { backgroundedRestartChain } from "./rules/backgrounded-restart-chain.ts";
import { foregroundWatch } from "./rules/foreground-watch.ts";
import { gitStash } from "./rules/git-stash.ts";
import { longForegroundTimeout } from "./rules/long-foreground-timeout.ts";
import { nohupUnnecessary } from "./rules/nohup-unnecessary.ts";
import { patternKill } from "./rules/pattern-kill.ts";
import { pipeExitCode } from "./rules/pipe-exit-code.ts";
import { rgReplaceIsm } from "./rules/rg-replace-ism.ts";
import { sandboxDenial } from "./rules/sandbox-denial.ts";
import { slackWriteBlock, slackWriteInCodemode } from "./rules/slack-write.ts";
import { yamlValidate } from "./rules/yaml-validate.ts";
import { dataplsResultInCodemode } from "./rules/datapls-json-in-text.ts";
import { dataplsParseWithoutIsError } from "./rules/datapls-parse-without-iserror.ts";

export const TOOL_WRITE_BLOCKS = { slackWriteBlock, slackWriteInCodemode };

// codemode executes MCP tools inside its sandbox, so these hide in the script text
// rather than appearing as their own tool calls
export const CODEMODE_BLOCKS: { id: string; check: (code: unknown) => string | undefined }[] = [
  { id: "block.slack-write", check: slackWriteInCodemode },
  { id: "block.datapls-json-in-text", check: dataplsResultInCodemode },
  { id: "block.datapls-parse-without-iserror", check: dataplsParseWithoutIsError },
];

export const PRE_RULES: PreRule[] = [
  patternKill,
  rgReplaceIsm,
  bgWatcherLog,
  foregroundWatch,
  backgroundedRestartChain,
  nohupUnnecessary,
  gitStash,
  longForegroundTimeout,
];

export const POST_RULES: PostRule[] = [sandboxDenial, yamlValidate, pipeExitCode];
