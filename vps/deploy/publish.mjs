import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { digest } from "./application.mjs";
import { prepareRelease } from "./web-history.mjs";

const [mode, host, expected, ...other] = process.argv.slice(2);
if (!["status", "check", "deploy"].includes(mode) || !/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/.test(host ?? "") ||
    other.length || (mode === "deploy" ? !/^[0-9a-f]{64}$/.test(expected ?? "") : expected !== undefined)) {
  throw new Error("Usage: node vps/deploy/publish.mjs status|check|deploy host [checked-sha256]");
}
const key = join(homedir(), ".ssh", "tttp-deploy", "id_ed25519");
const ssh = process.platform === "win32" ? join(process.env.SystemRoot, "System32/OpenSSH/ssh.exe") : "ssh";

function request(command, data) {
  const result = spawnSync(ssh, ["-F", "none", "-T", "-a", "-x", "-i", key, "-o", "BatchMode=yes",
    "-o", "IdentitiesOnly=yes", "-o", "IdentityAgent=none", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=12",
    "-o", "ServerAliveInterval=15", "tttp-deploy@" + host, command], { input: data, encoding: "utf8", timeout: 240_000 });
  const response = result.stdout?.trim();
  if (result.status !== 0 && response === "recovery-required") throw new Error("Unconfirmed release. Administrator recovery required.");
  if (result.status !== 0 || !(command === "status" ? /^active=[0-9a-f]{64}$/.test(response) : response === command + "=" + digest(data))) {
    throw new Error("Could not verify " + command + ". Check service status before retrying.");
  }
  return response;
}

const status = request("status", Buffer.alloc(0));
if (mode === "status") {
  console.log(status);
} else {
  const dist = fileURLToPath(new URL("../../dist/", import.meta.url));
  const { data, found } = prepareRelease(dist, status.slice("active=".length), expected);
  if (!found) console.warn("No local copy of the active release. Open tabs may require a reload.");
  console.log(request(mode, data));
}
