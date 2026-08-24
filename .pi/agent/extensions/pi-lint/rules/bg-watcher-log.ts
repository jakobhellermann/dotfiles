import type { PreRule, PreRuleCheck } from "../engine.ts";

// Background watchers (poll loops, `gh run watch`, `tail -f`, ...) that write
// their progress only to stdout are hard to inspect later: bash_output is
// capped, and once the task finishes the buffer is the only trace. A log file
// makes the progress durable and greppable. Rewriting the command
// automatically (appending `| tee`) would swallow the watcher's exit code, so
// the rule blocks and lets the caller redirect consciously.

const WATCH_COMMANDS = [
  /\bgh\s+run\s+watch\b/,
  /\btail\s+(-[A-Za-z]*f[A-Za-z]*\s|--follow\b)/,
  /\bdocker\s+logs\b[^;|]*(-[A-Za-z]*f[A-Za-z]*\s|--follow\b)/,
  /\bkubectl\b[^;|]*--watch\b/,
];

const POLL_LOOP = /\b(for|while)\b[\s\S]*\bdo\b[\s\S]*\bsleep\b/;

// a real file target: `> /path`, `>> /path`, `2> /path`, or `tee`
const FILE_LOG = />{1,2}\s*(\/|[A-Za-z0-9_.-]*\/)|\btee\b/;

const isWatcher = (command: string): boolean =>
  WATCH_COMMANDS.some((re) => re.test(command)) || POLL_LOOP.test(command);

export const bgWatcherLog: PreRule = {
  id: "block.bg-watcher-without-log",
  description:
    "background watchers (poll loops, gh run watch, tail -f) must tee/redirect their output to a log file",
  check: (command: string, input?: Record<string, unknown>): PreRuleCheck => {
    if (input?.background !== true) return null;
    if (!isWatcher(command)) return null;
    if (FILE_LOG.test(command)) return null;
    return {
      block:
        `Background watcher without a log file: its progress goes to stdout only, which is ` +
        `capped in bash_output and lost when the task exits. Redirect the watcher's output to a ` +
        `file, e.g. 'exec > >(tee -a /tmp/watcher.log) 2>&1' as the first line, or append each ` +
        'step with "echo <status> >> /tmp/watcher.log", so the state stays inspectable while it runs.',
    };
  },
};
