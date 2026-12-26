import { spawnSync } from "node:child_process";
import { existsSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { receiveApplication, stageApplication } from "./application.mjs";

function run(program, args, cwd) {
  const result = spawnSync(program, args, { cwd, env: { PATH: "/usr/sbin:/usr/bin:/sbin:/bin" }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  if (result.status !== 0) throw new Error("Command failed");
}

function stage(dir, id) {
  if (process.argv[2] === "check") {
    run(process.execPath, ["--check", join(dir, "api/main.mjs")], dir);
  } else {
    if (process.getuid() !== 0) throw new Error("Installer unavailable");
    run("/bin/sh", ["deploy/install.sh", id, "application"], dir);
    if (readlinkSync("/opt/tttp/current") !== "/opt/tttp/releases/" + id) throw new Error("Release inactive");
  }
  console.log(process.argv[2] + "=" + id);
}

async function main(mode) {
  if (mode === "status") {
    if (existsSync("/opt/tttp/.tttp-activating")) throw new Error("Unconfirmed release");
    run("/usr/bin/systemctl", ["is-active", "--quiet", "tttp.service"]);
    const target = readlinkSync("/opt/tttp/current");
    if (!/^\/opt\/tttp\/releases\/[0-9a-f]{64}$/.test(target)) throw new Error("Invalid release");
    console.log("active=" + target.split("/").pop());
    return;
  }
  if (mode !== "check" && mode !== "deploy") throw new Error("Unsupported command");
  const deadline = setTimeout(() => process.exit(1), 60_000);
  const bytes = await receiveApplication(process.stdin).finally(() => clearTimeout(deadline));
  stageApplication(bytes, stage);
}

process.umask(0o077);
try {
  await main(process.argv[2]);
} catch {
  if (process.argv[2] !== "check" && existsSync("/opt/tttp/.tttp-activating")) console.log("recovery-required");
  console.error("tttp-command-failed");
  process.exitCode = 1;
}
