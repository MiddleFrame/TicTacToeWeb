import { Capacitor, registerPlugin } from "@capacitor/core";
import type { createAccountOperationGate } from "./account-operation-gate";
import { PASS_PRODUCTS, PURCHASE_OPTION, collectionForProduct, productFor } from "./pass-products";
import { apiRequest } from "./player-progress-client";
import { parseRetryAfter, ProgressRequestError } from "./progress-request-error";

type Session = { owner: string; binding: string };
type Shop = Session & { available: boolean; linked: boolean; products: string[]; option: string; owned?: string[] };
type Receipt = "active" | "confirming" | "revoked" | "pending" | "purchase-account" | "purchase-invalid";
type Purchase = { status: "checked"; products: Record<string, Receipt>; pending?: true }
  | { status: "none" | "cancelled" | "pending" | "purchase-account" };
type Verification = Purchase | { status: "retry"; httpStatus: number; retryAfter?: string };
type Prices = Record<string, string>;
type StorePlugin = {
  offers(input: { products: string[] }): Promise<Prices>;
  buy(input: Session & { product: string; price: string }): Promise<Verification>;
  restore(input: Session): Promise<Verification>;
};

const plugin = registerPlugin<StorePlugin>("PlayBilling");
export const onPlay = Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("PlayBilling");
export type PlayNotice = Purchase["status"] | Receipt | "price-changed" | "unavailable" | "verify-later" | "busy";
export type PlayStatus = {
  owner: string; prices: Prices; busy: boolean;
  notice?: PlayNotice; collection?: string; restored?: Record<string, Receipt>;
};
type Access = {
  gate: ReturnType<typeof createAccountOperationGate>;
  current: () => boolean;
  premium: (id: string) => boolean;
  fromPlay: (id: string) => boolean;
  refresh: () => Promise<boolean>;
};

function resultOf(result: Purchase, selected?: string): PlayNotice {
  if (result.status !== "checked") return result.status;
  if (result.pending) return "pending";
  if (selected) return result.products[selected] ?? "verify-later";
  const states = Object.values(result.products);
  return states.find(state => state === "pending" || state === "confirming") ??
    states.find(state => state === "active") ?? states[0] ?? "none";
}

function reflected(grants: Set<string>, access: Access, complete: boolean) {
  for (const [id, product] of Object.entries(PASS_PRODUCTS)) {
    const owned = grants.has(product);
    if ((complete || owned) && owned !== access.fromPlay(id)) return false;
  }
  return true;
}

export function startBilling(owner: string, access: Access, publish: (state: PlayStatus) => void) {
  let open = true;
  let busy = false;
  let retry: number | undefined;
  let attempts = 0;
  let after = 0;
  let prices: Prices = {};
  let grants = new Set<string>();
  let refreshNeeded = false;
  const current = () => open && access.current();
  const valid = () => current() && !access.gate.transitioning;

  function schedule(delay: number) {
    window.clearTimeout(retry);
    const wake = Date.now() + delay;
    retry = window.setTimeout(() => {
      retry = undefined;
      if (Date.now() < wake) schedule(wake - Date.now());
      else void run("automatic");
    }, Math.min(delay, 2_147_483_647));
  }

  async function run(action: "buy" | "automatic" | "restore", id?: string, price?: string, stillHere?: () => boolean) {
    if (!valid() || busy || Date.now() < after) return;
    const product = id && productFor(id);
    if (action === "buy" && (!id || !product || !price || prices[product] !== price || access.premium(id))) return;
    const ticket = action === "buy" ? access.gate.beginReward(() => undefined) : null;
    if (action === "buy" && !ticket) {
      publish({ owner, prices, busy: false, collection: id, notice: "busy" });
      return;
    }
    busy = true;
    window.clearTimeout(retry);
    retry = undefined;
    publish({ owner, prices, busy });
    let notice: PlayNotice | undefined;
    let restored: PlayStatus["restored"];
    let unassigned = false;
    let delay = 0;
    try {
      const shop = await apiRequest<Shop>("/api/billing/google");
      if (!valid() || (stillHere && !stillHere())) return;
      if (shop.owner !== owner || !shop.linked || (product && !shop.available) || !/^[\w-]{43}$/.test(shop.binding) ||
          shop.option !== PURCHASE_OPTION || !Array.isArray(shop.products)) throw new Error("unavailable");
      const session = { owner, binding: shop.binding };
      const products = Object.values(PASS_PRODUCTS).filter(item => shop.products.includes(item));
      if (shop.owned !== undefined) {
        if (!Array.isArray(shop.owned) || !shop.owned.every(collectionForProduct)) throw new Error("unavailable");
        grants = new Set(shop.owned);
      }
      if (product && (!products.some(item => item === product) || (id && access.premium(id)))) return;
      const result = product && price && !grants.has(product)
        ? await plugin.buy({ ...session, product, price }) : await plugin.restore(session);
      if (!valid()) return;
      if (result.status === "retry") {
        throw new ProgressRequestError("verify-later", result.httpStatus, parseRetryAfter(result.retryAfter ?? null));
      }
      attempts = 0;
      notice = resultOf(result, product || undefined);
      if (result.status === "checked") {
        unassigned = !!result.pending;
        for (const [sku, state] of Object.entries(result.products)) {
          if (!collectionForProduct(sku)) throw new Error("unavailable");
          if (state === "active" || state === "confirming") grants.add(sku);
          if (state === "revoked") grants.delete(sku);
        }
      }
      const synced = () => reflected(grants, access, shop.owned !== undefined);
      if (action === "restore" || result.status === "checked" || refreshNeeded || !synced()) {
        refreshNeeded = true;
        const updated = await access.refresh();
        if (!valid()) return;
        refreshNeeded = !updated || !synced();
        if (refreshNeeded) notice = "verify-later";
        else if (!product && result.status === "checked") {
          restored = Object.fromEntries(Object.entries(result.products)
            .filter(([, state]) => action !== "automatic" || state !== "active"));
        }
      }
      if (action === "automatic" && (notice === "none" || notice === "active")) notice = undefined;
      if (!shop.available || notice === "pending" || notice === "confirming" || notice === "verify-later") {
        prices = {};
        if (!shop.available && !notice) notice = "unavailable";
      } else if (!product) {
        const listed = await plugin.offers({ products }).catch(() => ({} as Prices));
        if (!valid()) return;
        prices = Object.fromEntries(products.filter(item => !grants.has(item) && typeof listed[item] === "string" && listed[item].trim())
          .map(item => [item, listed[item]]));
      }
      if (notice === "verify-later" || notice === "confirming" || notice === "pending" || !shop.available) delay = 30_000;
    } catch (error) {
      if (!valid()) return;
      const code = error instanceof Error || error instanceof ProgressRequestError ? error.message : "";
      attempts++;
      if (code === "price-changed") {
        notice = "price-changed";
        prices = {};
        delay = 1500;
      } else {
        notice = code === "verify-later" || (ticket && code === "store-timeout") ? "verify-later" : "unavailable";
        prices = {};
        const quota = error instanceof ProgressRequestError ? error.retryAfterMs ?? (error.status === 429 ? 60_000 : 0) : 0;
        after = Date.now() + quota;
        delay = Math.max(quota, 5000 * 2 ** Math.min(5, attempts - 1));
      }
    } finally {
      ticket?.complete(false);
      busy = false;
      if (current()) {
        const message = !restored || unassigned || notice === "unavailable"
          ? notice : action === "restore" ? "checked" : undefined;
        publish({ owner, prices, busy, collection: id, notice: message, restored });
        if (delay > 0) {
          if (attempts <= 5 || notice === "pending" || notice === "confirming") schedule(delay);
        }
      }
    }
  }

  const resume = () => { void run("automatic"); };
  window.addEventListener("tttp-app-resume", resume);
  window.addEventListener("online", resume);
  const start = window.setTimeout(resume, 0);
  return {
    restore: () => run("restore"),
    buy: (id: string, price: string, stillHere: () => boolean) => run("buy", id, price, stillHere),
    close() {
      open = false;
      window.clearTimeout(start);
      window.clearTimeout(retry);
      window.removeEventListener("tttp-app-resume", resume);
      window.removeEventListener("online", resume);
    },
  };
}
