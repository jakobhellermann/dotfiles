import type { PreRule, PreRuleCheck } from "../engine.ts";

// A long foreground timeout turns a hang into minutes of dead time: the result arrives only when
// the clock expires, not when the hang starts. Up to 60 s is the default budget; 61-180 s needs a
// stated reason in the command; beyond that the command belongs in the background.

export const DEFAULT_MAX_S = 60;
export const JUSTIFIED_MAX_S = 180;
const REASON_MARKER = /#\s*long-wait:\s*\S/;

export const longForegroundTimeout: PreRule = {
  id: "block.long-foreground-timeout",
  description: `foreground bash timeouts above ${DEFAULT_MAX_S}s need '# long-wait: <reason>', above ${JUSTIFIED_MAX_S}s background`,
  check: (command: string, input?: Record<string, unknown>): PreRuleCheck => {
    if (input?.background === true) return null;
    const timeout = input?.timeout;
    if (typeof timeout !== "number" || timeout <= DEFAULT_MAX_S) return null;
    if (timeout > JUSTIFIED_MAX_S) {
      return {
        block:
          `Foreground timeout ${timeout}s > ${JUSTIFIED_MAX_S}s: a hang costs the full timeout. ` +
          "Run it with background: true and set an observable stop signal (log line via " +
          "'logsnap commit --wait-for', bash_watch on the task), then check the first progress " +
          "within a minute instead of waiting for the clock.",
      };
    }
    if (REASON_MARKER.test(command)) return null;
    return {
      block:
        `Foreground timeout ${timeout}s > ${DEFAULT_MAX_S}s without a reason. Either lower it to ` +
        `<= ${DEFAULT_MAX_S}s, background the command, or add a '# long-wait: <why it needs this ` +
        `long>' comment to the command (max ${JUSTIFIED_MAX_S}s).`,
    };
  },
};
