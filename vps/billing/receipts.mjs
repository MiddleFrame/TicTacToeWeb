import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { applyStoreAccess, collectionForProduct } from "../../app/game/pass-products.ts";
import { transaction } from "../sqlite.mjs";
import { billingBinding, digest, requireSession, RequestError, writeProgress } from "../player.mjs";
import { PlayRetryPending, verifyPurchase } from "./publisher.mjs";

const checkInterval = 6 * 3_600_000;

function seal(secret, token, hash) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secret, nonce);
  cipher.setAAD(Buffer.from(hash));
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), data]);
}

function open(secret, { encrypted, digest: hash }) {
  const decipher = createDecipheriv("aes-256-gcm", secret, encrypted.subarray(0, 12));
  decipher.setAAD(Buffer.from(hash));
  decipher.setAuthTag(encrypted.subarray(12, 28));
  return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString("utf8");
}

function updatePass(store, owner, hash, product, action, now) {
  const collectionId = collectionForProduct(product);
  const access = Boolean(store.prepare("SELECT 1 FROM play_receipts WHERE user_id=? AND product=? AND status='active'")
    .get(owner, product));
  return writeProgress(store, owner, "server/play/1/" + hash + "/" + action, now, (state) => {
    applyStoreAccess(state.passes[collectionId], access);
    return { collectionId, product, action, access };
  });
}

function persist(store, subject, item, outcome, secret, now) {
  const { hash, product, token } = item;
  const { id, binding, session } = subject;
  if (session && requireSession(store, session, now).binding !== binding) throw new RequestError("account-changed", 409);
  if (!session) {
    const current = store.prepare("SELECT provider_user_id AS subject FROM identities WHERE user_id=? AND provider='google'").get(id);
    if (billingBinding(current?.subject) !== binding) throw new RequestError("purchase-account", 409);
  }
  const row = store.prepare("SELECT user_id, binding, status, product, acknowledged FROM play_receipts WHERE digest=?").get(hash);
  if (!session && !row) throw new RequestError("unknown-purchase", 404);
  if (row && (row.user_id !== id || row.product !== product || row.binding !== binding)) {
    throw new RequestError("purchase-account", 409);
  }
  if (row?.status === "revoked") return "revoked";
  if (outcome.status === "PENDING") return "pending";
  if (outcome.status === "CANCELLED") {
    if (row) {
      store.prepare("UPDATE play_receipts SET encrypted=NULL,status='revoked',checked=?,next_check=NULL WHERE digest=?")
        .run(now, hash);
      updatePass(store, id, hash, product, "revoke", now);
    }
    return "revoked";
  }
  const acknowledged = Boolean(row?.acknowledged || outcome.acknowledged);
  const next = now + (acknowledged ? checkInterval : 30_000);
  if (row) {
    store.prepare("UPDATE play_receipts SET acknowledged=?,checked=?,next_check=?,errors=0 WHERE digest=?")
      .run(Number(acknowledged), now, next, hash);
  } else {
    store.prepare(`INSERT INTO play_receipts
      (digest,user_id,binding,product,encrypted,status,acknowledged,test,created,checked,next_check)
      VALUES (?,?,?,?,?,'active',?,?,?,?,?)`)
      .run(hash, id, binding, product, seal(secret, token, hash), Number(acknowledged), Number(outcome.test), now, now, next);
    updatePass(store, id, hash, product, "grant", now);
  }
  return acknowledged ? "active" : "acknowledge";
}

function backoff(store, hash, now) {
  store.prepare(`UPDATE play_receipts SET next_check=? + MIN(3600000,15000 * (1 << MIN(errors,8))),
    errors=errors+1 WHERE digest=? AND status='active'`).run(now, hash);
}

export function validPurchase(item) {
  return item && typeof item === "object" && Object.keys(item).length === 2 &&
    collectionForProduct(item.product) && typeof item.token === "string" &&
    item.token.length >= 8 && item.token.length <= 4096 && /^[A-Za-z0-9_-][A-Za-z0-9._~+\-/=]+$/.test(item.token);
}

export function createReceipts(store, publisher, secret, clock = Date.now) {
  let stopped = false;
  let checking = false;
  const flights = new Map();

  function live() {
    if (stopped) throw new RequestError("store-unavailable", 503);
  }

  async function processOne(subject, item) {
    const { hash, product, token } = item;
    const purchase = await publisher.purchase(token);
    live();
    const outcome = verifyPurchase(purchase, subject.binding, product);
    const status = transaction(store, () => persist(store, subject, item, outcome, secret, clock()));
    if (status !== "acknowledge") return { product, status };
    try {
      await publisher.acknowledge(product, token);
    } catch (error) {
      live();
      if (!(error instanceof PlayRetryPending)) backoff(store, hash, clock());
      return { product, status: "confirming" };
    }
    live();
    const result = store.prepare(`UPDATE play_receipts SET acknowledged=1,errors=0,next_check=?
      WHERE digest=? AND user_id=? AND status='active'`).run(clock() + checkInterval, hash, subject.id);
    return { product, status: result.changes ? "active" : "revoked" };
  }

  async function verify(subject, input) {
    live();
    if (!subject.binding) throw new RequestError("link-required", 409);
    if (!validPurchase(input)) throw new RequestError("purchase-invalid");
    const hash = digest(input.token);
    if (subject.session) {
      const current = requireSession(store, subject.session, clock());
      if (current.id !== subject.id || current.binding !== subject.binding) throw new RequestError("account-changed", 409);
    }
    const inFlight = flights.get(hash);
    if (inFlight && (inFlight.id !== subject.id || inFlight.binding !== subject.binding || inFlight.product !== input.product)) {
      throw new RequestError("purchase-account", 409);
    }
    const task = inFlight?.task ?? processOne(subject, { ...input, hash }).finally(() => flights.delete(hash));
    if (!inFlight) flights.set(hash, { id: subject.id, binding: subject.binding, product: input.product, task });
    const result = await task;
    live();
    if (subject.session && requireSession(store, subject.session, clock()).binding !== subject.binding) {
      throw new RequestError("account-changed", 409);
    }
    return result;
  }

  async function reconcile() {
    if (checking || stopped) return;
    checking = true;
    try {
      const rows = store.prepare(`SELECT * FROM play_receipts WHERE next_check<=?
        ORDER BY next_check LIMIT 12`).all(clock());
      for (const row of rows) {
        if (stopped) return;
        try {
          const result = await verify({ id: row.user_id, binding: row.binding }, {
            token: open(secret, row), product: row.product,
          });
          if (!stopped && result.status === "pending") backoff(store, row.digest, clock());
        } catch (error) {
          if (error instanceof PlayRetryPending) return;
          if (!stopped) backoff(store, row.digest, clock());
        }
      }
    } finally {
      checking = false;
    }
  }

  return {
    verify, reconcile,
    close() {
      stopped = true;
      publisher.close();
    },
  };
}
