import type { PostRule, PostRuleCheck, ToolOutput } from "../engine.ts";

// The nono marker only appears when the tool call itself fails; a denial inside
// a pipeline that exits 0 shows up as a bare "permission denied".

const NONO_MARKER = "[nono sandbox diagnostic]";
const GENERIC_DENIAL = /permission denied|operation not permitted|\bEACCES\b|\bEPERM\b/i;

const MARKED_NOTE =
  "pi-lint: nono sandbox denial. Stop and present the blocked path plus grant options " +
  "(one-off --allow restart or profile change) to the user via ask_user before running " +
  "anything else. A working alternative route does not count as resolving the denial.";

const GENERIC_NOTE =
  "pi-lint: permission error in tool output. Run `nono why --self --path <path> --op <op>` " +
  "for the denied path first. DENIED = sandbox denial: stop and ask the user via ask_user " +
  "with path + grant options, do not route around it. ALLOWED = a real Unix permission error.";

export const sandboxDenial: PostRule = {
  id: "warn.sandbox-denial",
  description:
    "annotate tool results that contain a sandbox or permission denial, so it is reported to the user instead of worked around",
  check: ({ toolName, text }: ToolOutput): PostRuleCheck => {
    if (text.includes(NONO_MARKER)) return { annotate: MARKED_NOTE };
    // file-reading tools return file content, where these phrases are data, not errors
    if (toolName !== "bash") return null;
    if (GENERIC_DENIAL.test(text)) return { annotate: GENERIC_NOTE };
    return null;
  },
};
