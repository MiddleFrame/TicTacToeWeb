import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { migrate } from "../../vps/sqlite.mjs";
import { digest } from "../../vps/player.mjs";
import { seedAccount } from "./sqlite-d1.mjs";

function scripts(name) {
  const directory = new URL("../../" + name + "/", import.meta.url);
  return readdirSync(directory).filter(name => name.endsWith(".sql")).sort()
    .map(name => readFileSync(new URL(name, directory), "utf8"));
}

export function gameStore(t, file = ":memory:") {
  const db = new DatabaseSync(file);
  t.after(() => { if (db.isOpen) db.close(); });
  migrate(db, [...scripts("drizzle"), ...scripts("vps/migrations")]);
  return db;
}

export function addPlayer(db, id = "one") {
  const code = id.padEnd(10, "X");
  seedAccount(db, id, code);
  const subject = "fixture-" + id;
  const session = { user: id, hash: "test-session-" + id };
  db.prepare("INSERT INTO identities (id,user_id,provider,provider_user_id,created_at) VALUES (?,?,'google',?,1)").run(id + "-link", id, subject);
  db.prepare("INSERT INTO sessions VALUES (?,?,?,1)").run(session.hash, id, Date.now() + 40_000_000_000);
  return { id, binding: digest("tttp/play/v1/" + subject), session, code, pending: false };
}
