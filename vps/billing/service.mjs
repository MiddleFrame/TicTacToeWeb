import { extendSchema } from "../sqlite.mjs";
import { requireSession, RequestError } from "../player.mjs";
import { PASS_PRODUCTS, PURCHASE_OPTION } from "../../app/game/pass-products.ts";
import { createPublisher, PlayReceiptUncertain, readCredentials } from "./publisher.mjs";
import { createReceipts, validPurchase } from "./receipts.mjs";

const base = "/api/billing/google";
const products = Object.values(PASS_PRODUCTS);

function permissions(store) {
  const count = store.prepare("SELECT COUNT(*) AS n FROM play_denials");
  const record = store.prepare("INSERT INTO play_denials VALUES (?) ON CONFLICT DO NOTHING");
  const remove = store.prepare("DELETE FROM play_denials WHERE method=?");
  return {
    get size() { return count.get().n; },
    add(method) { record.run(method); },
    delete(method) { remove.run(method); },
  };
}

export function openBilling(store, schema, credentials = readCredentials(), publisher = createPublisher) {
  extendSchema(store, "play", [schema]);
  const client = credentials && publisher({ issuer: credentials.issuer, key: credentials.key, denied: permissions(store) });
  const receipts = client && createReceipts(store, client, credentials.secret);
  const owned = store.prepare("SELECT DISTINCT product FROM play_receipts WHERE user_id=? AND status='active'");
  let closed = false;

  function settled() {
    return !store.prepare("SELECT 1 FROM play_receipts WHERE status='active' AND acknowledged=0 LIMIT 1").get();
  }

  async function pulse() {
    await client.check();
    if (!closed) await receipts.reconcile();
  }
  const timer = client && setInterval(() => {
    pulse().catch(() => { console.error("play-reconciliation-unavailable"); });
  }, 15_000);
  timer?.unref();
  if (client) void pulse().catch(() => { console.error("play-reconciliation-unavailable"); });

  async function request({ url, session, player, body }) {
    const status = url.pathname === base;
    if (status !== !body) throw new RequestError("method-not-allowed", 405);
    if (!status && ![base + "/verify", base + "/restore"].includes(url.pathname)) {
      throw new RequestError("not-found", 404);
    }
    if (!player.binding) {
      if (body) throw new RequestError("link-required", 409);
      return { available: false, linked: false };
    }
    const checked = Boolean(client && status && await client.check());
    if (closed) throw new RequestError("store-unavailable", 503);
    const available = checked && settled();
    const current = requireSession(store, session, Date.now());
    if (current.id !== player.id || current.binding !== player.binding) throw new RequestError("account-changed", 409);
    if (status) return client
      ? { available, linked: true, binding: player.binding, products, option: PURCHASE_OPTION,
        owned: owned.all(current.id).map(row => row.product) }
      : { available, linked: true };
    if (!receipts) throw new RequestError("store-unavailable", 503);
    const { items } = body;
    if (body.v !== 1 || Object.keys(body).length !== 3 || !Array.isArray(items) || !items.length ||
        items.length > (url.pathname.endsWith("/restore") ? products.length : 1) ||
        !items.every(validPurchase) || new Set(items.map(item => item.token)).size !== items.length) {
      throw new RequestError("purchase-invalid");
    }
    const results = [];
    let unresolved;
    for (const item of items) {
      try {
        results.push(await receipts.verify({ ...player, session }, item));
      } catch (error) {
        if (error instanceof PlayReceiptUncertain) {
          unresolved = error;
          continue;
        }
        if (!(error instanceof RequestError) || !["purchase-account", "purchase-invalid"].includes(error.message)) throw error;
        results.push({ product: item.product, status: error.message });
      }
    }
    if (unresolved) throw unresolved;
    return { results };
  }

  return {
    request,
    configured: Boolean(client),
    authorized: () => !closed && Boolean(client?.authorized()) && settled(),
    close() {
      closed = true;
      if (timer) clearInterval(timer);
      receipts?.close();
    },
  };
}
