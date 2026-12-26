import { createHash } from "node:crypto";
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const policy = ["install.sh", "tttp.service", "tttp.conf"];
export const maxLength = 8 * 1024 * 1024;
const maxFiles = 400;
const root = dirname(fileURLToPath(import.meta.url));
const required = ["api/main.mjs", "web/index.html"];
const asset = /^web\/(?:assets|game)\/(?:[a-zA-Z0-9_-]+\/){0,6}[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:css|js|png|jpg|svg|woff2|ogg)$/;
const chunk = /^web\/assets\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*-[a-zA-Z0-9_-]{8}\.(?:js|css)$/;

function allowed(name) {
  return typeof name === "string" && name.length < 220 && !name.includes("..") &&
    (required.includes(name) || name === "web/og.jpg" || asset.test(name));
}

function fingerprint() {
  const hash = createHash("sha256");
  for (const name of policy) hash.update(createHash("sha256").update(readFileSync(join(root, name))).digest());
  return hash.digest("hex");
}

export function digest(data) {
  return createHash("sha256").update(data).digest("hex");
}

function retainPreviousChunks(files, previous) {
  const current = new Map(files.filter(([name]) => chunk.test(name)));
  const missing = [];
  const inherited = [];
  let afterIndex = false;
  for (const [name, bytes] of validate(previous)) {
    if (name === "web/index.html") afterIndex = true;
    if (!chunk.test(name)) continue;
    const data = bytes.toString("base64");
    if (current.has(name)) {
      if (current.get(name) !== data) throw new Error("Conflicting web chunk");
      if (!afterIndex) current.delete(name);
    } else {
      (afterIndex ? inherited : missing).push([name, data]);
    }
  }
  files.push(...(missing.length || current.size ? missing : inherited));
}

export function packApplication(build, previous) {
  const files = [];
  let size = 0;
  function collect(name) {
    const file = join(build, name);
    const info = lstatSync(file);
    if (info.isDirectory()) {
      if (name.startsWith("api")) throw new Error("Missing backend");
      for (const entry of readdirSync(file).sort()) collect(name + "/" + entry);
      return;
    }
    size += info.size;
    if (!info.isFile() || !allowed(name) || size > maxLength || files.length >= maxFiles) {
      throw new Error("Unexpected application file");
    }
    files.push([name, readFileSync(file, "base64")]);
  }
  if (!lstatSync(join(build, "api")).isDirectory()) throw new Error("Invalid API directory");
  collect("api/main.mjs");
  collect("web");
  if (previous) retainPreviousChunks(files, previous);
  const packet = Buffer.from(JSON.stringify([fingerprint(), files]));
  validate(packet);
  return packet;
}

function validate(data) {
  if (!data.length || data.length > maxLength) throw new Error("Application size");
  const release = JSON.parse(data.toString("utf8"));
  if (!Array.isArray(release) || release.length !== 2 || release[0] !== fingerprint()) throw new Error("Installation policy");
  const files = release[1];
  if (!Array.isArray(files) || files.length > maxFiles) throw new Error("Invalid file list");
  const entries = new Map();
  for (const file of files) {
    if (!Array.isArray(file) || file.length !== 2) throw new Error("Invalid file");
    const [name, value] = file;
    if (!allowed(name) || entries.has(name) || typeof value !== "string" || !value) throw new Error("Invalid file");
    const bytes = Buffer.from(value, "base64");
    if (bytes.toString("base64") !== value) throw new Error("Invalid data");
    entries.set(name, bytes);
  }
  if (required.some(name => !entries.has(name))) throw new Error("Incomplete application");
  return entries;
}

export async function receiveApplication(input) {
  const chunks = [];
  let size = 0;
  for await (const chunk of input) {
    size += chunk.length;
    if (size > maxLength) throw new Error("Application size");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function stageApplication(data, install) {
  const entries = validate(data);
  const dir = mkdtempSync(join(tmpdir(), "tttp-stage-"));
  try {
    mkdirSync(join(dir, "deploy"));
    for (const name of policy) copyFileSync(join(root, name), join(dir, "deploy", name));
    for (const [name, bytes] of entries) {
      const file = join(dir, ...name.split("/"));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes, { flag: "wx" });
    }
    install(dir, digest(data));
  } finally {
    rmSync(dir, { recursive: true });
  }
}
