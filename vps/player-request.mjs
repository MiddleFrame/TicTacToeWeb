import { hashSessionToken } from "../app/backend/session.ts";
import { authenticateRequest } from "../app/backend/request-session";
import { apiJson, apiOptions } from "../app/backend/responses.ts";
import { RequestError, requireSession } from "./player.mjs";

async function bodyOf(request) {
  if (request.method === "GET") return null;
  if (request.method !== "POST") throw new RequestError("method-not-allowed", 405);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new RequestError("json-required", 415);
  }
  const text = await request.text();
  if (text.length > 32_768) throw new RequestError("input-too-large", 413);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new RequestError("invalid-json");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestError("invalid-input");
  return body;
}

export async function playerRequest(request, store, handle) {
  if (request.method === "OPTIONS") return apiOptions(request);
  try {
    const body = await bodyOf(request);
    const auth = await authenticateRequest(request);
    if (!auth) throw new RequestError("unauthorized", 401);
    const session = { user: auth.account.id, hash: await hashSessionToken(auth.token) };
    if (body && body.owner !== session.user) throw new RequestError("account-changed", 409);
    const player = requireSession(store, session, Date.now());
    const response = await handle({ player, session, body, url: new URL(request.url) });
    return apiJson(request, { ...response, owner: player.id });
  } catch (error) {
    if (!(error instanceof RequestError)) throw error;
    return apiJson(request, { error: error.message }, { status: error.status });
  }
}
