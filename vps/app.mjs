import { DatabaseSync } from "node:sqlite";
import { env } from "./environment.mjs";
import { migrate, sqliteBinding } from "./sqlite.mjs";
import { guardApiRequest } from "../app/backend/api-guard";
import { transfer, protectPendingIdentity } from "./transfer.mjs";
import { apiJson } from "../app/backend/responses";
import { playerRequest } from "./player-request.mjs";
import { openBilling } from "./billing/service.mjs";
import { openLeague } from "./league/service.mjs";
import leagueSchema from "./league/001.sql?raw";
import billingSchema from "./billing/001.sql?raw";

const source = import.meta.glob("../app/api/**/route.ts", { eager: true });
const routes = new Map(Object.entries(source).map(([file, value]) => [file.slice(6, -9), value]));
const shared = import.meta.glob("../drizzle/*.sql", { eager: true, query: "?raw", import: "default" });
const extra = import.meta.glob("./migrations/*.sql", { eager: true, query: "?raw", import: "default" });
const files = { ...shared, ...extra };
const order = [
  "../drizzle/0000_clever_red_hulk.sql",
  "../drizzle/0001_natural_colonel_america.sql",
  "../drizzle/0002_furry_whizzer.sql",
  "../drizzle/0003_smart_prowler.sql",
  "../drizzle/0004_rapid_bruce_banner.sql",
  "../drizzle/0005_unknown_aqueduct.sql",
  "./migrations/0001_profile_transfers.sql",
];
if (Object.keys(files).length !== order.length || new Set(order).size !== order.length ||
    order.some(name => !files[name])) throw new Error("unregistered-schema");

async function dispatch(request, pending, services) {
  const { pathname } = new URL(request.url);
  if (pathname === "/healthz" && request.method === "GET") {
    await env.DB.prepare("SELECT 1 FROM profile_transfers LIMIT 1").first();
    return Response.json({ ok: true, battleVersion: 1,
      billingConfigured: services.billing.configured, billingAuth: services.billing.authorized() });
  }
  const blocked = await guardApiRequest(request, env.DB, task => pending.add(task));
  if (blocked) return blocked;
  if (pathname === "/api/account/transfer") return transfer(request);
  const protectedResponse = await protectPendingIdentity(request, pathname);
  if (protectedResponse) return protectedResponse;
  if (pathname === "/api/league") return playerRequest(request, services.store, services.league.request);
  if (pathname === "/api/billing/google" || pathname.startsWith("/api/billing/google/")) {
    return playerRequest(request, services.store, services.billing.request);
  }
  const match = /^\/api\/admin\/accounts\/([a-zA-Z0-9-]{1,64})$/.exec(pathname);
  const route = routes.get(match ? "/api/admin/accounts/[id]" : pathname);
  if (!route) return apiJson(request, { error: "not-found" }, { status: 404 });
  const method = request.method === "HEAD" ? "GET" : request.method;
  if (!Object.hasOwn(route, method)) return apiJson(request, { error: "method-not-allowed" }, { status: 405 });
  return route[method](request, { params: Promise.resolve({ id: match?.[1] }) });
}

export function openApplication(file) {
  if (env.DB) throw new Error("database-already-open");
  const store = new DatabaseSync(file);
  const services = { store };
  try {
    migrate(store, order.map(name => files[name]));
    services.league = openLeague(store, leagueSchema);
    services.billing = openBilling(store, billingSchema);
    env.DB = sqliteBinding(store);
  } catch (error) {
    services.league?.close();
    services.billing?.close();
    store.close();
    throw error;
  }
  return {
    async fetch(request) {
      const tasks = new Set();
      try {
        return await dispatch(request, tasks, services);
      } catch {
        return apiJson(request, { error: "api-temporarily-unavailable" }, { status: 503, headers: { "Retry-After": "30" } });
      } finally {
        await Promise.allSettled(tasks);
      }
    },
    close() {
      services.league.close();
      services.billing.close();
      env.DB = undefined;
      store.close();
    },
  };
}
