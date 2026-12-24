import { chmodSync } from "node:fs";
import { openApplication } from "./app.mjs";
import { httpServer } from "./http.mjs";

const origin = process.env.TTTP_ORIGIN;
const socket = "/run/tttp/api.sock";
if (!origin?.startsWith("https://") || new URL(origin).origin !== origin) throw new Error("invalid-service-origin");
const app = openApplication("/var/lib/tttp/progress.sqlite");
const server = httpServer(origin, app.fetch, true);
server.listen(socket, () => chmodSync(socket, 0o660));
const close = () => server.close(() => app.close());
process.once("SIGTERM", close);
process.once("SIGINT", close);
