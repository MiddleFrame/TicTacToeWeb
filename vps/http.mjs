import { createServer } from "node:http";
import { isIP } from "node:net";

const bodyLimit = 192 * 1024;
const requestHeaders = ["authorization", "cookie", "content-type", "origin", "x-tttp-client", "x-tttp-progression"];

async function readBody(message) {
  const parts = [];
  let size = 0;
  for await (const part of message.iterator({ destroyOnReturn: false })) {
    size += part.length;
    if (size > bodyLimit) {
      message.resume();
      return null;
    }
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function serve(message, response, origin, application, proxy) {
  const { url, method } = message;
  if (!url.startsWith("/") || url.startsWith("//") || url.includes("\\")) return response.writeHead(400).end();
  const target = new URL(url, origin);
  if (target.origin !== origin) return response.writeHead(400).end();
  const headers = new Headers();
  for (const key of requestHeaders) {
    if (typeof message.headers[key] === "string") headers.set(key, message.headers[key]);
  }
  const ip = proxy ? message.headers["x-real-ip"] : message.socket.remoteAddress;
  if (typeof ip === "string" && isIP(ip)) headers.set("cf-connecting-ip", ip);
  const body = method === "GET" || method === "HEAD" ? undefined : await readBody(message);
  if (body === null) return response.writeHead(413).end();
  const result = await application(new Request(target, { method, headers, body }));
  for (const [key, value] of result.headers) {
    if (key !== "set-cookie") response.setHeader(key, value);
  }
  const cookies = result.headers.getSetCookie();
  if (cookies.length) response.setHeader("set-cookie", cookies);
  response.writeHead(result.status);
  response.end(method === "HEAD" || !result.body ? undefined : Buffer.from(await result.arrayBuffer()));
}

export function httpServer(origin, application, proxy = false) {
  if (new URL(origin).origin !== origin) throw new Error("invalid-service-origin");
  return createServer({ headersTimeout: 10_000, requestTimeout: 25_000 }, (message, response) => {
    response.setHeader("Cache-Control", "no-store");
    void serve(message, response, origin, application, proxy).catch(() => {
      if (response.headersSent) return response.destroy();
      response.writeHead(503, { "Retry-After": "30", "Content-Type": "application/json" });
      response.end('{"error":"api-temporarily-unavailable"}');
    });
  });
}
