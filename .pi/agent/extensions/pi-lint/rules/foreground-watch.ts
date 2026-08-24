import type { PreRule, PreRuleCheck } from "../engine.ts";

// A foreground watch is wrong in every case. CI verifies run up to ~20 min, so a bounded
// foreground watch either blocks the turn or dies before the run finishes. Deploy runs of
// Bauhaus services wait for live-environment approval before their live job, a human gate.
// `gh run watch` treats such a waiting run as unfinished, so even a background watch never
// reports the pending approval: the wait has to poll the run's jobs and end on a job in
// status "waiting" (pi-wait-trigger preset gh-run-rerun, RUN_WATCH_SCRIPT).

const WATCH = /\bgh\s+(run\s+watch|pr\s+checks\b[^\n]*--watch)/;

// Searching source or logs for the watch pattern is not running it; rg/grep with the
// pattern as an argument would otherwise always match above.
const SEARCH = /^\s*(rg|grep|fgrep|ag)\b/;

// Quoted text (commit messages, PR bodies, echo) mentions the pattern without running it.
const QUOTED = /'[^']*'|"(?:[^"\\]|\\.)*"/g;

export const foregroundWatch: PreRule = {
  id: "block.foreground-watch",
  description:
    "gh run watch / gh pr checks --watch only in the background (deploy runs wait for human live-environment approval)",
  check: (command: string, input?: Record<string, unknown>): PreRuleCheck => {
    if (input?.background === true) return null;
    if (SEARCH.test(command)) return null;
    if (!WATCH.test(command.replace(QUOTED, "''"))) return null;
    return {
      block:
        `Foreground watch: CI verifies run up to ~20 min, and deploy runs block on ` +
        `live-environment approval, a human gate, for however long it takes. Background the ` +
        `wait. For runs that can wait for an approval, do not use 'gh run watch': it never ` +
        `returns while a job waits for approval. Poll 'gh run view <id> --json status,jobs' and ` +
        `end on a job in status "waiting" (pi-wait-trigger RUN_WATCH_SCRIPT), then tell the user ` +
        `which job needs the approval.`,
    };
  },
};
