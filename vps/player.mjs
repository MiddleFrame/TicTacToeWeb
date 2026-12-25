import { createHash } from "node:crypto";
import { initialElementState, changeCoins } from "../app/backend/element-progress.ts";
import { normalizePasses, PROGRESSION_VERSION } from "../app/game/element-progression.ts";
import { sqliteBinding } from "./sqlite.mjs";

export class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function digest(value) {
  return createHash("sha256").update(value).digest("base64url");
}

export function billingBinding(subject) {
  return subject ? digest("tttp/play/v1/" + subject) : null;
}

export function requireSession(db, session, now) {
  const found = db.prepare(`SELECT u.id, p.public_code, i.provider_user_id AS subject,
    COALESCE(t.google_pending,0) AS pending FROM sessions s
    JOIN users u ON u.id=s.user_id JOIN profiles p ON p.user_id=u.id
    LEFT JOIN identities i ON i.user_id=u.id AND i.provider='google'
    LEFT JOIN profile_transfers t ON t.user_id=u.id
    WHERE u.status='active' AND u.id=? AND s.token_hash=? AND s.expires_at>?`)
    .get(session.user, session.hash, now);
  if (!found) throw new RequestError("unauthorized", 401);
  const binding = found.pending ? null : billingBinding(found.subject);
  return { id: found.id, code: found.public_code, pending: Boolean(found.pending), binding };
}

function progressRow(store, user) {
  const row = store.prepare("SELECT state,revision FROM element_progress WHERE user_id=?").get(user);
  if (row) return { state: JSON.parse(row.state), revision: row.revision };
  const old = store.prepare("SELECT selected_kinds FROM player_progress WHERE user_id=?").get(user);
  const state = initialElementState(old?.selected_kinds ?? null);
  store.prepare("INSERT INTO element_progress (user_id,state,revision) VALUES (?,?,0)").run(user, JSON.stringify(state));
  return { state, revision: 0 };
}

export function writeProgress(store, userId, operationId, now, apply) {
  if (!store.isTransaction || !operationId.startsWith("server/")) throw new Error("transaction-required");
  const receipt = store.prepare("SELECT result FROM progression_operations WHERE user_id=? AND operation_id=?")
    .get(userId, operationId);
  if (receipt) return JSON.parse(receipt.result);
  const { state, revision } = progressRow(store, userId);
  state.passes = normalizePasses(state.passes);
  const wallet = store.prepare("SELECT coins FROM wallets WHERE user_id=?").get(userId);
  if (!wallet) throw new Error("wallet-missing");
  const context = { db: sqliteBinding(store), state, userId, operationId, now, coins: wallet.coins, statements: [] };
  const result = apply(state);
  if (!result || typeof result.then === "function") throw new Error("invalid-progress-update");
  if (result.coins) changeCoins(context, result.coins, result.reason);
  for (const statement of context.statements) statement.execute();
  const response = { ...result, v: 1, progressionVersion: PROGRESSION_VERSION };
  store.prepare("INSERT INTO progression_operations (user_id,operation_id,revision,result,created_at) VALUES (?,?,?,?,?)")
    .run(userId, operationId, revision + 1, JSON.stringify(response), now);
  const updated = store.prepare("UPDATE element_progress SET state=?,revision=? WHERE user_id=? AND revision=?")
    .run(JSON.stringify(state), revision + 1, userId, revision);
  if (updated.changes !== 1) throw new Error("progress-busy");
  return response;
}
