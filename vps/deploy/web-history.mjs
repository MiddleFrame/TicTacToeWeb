import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { digest, maxLength, packApplication } from "./application.mjs";

function location(directory, id) {
  if (!/^[0-9a-f]{64}$/.test(id)) throw new Error("Invalid release ID");
  if (lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() === false) throw new Error("Invalid history directory");
  return join(directory, id + ".json");
}

export function readRelease(directory, active) {
  const file = location(directory, active);
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info) return null;
  if (!info.isFile() || !info.size || info.size > maxLength) throw new Error("Invalid local release");
  const bytes = readFileSync(file);
  if (digest(bytes) !== active) throw new Error("Local release mismatch");
  return bytes;
}

export function rememberRelease(directory, packet) {
  const id = digest(packet);
  if (readRelease(directory, id)) return;
  mkdirSync(directory, { recursive: true });
  writeFileSync(location(directory, id), packet, { flag: "wx", mode: 0o600 });
}

export function prepareRelease(dist, active, expected) {
  const history = join(dist, "vps-history");
  const previous = readRelease(history, active);
  const data = packApplication(join(dist, "vps"), previous);
  if (expected !== undefined) {
    if (expected !== digest(data)) throw new Error("Run check on this exact build first");
    rememberRelease(history, data);
  }
  return { data, found: previous !== null };
}
