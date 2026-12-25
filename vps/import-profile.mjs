import { hashSessionToken } from "../app/backend/session.ts";
import { validateDeck, validateLibrary } from "../app/game/saved-decks.ts";
import { normalizePasses } from "../app/game/element-progression.ts";
import { normalizeNickname, normalizeUnlockedKinds } from "../app/game/player-progress.ts";

const digest = id => hashSessionToken("tttp-sites-v1/" + id);

export class TransferConflict extends Error {}

export function validId(value) {
  return typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
}

export function checkSource(snapshot, owner) {
  const validNumber = value => Number.isSafeInteger(value) && value >= 0;
  if (!snapshot || snapshot.accountId !== owner || !validId(owner) ||
      typeof snapshot.publicCode !== "string" || !/^[23456789A-HJ-NP-Z]{10}$/.test(snapshot.publicCode) ||
      !validNumber(snapshot.coins) || !validNumber(snapshot.cosmeticCurrency) ||
      !Array.isArray(snapshot.unlockedKinds) || !Array.isArray(snapshot.selectedKinds) ||
      !snapshot.passes?.regular || !snapshot.passes?.ice || snapshot.battle !== undefined ||
      !snapshot.nickname || normalizeNickname(snapshot.nickname, "") !== snapshot.nickname) throw new TransferConflict();
  const owned = normalizeUnlockedKinds(snapshot.unlockedKinds);
  if (owned.length !== snapshot.unlockedKinds.length || !snapshot.unlockedKinds.every(kind => owned.includes(kind)) ||
      !validateDeck(snapshot.selectedKinds, owned) || !validateLibrary(snapshot.deckLibrary, owned)) throw new TransferConflict();
  const passes = normalizePasses(snapshot.passes);
  for (const [id, pass] of Object.entries(snapshot.passes)) {
    const next = Object.hasOwn(passes, id) && passes[id];
    if (!next || !pass || pass.version !== 2 && pass.version !== undefined || !validNumber(pass.xp) ||
        (pass.version === 2 ? next.xp : next.legacyXp) !== pass.xp || next.premium !== pass.premium ||
        !Array.isArray(pass.claimed) || pass.claimed.length !== next.claimed.length ||
        pass.legacyXp !== undefined && next.legacyXp !== pass.legacyXp) throw new TransferConflict();
  }
  return { passes, deckLibrary: snapshot.deckLibrary };
}

export async function rememberLoginGuest(db, owner) {
  if (!validId(owner)) throw new TransferConflict();
  await db.prepare("INSERT INTO migration_login_guests (source_hash) VALUES (?) ON CONFLICT DO NOTHING").bind(await digest(owner)).run();
}

export async function isLoginGuest(db, owner) {
  return Boolean(await db.prepare("SELECT 1 FROM migration_login_guests WHERE source_hash=?").bind(await digest(owner)).first());
}

export async function deletedImport(db, owner) {
  return Boolean(await db.prepare("SELECT 1 FROM profile_transfers WHERE source_hash=? AND user_id IS NULL")
    .bind(await digest(owner)).first());
}

export async function previousImport(db, owner, batchId) {
  const row = await db.prepare(`SELECT t.user_id, u.status, t.google_pending, t.batch_id FROM profile_transfers t
    LEFT JOIN users u ON t.user_id=u.id WHERE t.source_hash=?`).bind(await digest(owner)).first();
  if (row && (row.status !== "active" || row.user_id !== owner || batchId && row.batch_id !== batchId)) throw new TransferConflict();
  return row;
}

export async function needsGoogleProof(db, owner) {
  return Boolean((await db.prepare("SELECT google_pending FROM profile_transfers WHERE user_id=?").bind(owner).first())?.google_pending);
}

async function linkStatements(db, owner, identity, now) {
  if (!identity) return [];
  const found = await db.prepare("SELECT user_id, provider_user_id FROM identities WHERE provider='google' AND (provider_user_id=? OR user_id=?)")
    .bind(identity.subject, owner).all();
  if (found.results.some(row => row.user_id !== owner || row.provider_user_id !== identity.subject)) throw new TransferConflict();
  return [
    ...found.results.length ? [] : [
      db.prepare("INSERT INTO identities (id,user_id,provider,provider_user_id,provider_email,created_at) VALUES (?,?,'google',?,?,?)")
        .bind(crypto.randomUUID(), owner, identity.subject, identity.email, now),
    ],
    db.prepare("UPDATE profile_transfers SET google_pending=0 WHERE user_id=?").bind(owner),
  ];
}

function openingBalance(db, owner, currency, amount, now) {
  if (!amount) return [];
  return [
    db.prepare(`INSERT INTO reward_ledger (id,operation_id,user_id,currency,amount,balance_after,reason,created_at)
      VALUES (?,?,?,?,?,?,'profile-transfer',?)`)
      .bind(crypto.randomUUID(), "sites-v1-" + currency + "-" + owner, owner, currency, amount, amount, now),
  ];
}

export async function importProfile(db, owner, snapshot, linked, identity = null, batchId) {
  const now = Date.now();
  if (typeof linked !== "boolean" || identity && !linked || batchId !== undefined && !validId(batchId)) throw new TransferConflict();
  const state = checkSource(snapshot, owner);
  if (await isLoginGuest(db, owner)) throw new TransferConflict();
  const old = await previousImport(db, owner, batchId);
  const link = await linkStatements(db, owner, identity, now);
  if (old) {
    if (link.length) await db.batch(link);
    return;
  }
  const transferKey = await digest(owner);
  try {
    await db.batch([
      db.prepare("INSERT INTO users (id,created_at,updated_at) VALUES (?,?,?)").bind(owner, now, now),
      db.prepare("INSERT INTO profile_transfers (source_hash,user_id,google_pending,batch_id) VALUES (?,?,?,?)")
        .bind(transferKey, owner, linked ? 1 : 0, batchId ?? null),
      db.prepare("INSERT INTO identities (id,user_id,provider,provider_user_id,created_at) VALUES (?,?,'guest',?,?)")
        .bind(crypto.randomUUID(), owner, owner, now),
      db.prepare("INSERT INTO profiles (user_id,public_code,nickname,created_at,updated_at) VALUES (?,?,?,?,?)")
        .bind(owner, snapshot.publicCode, snapshot.nickname, now, now),
      db.prepare("INSERT INTO wallets (user_id,coins,cosmetic_currency,updated_at) VALUES (?,?,?,?)")
        .bind(owner, snapshot.coins, snapshot.cosmeticCurrency, now),
      ...openingBalance(db, owner, "coins", snapshot.coins, now),
      ...openingBalance(db, owner, "cosmetic", snapshot.cosmeticCurrency, now),
      db.prepare("INSERT INTO player_progress (user_id,selected_kinds,legacy_imported_at,created_at,updated_at) VALUES (?,?,?,?,?)")
        .bind(owner, JSON.stringify(snapshot.selectedKinds), now, now, now),
      ...snapshot.unlockedKinds.map(kind => db.prepare("INSERT INTO inventory (user_id,item_id,quantity,acquired_at) VALUES (?,?,1,?)")
        .bind(owner, kind, now)),
      db.prepare("INSERT INTO element_progress (user_id,state,revision) VALUES (?,?,0)").bind(owner, JSON.stringify(state)),
      ...link,
    ]);
  } catch (error) {
    if (!await previousImport(db, owner, batchId)) throw error;
    const retry = await linkStatements(db, owner, identity, now);
    if (retry.length) await db.batch(retry);
  }
}
