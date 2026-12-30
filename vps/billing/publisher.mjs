import { createPrivateKey } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SignJWT } from "jose";
import { RequestError } from "../player.mjs";
import { PURCHASE_OPTION, collectionForProduct } from "../../app/game/pass-products.ts";
import { parseRetryAfter } from "../../app/game/progress-request-error.ts";

const application = "com.MiddleFrame.Tictactoe";
const publisher = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/" + application;
const audience = "https://oauth2.googleapis.com/token";
const scope = "https://www.googleapis.com/auth/androidpublisher";
const clientFailure = () => new RequestError("store-unavailable", 503);

export class PlayRetryPending extends RequestError {}
export class PlayReceiptUncertain extends RequestError {}

export function readCredentials(environment = process.env) {
  const { CREDENTIALS_DIRECTORY: directory, TTTP_PLAY_ISSUER: issuer } = environment;
  if (!directory || !issuer) return null;
  try {
    const key = createPrivateKey(readFileSync(join(directory, "tttp-publisher.pem")));
    const secret = readFileSync(join(directory, "tttp-receipts.key"));
    if (secret.length !== 32 || key.asymmetricKeyType !== "rsa") return null;
    return { issuer, key, secret };
  } catch {
    return null;
  }
}

export function createPublisher({ issuer, key, denied = new Set() }, transport = fetch, clock = Date.now) {
  let access;
  let refresh;
  let probe;
  let checkedUntil = 0;
  let blockedUntil = 0;
  let generation = 0;
  const denials = { purchase: 0, acknowledge: 0 };
  let retry = 0;
  let stopped = false;
  const controller = new AbortController();

  function requireAvailable() {
    if (stopped) throw clientFailure();
    if (clock() < retry) throw new PlayRetryPending("store-unavailable", 503);
  }

  async function send(url, init) {
    requireAvailable();
    const sentWith = access?.value;
    try {
      const result = await transport(url, { ...init, redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(9000)]) });
      const unauthorized = result.status === 401 && sentWith === access?.value;
      if (unauthorized) access = null;
      if (unauthorized || result.status === 403) {
        generation++;
        checkedUntil = 0;
        blockedUntil = clock() + 60_000;
      }
      if (result.status === 429 || result.status >= 500) {
        const now = clock();
        const after = parseRetryAfter(result.headers.get("retry-after"), now);
        retry = Math.max(retry, now + Math.max(5000, after ?? 30_000));
      }
      return result;
    } catch {
      throw clientFailure();
    }
  }

  async function authenticate() {
    const now = Math.floor(clock() / 1000);
    const assertion = await new SignJWT({ scope }).setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(issuer).setAudience(audience).setIssuedAt(now).setExpirationTime(now + 600).sign(key);
    const body = new URLSearchParams({ assertion, grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer" });
    const result = await send(audience, { method: "POST", body });
    if (!result.ok || stopped) throw clientFailure();
    const data = await result.json();
    if (stopped || typeof data.access_token !== "string" || !data.access_token ||
        !Number.isSafeInteger(data.expires_in) || data.expires_in < 60) throw clientFailure();
    access = { value: data.access_token, until: clock() + (data.expires_in - 45) * 1000 };
  }

  async function ready() {
    requireAvailable();
    if (access && clock() < access.until) return;
    refresh ??= authenticate().finally(() => { refresh = null; });
    await refresh;
  }

  async function call(path, post, permissions = false) {
    await ready();
    if (!access || stopped) throw clientFailure();
    const method = post ? "acknowledge" : "purchase";
    const at = denials[method];
    const appCheckUntil = checkedUntil;
    const tokenUntil = access.until;
    const result = await send(publisher + path, {
      method: post ? "POST" : "GET",
      headers: { Authorization: "Bearer " + access.value, "Content-Type": "application/json" },
      ...(post ? { body: "{}" } : {}),
    });
    if (permissions && result.body) await result.body.cancel();
    if (!permissions && !stopped) {
      if (result.status === 403) {
        denials[method]++;
        denied.add(method);
      }
      if (result.ok && at === denials[method] && denied.size) denied.delete(method);
    }
    if (!permissions && !post && [400, 404, 410].includes(result.status)) {
      if (result.status === 404 && (checkedUntil !== appCheckUntil || !authorized())) {
        throw new PlayReceiptUncertain("store-unavailable", 503);
      }
      throw new RequestError("purchase-invalid");
    }
    if (!result.ok || stopped) throw clientFailure();
    if (permissions) return tokenUntil;
    if (post) return null;
    const data = await result.json();
    if (stopped) throw clientFailure();
    return data;
  }

  function authorized() {
    const now = clock();
    return !stopped && !denied.size && Boolean(access) && now >= retry && now >= blockedUntil && now < checkedUntil && now < access.until;
  }

  async function check() {
    if (stopped || denied.size || clock() < Math.max(blockedUntil, retry)) return false;
    if (authorized()) return true;
    const at = generation;
    probe ??= call("/purchases/voidedpurchases?maxResults=1&fields=pageInfo(resultPerPage)", false, true)
      .then(tokenUntil => {
        if (!stopped && generation === at) checkedUntil = Math.min(clock() + 300_000, tokenUntil);
      })
      .catch(error => {
        if (!stopped && !(error instanceof PlayRetryPending)) blockedUntil = Math.max(blockedUntil, clock() + 60_000);
      })
      .finally(() => { probe = null; });
    await probe;
    return authorized();
  }

  return {
    ready, check, authorized,
    purchase: (token) => call("/purchases/productsv2/tokens/" + encodeURIComponent(token), false),
    acknowledge: (product, token) => call("/purchases/products/" + encodeURIComponent(product) +
      "/tokens/" + encodeURIComponent(token) + ":acknowledge", true),
    close() {
      stopped = true;
      access = null;
      controller.abort();
    },
  };
}

export function verifyPurchase(data, binding, product) {
  const id = collectionForProduct(product);
  const items = data?.productLineItem;
  const item = Array.isArray(items) && items.length === 1 && items[0];
  if (!binding || data?.obfuscatedExternalAccountId !== binding) throw new RequestError("purchase-account", 409);
  if (!id || !item || item.productId !== product) throw new RequestError("purchase-invalid");
  const status = data.purchaseStateContext?.purchaseState;
  if (status === "PENDING" || status === "CANCELLED") return { id, status };
  const details = item.productOfferDetails;
  const ack = data.acknowledgementState;
  if (status !== "PURCHASED" || details?.quantity !== 1 || details.rentOfferDetails || details.preorderOfferDetails ||
      details.purchaseOptionId !== PURCHASE_OPTION || details.consumptionState !== "CONSUMPTION_STATE_YET_TO_BE_CONSUMED" ||
      !["ACKNOWLEDGEMENT_STATE_PENDING", "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED"].includes(ack)) {
    throw new RequestError("purchase-invalid");
  }
  if (details.refundableQuantity === 0) return { id, status: "CANCELLED" };
  if (details.refundableQuantity !== 1) throw new RequestError("purchase-invalid");
  return { id, status, test: Boolean(data.testPurchaseContext), acknowledged: ack === "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED" };
}
