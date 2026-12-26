import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { digest, packApplication } from "./application.mjs";

const [mode, host, expected, ...other] = process.argv.slice(2);
if (!["status", "check", "deploy"].includes(mode) || !/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/.test(host ?? "") ||
    other.length || (mode !== "deploy" && expected !== undefined)) {
  throw new Error("Usage: node vps/deploy/publish.mjs status|check|deploy host [checked-sha256]");
}
const data = mode === "status" ? Buffer.alloc(0) : packApplication(fileURLToPath(new URL("../../dist/vps/", import.meta.url)));
const id = digest(data);
if (mode === "deploy" && expected !== id) throw new Error("Run check on this exact build first");
const key = join(homedir(), ".ssh", "tttp-deploy", "id_ed25519");
const ssh = process.platform === "win32" ? join(process.env.SystemRoot, "System32/OpenSSH/ssh.exe") : "ssh";
const result = spawnSync(ssh, ["-F", "none", "-T", "-a", "-x", "-i", key, "-o", "BatchMode=yes",
  "-o", "IdentitiesOnly=yes", "-o", "IdentityAgent=none", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=12",
  "-o", "ServerAliveInterval=15", "tttp-deploy@" + host, mode], { input: data, encoding: "utf8", timeout: 240_000 });
const response = result.stdout?.trim();
if (result.status !== 0 && response === "recovery-required") throw new Error("Unconfirmed release. Administrator recovery required.");
if (result.status !== 0 || !(mode === "status" ? /^active=[0-9a-f]{64}$/.test(response) : response === mode + "=" + id)) {
  throw new Error("Could not verify " + mode + ". Check service status before retrying.");
}
console.log(response);
