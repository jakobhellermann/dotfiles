import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPostRules, applyPreRules } from "./engine.ts";
import { POST_RULES, PRE_RULES, TOOL_WRITE_BLOCKS } from "./rules.ts";
import { REASON } from "./rules/slack-write.ts";
import { CODEMODE_BLOCKS } from "./rules.ts";

const runCodemode = (code: unknown) =>
  CODEMODE_BLOCKS.flatMap((rule) => {
    const reason = rule.check(code);
    return reason ? { id: rule.id, reason } : [];
  });

const run = (command: string) => applyPreRules(command, PRE_RULES);

test("pkill -f with plain literal pattern is bracketed", () => {
  const r = run("pkill -f sweep-prokom");
  assert.equal(r.command, "pkill -f '[s]weep-prokom'");
  assert.ok(!r.block);
  assert.deepEqual(
    r.fired.map((f) => f.ruleId),
    ["fix.pattern-kill-self-match"],
  );
});

test("quoted pattern keeps its quotes", () => {
  const r = run("pkill -f 'sweep-prokom.sh'");
  assert.equal(r.command, "pkill -f '[s]weep-prokom.sh'");
  assert.ok(!r.block);
});

test("kill $(pgrep -f ...) is fixed at the pgrep", () => {
  const r = run("kill $(pgrep -f foo)");
  assert.equal(r.command, "kill $(pgrep -f '[f]oo')");
  assert.ok(!r.block);
});

test("combined short flags containing f are handled", () => {
  const r = run("pgrep -fl nautilusctl");
  assert.equal(r.command, "pgrep -fl '[n]autilusctl'");
});

test("absolute path invocation is handled", () => {
  const r = run("/usr/bin/pkill -f mydaemon");
  assert.equal(r.command, "/usr/bin/pkill -f '[m]ydaemon'");
});

test("multiple occurrences are all fixed", () => {
  const r = run("pkill -f alpha; pgrep -f beta");
  assert.equal(r.command, "pkill -f '[a]lpha'; pgrep -f '[b]eta'");
});

test("value-taking flags keep their value", () => {
  const r = run("pkill -s TERM -f foo");
  assert.equal(r.command, "pkill -s TERM -f '[f]oo'");
});

test("already bracketed pattern is left alone", () => {
  const r = run("pkill -f '[s]weep-prokom'");
  assert.equal(r.command, "pkill -f '[s]weep-prokom'");
  assert.deepEqual(r.fired, []);
});

test("pattern that does not self-match is left alone", () => {
  const r = run("pgrep -f '^python'");
  assert.equal(r.command, "pgrep -f '^python'");
  assert.deepEqual(r.fired, []);
});

test("no -f means no full-command match, no fire", () => {
  const r = run("pgrep nautilusctl");
  assert.equal(r.command, "pgrep nautilusctl");
  assert.deepEqual(r.fired, []);
});

test("pattern in a comment does not fire", () => {
  const r = run("echo hi # pkill -f foo");
  assert.equal(r.command, "echo hi # pkill -f foo");
  assert.deepEqual(r.fired, []);
});

test("regex-metachar first char is blocked, not fixed", () => {
  const r = run("pkill -f '.*python'");
  assert.ok(r.block);
  assert.ok(r.block!.includes("bracket"));
  assert.ok(r.block!.includes(".*python"), "reason names the pattern");
  assert.deepEqual(
    r.fired.map((f) => f.ruleId),
    ["block.pattern-kill-self-match"],
  );
  assert.equal(r.command, "pkill -f '.*python'");
});

test("unknown flag is blocked", () => {
  const r = run("pkill --bogus -f foo");
  assert.ok(r.block);
});

test("pattern also appearing as an env value blocks instead of fixing", () => {
  const cmd =
    "dpid=$(pgrep -f 'barback-uber.jar' | head -1); [ -n \"$dpid\" ] && kill $dpid; " +
    "export BARISTA_BARBACK_JAR=/x/barback/target/barback-uber.jar";
  const r = run(cmd);
  assert.ok(r.block, "string elsewhere in the command must block, not fix");
  assert.ok(r.block!.includes("barback-uber.jar"), "reason names the pattern");
  assert.equal(r.command, cmd, "block discards the rewrite");
  assert.deepEqual(
    r.fired.map((f) => f.ruleId),
    ["block.pattern-kill-self-match"],
  );
});

test("pattern also appearing as a path argument blocks instead of fixing", () => {
  const cmd = "pgrep -f 'barback-uber.jar' | head -2; ls -la /x/barback-uber.jar";
  const r = run(cmd);
  assert.ok(r.block);
  assert.equal(r.command, cmd);
});

test("already-bracketed pattern that matches elsewhere is blocked", () => {
  const cmd =
    "kill $(pgrep -f '[b]arback-uber.jar' | head -1); " +
    "export JAR=/x/barback/target/barback-uber.jar";
  const r = run(cmd);
  assert.ok(r.block, "bracketed pattern + string elsewhere still self-matches");
  assert.ok(r.block!.includes("[b]arback-uber.jar"), "reason names the bracketed pattern");
  assert.equal(r.command, cmd);
});

test("already-bracketed pattern without elsewhere-occurrence stays untouched", () => {
  const cmd = "pkill -f '[s]weep-prokom'";
  const r = run(cmd);
  assert.ok(!r.block);
  assert.equal(r.command, cmd);
  assert.deepEqual(r.fired, []);
});

test("combined flag mixing a value flag is blocked", () => {
  const r = run("pkill -sf foo");
  assert.ok(r.block);
});

test("quoted pattern with shell chars inside is fixed", () => {
  const r = run("pkill -f 'foo;rm'");
  assert.equal(r.command, "pkill -f '[f]oo;rm'");
});

test("unquoted pattern with shell chars is blocked", () => {
  const r = run("pkill -f foo*");
  assert.ok(r.block);
  assert.equal(r.command, "pkill -f foo*");
});

test("quoted pattern that self-matches is fixed", () => {
  const r = run('pkill -f "sweep-prokom"');
  assert.equal(r.command, 'pkill -f "[s]weep-prokom"');
});

test("session example: the command that killed the sweep", () => {
  const r = run("pkill -f sweep-prokom.sh; sleep 1; echo done");
  assert.equal(r.command, "pkill -f '[s]weep-prokom.sh'; sleep 1; echo done");
  assert.ok(!r.block);
});

// --- rg -rn grep-ism (block.rg-replace-ism) ---

test("rg -rn grep-ism is blocked", () => {
  const r = run("rg -rn TODO");
  assert.ok(r.block && r.block.includes("--replace"));
  assert.deepEqual(
    r.fired.map((f) => f.ruleId),
    ["block.rg-replace-ism"],
  );
  assert.equal(r.command, "rg -rn TODO");
});

test("rg -rnH is blocked", () => {
  assert.ok(run("rg -rnH TODO").block);
});

test("rg -rH is blocked", () => {
  assert.ok(run("rg -rH TODO").block);
});

test("rg -rn after other flags is blocked", () => {
  assert.ok(run("rg -m 5 -rn foo").block);
});

test("absolute path rg is blocked too", () => {
  assert.ok(run("/usr/bin/rg -rn foo").block);
});

test("plain rg -n passes", () => {
  const r = run("rg -n TODO");
  assert.ok(!r.block);
  assert.deepEqual(r.fired, []);
});

test("grep -rn is correct usage and passes", () => {
  const r = run("grep -rn TODO");
  assert.deepEqual(r.fired, []);
});

test("legit rg replace passes", () => {
  assert.deepEqual(run("rg -r 'x' y").fired, []);
  assert.deepEqual(run("rg -rfoo bar").fired, []);
  assert.deepEqual(run("rg --replace n foo").fired, []);
});

test("rg -e with dash pattern passes (value is not a flag)", () => {
  assert.deepEqual(run("rg -e '-rn' x").fired, []);
});

test("unquoted dash value that looks like the cluster blocks (accepted trade-off)", () => {
  assert.ok(run("rg -e -rn x").block);
});

test("rg -- separator passes", () => {
  assert.deepEqual(run("rg -- -rn x").fired, []);
});

test("rg in a comment does not fire", () => {
  assert.deepEqual(run("echo hi # rg -rn foo").fired, []);
});

const post = (toolName: string, text: string, command?: string) =>
  applyPostRules({ toolName, text, command }, POST_RULES);

test("nono diagnostic marker annotates any tool", () => {
  const text =
    "EACCES: permission denied, open '/x'\n[nono sandbox diagnostic]\nThis looks like ...";
  assert.equal(post("read", text)?.ruleId, "warn.sandbox-denial");
  assert.match(post("bash", text)!.note, /ask_user/);
});

test("bare permission denied in bash output asks for nono why", () => {
  const r = post(
    "bash",
    "Failed to obtain podman configuration: mkdir /run/user/1000/libpod: permission denied",
  );
  assert.equal(r?.ruleId, "warn.sandbox-denial");
  assert.match(r!.note, /nono why/);
});

test("EPERM and operation not permitted are detected in bash output", () => {
  assert.ok(post("bash", "rm: cannot remove 'x': Operation not permitted"));
  assert.ok(post("bash", "Error: EPERM: operation not permitted, rename"));
});

test("permission phrases in read results are file content, not denials", () => {
  assert.equal(post("read", "- Sandbox-Blocker: Permission denied melden"), undefined);
});

test("quoted permission phrases in printed source code are not denials", () => {
  assert.equal(post("bash", '\t\t\tPermissionDenied => "permission denied"'), undefined);
  assert.equal(post("read", 'const NONO_MARKER = "[nono sandbox diagnostic]";'), undefined);
});

test("permission denied at line start is detected", () => {
  assert.ok(post("bash", "Permission denied (publickey)."));
});

test("clean bash output is not annotated", () => {
  assert.equal(post("bash", "Tests run: 7, Failures: 0"), undefined);
  assert.equal(post("bash", "EACCESSIBLE is not a word"), undefined);
});

const runBg = (command: string) => applyPreRules(command, PRE_RULES, { background: true });

test("background poll loop without log file is blocked", () => {
  const r = runBg("for i in $(seq 1 30); do rid=$(gh run list --limit 1); sleep 20; done");
  assert.ok(r.block);
  assert.deepEqual(
    r.fired.map((f) => f.ruleId),
    ["block.bg-watcher-without-log"],
  );
});

test("background gh run watch without redirect is blocked", () => {
  const r = runBg("gh run watch 123 -R sipgate/foo --exit-status");
  assert.ok(r.block);
});

test("background watcher with file redirect passes", () => {
  assert.equal(
    runBg("gh run watch 123 -R sipgate/foo --exit-status >/tmp/pi-wf/watch.log 2>&1").block,
    undefined,
  );
  assert.equal(
    runBg("for i in $(seq 1 5); do echo step >>/tmp/w.log; sleep 20; done").block,
    undefined,
  );
});

test("foreground poll loop without log file passes", () => {
  assert.equal(run("for i in 1 2 3; do sleep 1; done").block, undefined);
});

test("background non-watcher without log file passes", () => {
  assert.equal(runBg("docker build -t foo . 2>&1 | tail -5").block, undefined);
  assert.equal(runBg("sleep 60 && curl -s localhost:8080/health").block, undefined);
});

test("slack write tools are blocked directly and through codemode", () => {
  assert.equal(TOOL_WRITE_BLOCKS.slackWriteBlock("mcp__slack__slack_send_message"), REASON);
  assert.equal(TOOL_WRITE_BLOCKS.slackWriteBlock("mcp__slack__slack_schedule_message"), REASON);
  assert.equal(TOOL_WRITE_BLOCKS.slackWriteBlock("mcp__slack__slack_send_message_draft"), REASON);
  assert.equal(TOOL_WRITE_BLOCKS.slackWriteBlock("mcp__slack__slack_read_channel"), undefined);
  assert.equal(TOOL_WRITE_BLOCKS.slackWriteBlock("mcp__slack__slack_search_public"), undefined);
  assert.equal(TOOL_WRITE_BLOCKS.slackWriteBlock("bash"), undefined);
  assert.deepEqual(runCodemode('await tools["mcp__slack__slack_send_message"]({})'), [
    { id: "block.slack-write", reason: REASON },
  ]);
  assert.equal(runCodemode('await tools["mcp__slack__slack_read_thread"]({})').length, 0);
  assert.equal(runCodemode(42).length, 0);
  assert.equal(runCodemode(undefined).length, 0);
});

test("datapls envelope .result access without content unwrap is blocked", () => {
  // both parse variants that produced silent empty results in a real session
  const variant1 =
    'const q = await tools.mcp__datapls__prometheus({action:"loki_query"});' +
    "const d = JSON.parse(JSON.stringify(q)); const streams = d.result?.[0]?.streams ?? [];";
  const variant2 =
    'const q = await tools.mcp__datapls__prometheus({action:"loki_query"});' +
    "const d2 = JSON.parse(typeof q === 'string' ? q : JSON.stringify(q)); const arr = d2.result ?? [];";
  assert.ok(runCodemode(variant1).some((b) => b.id === "block.datapls-json-in-text"));
  assert.ok(runCodemode(variant2).some((b) => b.id === "block.datapls-json-in-text"));
});

test("datapls .result behind a content unwrap passes", () => {
  const ok =
    'const q = await tools.mcp__datapls__prometheus({action:"loki_query"});' +
    "const env = JSON.parse(typeof q === 'string' ? q : JSON.stringify(q));" +
    "if (env.isError) throw new Error(env.content[0].text);" +
    "return JSON.parse(env.content[0].text).result ?? [];";
  assert.equal(runCodemode(ok).length, 0);
});

test(".result access without a datapls call passes", () => {
  const other =
    "const r = await someTool(); const d = JSON.parse(JSON.stringify(r)); return d.result ?? [];";
  assert.equal(runCodemode(other).length, 0);
  assert.equal(runCodemode(42).length, 0);
});

test("foreground gh run watch with a long timeout is blocked", () => {
  const r = applyPreRules("gh run watch 42037225996 --exit-status", PRE_RULES, { timeout: 1500 });
  assert.ok(r.block?.startsWith("Foreground watch"));
  assert.deepEqual(
    r.fired.map((f) => f.ruleId),
    ["block.foreground-watch"],
  );
});

test("foreground gh run watch without a timeout is blocked", () => {
  const r = applyPreRules("gh run watch 123 --exit-status", PRE_RULES, {});
  assert.ok(r.block);
});

test("bounded foreground watch is blocked too, no timeout is right for approval-gated runs", () => {
  const r = applyPreRules("gh run watch 123 --exit-status", PRE_RULES, { timeout: 300 });
  assert.ok(r.block);
});

test("foreground gh pr checks --watch is blocked", () => {
  const r = applyPreRules("gh pr checks 81 --watch --fail-fast", PRE_RULES, { timeout: 900 });
  assert.ok(r.block);
});

test("searching for the watch pattern does not run it and is not blocked", () => {
  const r = applyPreRules(
    "rg -n 'gh pr checks feature --watch --fail-fast' test/ src/ | head -6",
    PRE_RULES,
    {},
  );
  assert.equal(r.block, undefined);
  assert.deepEqual(
    r.fired.map((f) => f.ruleId),
    [],
  );
});

test("a commit message that mentions gh run watch is not a watch", () => {
  const r = applyPreRules(
    'cd repo && jj commit a.ts -m "fix: wake on approval\n\ngh run watch treats a waiting run as unfinished"',
    PRE_RULES,
    {},
  );
  assert.ok(!r.fired.some((f) => f.ruleId === "block.foreground-watch"));
});

test("a watch next to a quoted argument is still blocked", () => {
  const r = applyPreRules("gh run watch 123 --exit-status -R 'sipgate/jobd'", PRE_RULES, {});
  assert.ok(r.block?.startsWith("Foreground watch"));
});

test("background watch is not this rule's business", () => {
  const r = applyPreRules("gh run watch 123 --exit-status >/tmp/w.log 2>&1", PRE_RULES, {
    background: true,
    timeout: 3600,
  });
  assert.equal(r.block, undefined);
});

test("long-timeout call that watches nothing is not a foreground watch", () => {
  const r = applyPreRules("sleep 1200", PRE_RULES, { timeout: 1500 });
  assert.ok(!r.fired.some((f) => f.ruleId === "block.foreground-watch"));
});

test("yaml write without yq in the same call is annotated", () => {
  const cmd =
    "python3 - <<'EOF'\np='.github/workflows/deployment-call-tests.yaml'; s=open(p).read()\nopen(p,'w').write(s.replace(o,n))\nEOF";
  const r = post("bash", "", cmd);
  assert.equal(r?.ruleId, "warn.yaml-validate");
  assert.match(r!.note, /yq/);
});

test("yaml write with yq validation passes", () => {
  const cmd = "python3 - <<'EOF'\nopen('a.yaml','w').write(s)\nEOF\nyq '.' a.yaml > /dev/null";
  assert.equal(post("bash", "", cmd), undefined);
});

test("yaml write via heredoc without yq is annotated", () => {
  const cmd = "cat > config.yml <<'EOF'\nsuites: x\nEOF";
  assert.equal(post("bash", "", cmd)?.ruleId, "warn.yaml-validate");
});

test("yaml file merely read or echoed is not annotated", () => {
  assert.equal(post("bash", "", "cat service.yml | grep suites"), undefined);
  assert.equal(post("bash", "", "echo done > /tmp/x.log"), undefined);
});

test("sed into yaml redirects fires, tee variant passes", () => {
  assert.equal(post("bash", "", "sed 's/a/b/' in.yaml > out.yaml")?.ruleId, "warn.yaml-validate");
  assert.equal(
    post("bash", "", "sed 's/a/b/' in.yaml | tee out.yaml | yq '.' - >/dev/null"),
    undefined,
  );
});

test("sed in-place on a yaml without yq is annotated", () => {
  assert.equal(
    post("bash", "", "sed -i 's/a/b/' .github/workflows/ci.yml")?.ruleId,
    "warn.yaml-validate",
  );
});

test("yaml mention in tool output is never annotated (no command)", () => {
  // regression: the rule used to grep the tool OUTPUT; read-only calls printing
  // yml paths and '>' (XML) fired warn.yaml-validate constantly
  const xmlOutput =
    '<component name="ProjectRunConfigurationManager">\n<option name="sourceFilePath" value="docker-compose.yaml" />\n</component>';
  assert.equal(applyPostRules({ toolName: "bash", text: xmlOutput }, POST_RULES), undefined);
});

test("read-only calls with yml paths are not annotated", () => {
  const cmds = [
    "cat docker-compose.yml",
    "ls .run | head; head -60 .run/*.xml",
    "cat ~/.local/bin/porthash; cat .gitignore",
    "rg -n 'announceStart' src/main -g '*.yml'",
    "cat a.yml; echo done > /tmp/x.log",
    "yq '.x' a.yml > /tmp/out.log",
  ];
  for (const cmd of cmds) assert.equal(post("bash", "", cmd), undefined);
});

test("$? after a content-consumer pipe is annotated", () => {
  const cmd = 'logsnap commit --wait-for x --at-most 1s -m y 2>&1 | head -3; echo "exit: $?"';
  assert.equal(post("bash", "", cmd)?.ruleId, "warn.pipe-exit-code");
});

test("$? on the line after a content-consumer pipe is annotated", () => {
  const cmd = 'cmd 2>&1 | head -3\necho "exit: $?"';
  assert.equal(post("bash", "", cmd)?.ruleId, "warn.pipe-exit-code");
});

test("pipe without $? and $? without consumer pipe pass", () => {
  assert.equal(post("bash", "", "cmd 2>&1 | head -3"), undefined);
  assert.equal(post("bash", "", 'cmd; echo "exit: $?"'), undefined);
});

test("$? after a grep pipe is not annotated", () => {
  const cmd = 'cmd | grep -q pattern; echo "exit: $?"';
  assert.equal(post("bash", "", cmd), undefined);
});

test("$? right after an unpiped command is not annotated even if an earlier statement pipes", () => {
  const cmds = [
    'jj st | head -4; mvnd test > /tmp/t.log 2>&1; echo "exit=$?"; rg x /tmp/t.log | cut -c1-150',
    'for i in 1 2; do mvnd verify > /tmp/r-$i.log 2>&1; echo "run $i exit=$?"; rg x /tmp/r-$i.log | head -3; done',
    'cmd | head -2\nmvnd test > /tmp/t.log 2>&1; echo "exit=$?"',
  ];
  for (const cmd of cmds) assert.equal(post("bash", "", cmd), undefined, cmd);
});

test("$? after a consumer pipe chained with && is annotated", () => {
  const cmd = 'cmd 2>&1 | tail -1 && echo "exit: $?"';
  assert.equal(post("bash", "", cmd)?.ruleId, "warn.pipe-exit-code");
});

test("$? before the pipe is not annotated", () => {
  const cmd = 'echo "prev: $?"; cmd 2>&1 | head -3';
  assert.equal(post("bash", "", cmd), undefined);
});

// --- block.backgrounded-restart-chain ---

test("restart chain into nohup with pidfile capture is blocked", () => {
  const r = run(
    "cd d && mvnd package -DskipTests && nohup java -jar app.jar > /tmp/a.log 2>&1 & echo $! > /tmp/a.pid",
  );
  assert.ok(r.block, "must block");
  assert.deepEqual(
    r.fired.map((f) => f.ruleId),
    ["block.backgrounded-restart-chain"],
  );
});

test("env chain into nohup is blocked", () => {
  const r = run("export A=1 && nohup java -jar app.jar > log 2>&1 & echo $! > /tmp/app.pid");
  assert.ok(r.block);
});

test("newline between & and echo $! is blocked", () => {
  const r = run("cd d && nohup x > log 2>&1 &\necho $! > /tmp/x.pid");
  assert.ok(r.block);
});

test("chain into java -jar without nohup is blocked", () => {
  const r = run("cd d && java -jar app.jar > log 2>&1 & echo $! > /tmp/a.pid");
  assert.ok(r.block);
});

test("lone nohup with pidfile capture is blocked", () => {
  const r = run("nohup /tmp/start.sh > log 2>&1 & echo $! > /tmp/x.pid");
  assert.ok(r.block);
});

test("semicolon-separated start with pidfile is allowed", () => {
  const r = run("kill -TERM 123; /tmp/start.sh > log 2>&1 & echo $! > /tmp/x.pid");
  assert.ok(!r.block);
});

test("chain into nohup without pid capture is allowed by the chain rule", () => {
  const r = run("cd d && mvnd package && some-runner > log 2>&1 &");
  assert.ok(!r.block);
});

test("backgrounded chain without runner is allowed", () => {
  const r = run("a && b & echo $! > /tmp/x.pid");
  assert.ok(!r.block);
});

// --- fix.nohup-unnecessary / block.nohup-unnecessary ---

test("nohup with explicit redirect is blocked", () => {
  const r = run("nohup /tmp/start.sh > log 2>&1 & echo $! > /tmp/x.pid");
  assert.ok(r.block);
  assert.equal(r.fired.map((f) => f.ruleId).join(), "block.nohup-unnecessary");
});

test("nohup before java -jar is blocked", () => {
  const r = run("nohup java -jar app.jar > /tmp/a.log 2>&1 &");
  assert.ok(r.block);
});

test("nohup without redirect is blocked", () => {
  const r = run("nohup some-daemon &");
  assert.ok(r.block);
});

test("nohup inside heredoc is left alone", () => {
  const r = run("cat > /tmp/s.sh <<'EOF'\nnohup java -jar a.jar > l.log 2>&1 &\nEOF");
  assert.ok(!r.block);
  assert.equal(r.fired.length, 0);
});

test("quoted nohup in echo is left alone", () => {
  const r = run("echo 'nohup something'");
  assert.equal(r.fired.length, 0);
});

test("restart chain into nohup is blocked by the chain rule first", () => {
  const r = run("cd d && nohup java -jar app.jar > log 2>&1 & echo $! > /tmp/a.pid");
  assert.ok(r.block);
  assert.deepEqual(
    r.fired.map((f) => f.ruleId),
    ["block.backgrounded-restart-chain"],
  );
});

test("git stash is blocked, also nested in a shell wrapper", () => {
  for (const cmd of [
    "git stash",
    "git stash -q",
    'nix develop -c sh -c "git stash -q; true"',
    "git stash pop",
  ]) {
    const r = run(cmd);
    assert.ok(r.block, cmd);
    assert.deepEqual(
      r.fired.map((f) => f.ruleId),
      ["block.git-stash"],
    );
  }
});

test("read-only git stash subcommands are allowed", () => {
  for (const cmd of ["git stash list", "git stash show -p stash@{0}"]) {
    assert.ok(!run(cmd).block, cmd);
  }
});

test("$? after a statement whose only pipe sits in a command substitution is not annotated", () => {
  const cmd = 'cargo test > /tmp/run-$(pwd | md5sum | cut -c1-6).log 2>&1; echo "rc=$?"';
  assert.equal(post("bash", "", cmd), undefined);
});

test("$? after a consumer pipe outside a substitution is still annotated", () => {
  const cmd = 'cmd $(echo x) | head -3; echo "rc=$?"';
  assert.equal(post("bash", "", cmd)?.ruleId, "warn.pipe-exit-code");
});

test("$? whose pipe-looking predecessor is heredoc data is not annotated", () => {
  const cmd =
    "cat >> f <<'EOF'\nx | head -3; echo \"rc=$?\"\nEOF\nnpm test > /tmp/t.log 2>&1; echo exit=$?";
  assert.equal(post("bash", "", cmd), undefined);
});

test("$? after a consumer pipe following a heredoc is still annotated", () => {
  const cmd = "cat > f <<EOF\ndata\nEOF\nnpm test | tail -3; echo exit=$?";
  assert.equal(post("bash", "", cmd)?.ruleId, "warn.pipe-exit-code");
});

test("verbatim export of a committed yaml is not annotated", () => {
  const cmd =
    "cd /tmp/t && jj -R /repo file show -r main root:.github/workflows/release.yml > old.yml && ./run-old.sh";
  assert.equal(post("bash", "", cmd), undefined);
  assert.equal(post("bash", "", "git show HEAD:ci.yaml > ci.yaml"), undefined);
});

test("a sed redirect into yaml next to a verbatim export is still annotated", () => {
  const cmd = "cat a.yml > b.yml && sed 's/x/y/' b.yml > c.yml";
  assert.equal(post("bash", "", cmd)?.ruleId, "warn.yaml-validate");
});

test("yaml redirects that only appear inside a heredoc body are not annotated", () => {
  const cmd =
    "cat >> rules.test.ts <<'EOF'\nconst cmd = \"sed 's/x/y/' b.yml > c.yml\";\nEOF\nnpm test";
  assert.equal(post("bash", "", cmd), undefined);
});

test("a python edit next to a heredoc that merely mentions a yaml file is not annotated", () => {
  const cmd =
    "python3 - <<'PYEOF'\nopen('a.ts','w').write(s)\nPYEOF\ncat >> t.ts <<'EOF'\nconst c = \"b.yml\";\nEOF";
  assert.equal(post("bash", "", cmd), undefined);
});

test("rg with an empty replacement is blocked", () => {
  assert.match(
    run("rg -n \"channelTelcoServiceUrl\" -r '' . --glob '!target/**'").block ?? "",
    /empty -r/,
  );
  assert.match(run("rg foo --replace= src").block ?? "", /empty -r/);
});

test("rg with a non-empty replacement passes", () => {
  assert.equal(run("rg foo -r 'bar' src").block, undefined);
});

test("a kill chain backgrounded as a whole is blocked", () => {
  const cmd =
    "~/.local/share/scripts/killwait $(cat /tmp/x/rmw.pid) 8122 && /tmp/x/start-rmw & sleep 1; pgrep -f rmw.jar > /tmp/x/rmw.pid";
  assert.match(run(cmd).block ?? "", /Backgrounded kill chain/);
});

test("kill in the foreground followed by a backgrounded start passes", () => {
  assert.equal(
    run("killwait 123 8122; /tmp/x/start-rmw & echo $! > /tmp/x/rmw.pid").block,
    undefined,
  );
  assert.equal(run("kill 123 && echo done 2>&1").block, undefined);
  assert.equal(run("kill 123 && ./start > log 2>&1").block, undefined);
});

test("python that only reads a yaml file is not annotated", () => {
  const cmd =
    "python3 - <<'EOF'\nimport yaml\nd=yaml.safe_load(open('environments/live/vars/main.yml'))\nprint(len(d))\nEOF";
  assert.equal(post("bash", "", cmd), undefined);
});

test("python dumping into a yaml file is annotated", () => {
  const cmd = "python3 - <<'EOF'\nimport yaml\nyaml.dump(d, open('a.yml', mode='w'))\nEOF";
  assert.equal(post("bash", "", cmd)?.ruleId, "warn.yaml-validate");
});

test("python writing a markdown file that mentions a .yml in its text is not annotated", () => {
  const cmd =
    "python3 - <<'EOF'\np='SKILL.md'; s=open(p).read()\ns=s+'''- sipgate-deployment `iti_target_types.yml` ist nur die ACL-Liste'''\nopen(p,'w').write(s)\nEOF";
  assert.equal(post("bash", "", cmd), undefined);
});

const runWith = (command: string, input: Record<string, unknown>) =>
  applyPreRules(command, PRE_RULES, { command, ...input });

test("foreground timeout up to 60s passes", () => {
  assert.ok(!runWith("mvnd test", { timeout: 60 }).block);
  assert.ok(!runWith("mvnd test", {}).block);
});

test("foreground timeout 61-180s without reason is blocked", () => {
  const r = runWith("mvnd test", { timeout: 120 });
  assert.match(r.block ?? "", /without a reason/);
  assert.deepEqual(
    r.fired.map((f) => f.ruleId),
    ["block.long-foreground-timeout"],
  );
});

test("foreground timeout 61-180s with long-wait reason passes", () => {
  assert.ok(
    !runWith("mvnd verify -Dit.test=X # long-wait: spring context + kafka start ~90s", {
      timeout: 180,
    }).block,
  );
});

test("long-wait marker without text does not count as reason", () => {
  assert.ok(runWith("mvnd test # long-wait:", { timeout: 120 }).block);
});

test("foreground timeout above 180s is blocked even with reason", () => {
  const r = runWith("mvnd verify # long-wait: full IT", { timeout: 900 });
  assert.match(r.block ?? "", /background: true/);
});

test("background commands ignore the timeout limit", () => {
  assert.ok(!runWith("mvnd verify", { timeout: 900, background: true }).block);
});

test("datapls JSON.parse without isError check is blocked", () => {
  const code =
    'const r = await tools.mcp__datapls__prometheus({action:"loki_query"});' +
    "return JSON.parse(r.content[0].text);";
  assert.deepEqual(
    runCodemode(code).map((r) => r.id),
    ["block.datapls-parse-without-iserror"],
  );
});

test("datapls JSON.parse behind an isError check passes", () => {
  const code =
    'const r = await tools.mcp__datapls__prometheus({action:"loki_query"});' +
    "if (r.isError) throw new Error(r.content[0].text); return JSON.parse(r.content[0].text);";
  assert.deepEqual(runCodemode(code), []);
});

test("JSON.parse without a datapls call passes", () => {
  assert.deepEqual(runCodemode("return JSON.parse('{}');"), []);
});
