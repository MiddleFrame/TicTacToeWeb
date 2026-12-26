import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { digest, packApplication, receiveApplication, stageApplication } from "../../vps/deploy/application.mjs";

function build(t) {
  const dir = mkdtempSync(join(tmpdir(), "tttp-build-"));
  t.after(() => rmSync(dir, { recursive: true }));
  mkdirSync(join(dir, "api"));
  mkdirSync(join(dir, "web/assets"), { recursive: true });
  writeFileSync(join(dir, "api/main.mjs"), 'throw new Error("never execute")');
  writeFileSync(join(dir, "web/index.html"), '<main id="root"></main>');
  writeFileSync(join(dir, "web/assets/a.woff2"), Buffer.from([0, 3, 255]));
  return dir;
}

function gate(mode, input) {
  return spawnSync(process.execPath, ["vps/deploy/gate.mjs", mode], { input, encoding: "utf8" });
}

test("VPS check verifies syntax without running the app or activating a release", t => {
  const dir = build(t);
  const bytes = packApplication(dir);
  const result = gate("check", bytes);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "check=" + digest(bytes));
  const unknown = gate("other", bytes);
  assert.equal(unknown.status, 1);
  writeFileSync(join(dir, "api/main.mjs"), "syntax error!");
  const bad = gate("check", packApplication(dir));
  assert.equal(bad.status, 1);
  assert.equal(bad.stderr.trim(), "tttp-command-failed");
  assert.equal(bad.stdout, "");
});

test("VPS staging uses server templates and cleans both completed and failed operations", t => {
  const bytes = packApplication(build(t));
  let previous;
  stageApplication(bytes, (dir, id) => {
    previous = dir;
    assert.equal(id, digest(bytes));
    assert.deepEqual(readFileSync(join(dir, "web/assets/a.woff2")), Buffer.from([0, 3, 255]));
    for (const file of ["install.sh", "tttp.service", "tttp.conf"]) {
      assert.deepEqual(readFileSync(join(dir, "deploy", file)), readFileSync(join("vps/deploy", file)));
    }
  });
  assert.equal(existsSync(previous), false);
  assert.throws(() => stageApplication(bytes, dir => {
    previous = dir;
    throw new Error("installer failed");
  }), /installer failed/);
  assert.equal(existsSync(previous), false);
});

test("VPS installer rejects missing, duplicate or untrusted files before writing", t => {
  const dir = build(t);
  const [policy, files] = JSON.parse(packApplication(dir));
  const invalid = [
    null, ["old", files], [policy, []], [policy, files.slice(1)], [policy, [...files, files[0]]],
    [policy, [...files, ["web/assets/b.js", "bad"]]], [policy, files, "extra"],
  ];
  for (const name of ["deploy/install.sh", "deploy/tttp.service", "api/other.mjs", "web/.env",
    "web/game/../a.js", "web/assets/invalid\\file.js", "web/assets//a.js", "/web/index.html", "web/assets/x.js\n"]) {
    invalid.push([policy, [...files, [name, "YQ=="]]]);
  }
  let calls = 0;
  for (const entry of invalid) {
    assert.throws(() => stageApplication(Buffer.from(JSON.stringify(entry)), () => { calls++; }));
  }
  assert.equal(calls, 0);
  writeFileSync(join(dir, "web/.unexpected"), "hidden");
  assert.throws(() => packApplication(dir), /Unexpected application file/);
});

test("VPS receiver handles split transport and stops on a truncated or oversized payload", async t => {
  const expected = packApplication(build(t));
  const received = await receiveApplication(Readable.from([expected.subarray(0, 5), expected.subarray(5)]));
  assert.deepEqual(received, expected);
  assert.throws(() => stageApplication(received.subarray(0, -2), () => {}));
  await assert.rejects(receiveApplication(Readable.from([Buffer.alloc(8 * 1024 * 1024), Buffer.alloc(1)])), /Application size/);
});

const shell = process.platform === "win32" ? join(process.env.ProgramFiles, "Git/usr/bin/dash.exe") : "/bin/sh";

test("VPS status fails closed while the installer holds the release lock", () => {
  const entry = readFileSync("vps/deploy/entry.sh", "utf8")
    .replaceAll("/usr/bin/env -i PATH=/usr/bin:/bin ", "")
    .replaceAll("/usr/bin/flock", "lock")
    .replaceAll("/usr/bin/node", "nodeFixture")
    .replaceAll("/usr/bin/env -i /usr/bin/sudo", "deny");
  const script = [
    "lock() { test \"$1 $2 $3\" = '-s -n /opt/tttp/.tttp-releases' || exit 91; test \"$BUSY\" = 0 || exit 1; shift 3; \"$@\"; }",
    "nodeFixture() { test \"$1\" = /usr/local/lib/tttp-deploy/gate.mjs || exit 92; echo \"$2\"; }",
    "deny() { exit 93; }",
    entry.replaceAll("exec ", ""),
  ].join("\n");
  for (const [command, busy, status, output] of [["status", 1, 1, ""], ["status", 0, 0, "status"],
    ["check", 1, 0, "check"], ["unrecognized", 0, 64, ""], ["status extra", 0, 64, ""], ["", 0, 64, ""]]) {
    const response = spawnSync(shell, ["-s"], { input: script, encoding: "utf8",
      env: { ...process.env, SSH_ORIGINAL_COMMAND: command, BUSY: String(busy) } });
    assert.equal(response.status, status, command + " " + response.stderr);
    assert.equal(response.stdout.trim(), output);
  }
});

test("An interrupted rollback never restarts a rejected release or claims success", t => {
  const script = readFileSync("vps/deploy/install.sh", "utf8").replaceAll("\r", "");
  const method = name => script.match(new RegExp("^" + name + "\\(\\) \\{[\\s\\S]*?^\\}", "m"))[0];
  const dir = build(t);
  const fixture = [
    "set -eu",
    "home=.; scope=application; phase=https; previous=old; unit=test; site=test",
    "ln() { test \"$FAILED\" != ln; }",
    "mv() { test \"$FAILED\" != mv; }",
    "systemctl() { echo \"called $*\"; test \"$FAILED\" != restart; }",
    "nginx() { return 1; }",
    "install() { return 1; }",
    "rmdir() { echo cleared; }",
    method("activate"), method("rollback"),
    "trap rollback EXIT",
    "exit 5",
  ].join("\n");
  for (const failed of ["ln", "mv", "restart", "none"]) {
    const result = spawnSync(shell, ["-s"], { cwd: dir, input: fixture, encoding: "utf8",
      env: { ...process.env, FAILED: failed } });
    assert.equal(result.status, 5, result.stderr);
    assert.equal(result.stdout.includes("called restart tttp.service"), failed === "restart" || failed === "none", failed);
    assert.equal(result.stdout.includes("status=rollback-failed"), failed !== "none", failed);
    assert.equal(result.stdout.includes("cleared"), failed === "none", failed);
  }
});
