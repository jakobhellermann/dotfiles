import type { PreRule, PreRuleCheck } from "../engine.ts";

// A foreground watch is wrong in every case. CI verifies run up to ~20 min, so a bounded
// foreground watch either blocks the turn or dies before the run finishes. Deploy runs of
// Bauhaus services wait for live-environment approval before their live job, a human gate:
// no timeout is right there, the run finishes when the human approves, not when a clock
// expires. Backgrounding is correct for both: a background watch wakes the agent when it
// completes, and the run's state stays readable via 'gh run list'/'gh run view' while it runs.

const WATCH = /\bgh\s+(run\s+watch|pr\s+checks\b[^\n]*--watch)/;

// Searching source or logs for the watch pattern is not running it; rg/grep with the
// pattern as an argument would otherwise always match above.
const SEARCH = /^\s*(rg|grep|fgrep|ag)\b/;

export const foregroundWatch: PreRule = {
  id: "block.foreground-watch",
  description:
    "gh run watch / gh pr checks --watch only in the background (deploy runs wait for human live-environment approval)",
  check: (command: string, input?: Record<string, unknown>): PreRuleCheck => {
    if (input?.background === true) return null;
    if (SEARCH.test(command)) return null;
    if (!WATCH.test(command)) return null;
    return {
      block:
        `Foreground watch: CI verifies run up to ~20 min, and deploy runs block on ` +
        `live-environment approval, a human gate, for however long it takes. Background the ` +
        `watch: its completion wakes you, and the state stays readable via 'gh run list'. For ` +
        "approval-gated deploy runs that is exactly right: it completes when the human approves, " +
        "and you verify the rollout then.",
    };
  },
};
