import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { preview } from "vite";

const executable = process.argv[2];
if (!executable) throw new Error("Pass the path to a Chromium executable. Build android:web first.");

async function waitFor(check, description) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await delay(15);
  }
  throw new Error("Timed out waiting for " + description);
}

const server = await preview({
  configFile: false, publicDir: false, build: { outDir: "android-shell" },
  preview: { host: "127.0.0.1", port: 0 },
  plugins: [{
    name: "offline-motion-fixture",
    configurePreviewServer(instance) {
      instance.middlewares.use((request, response, next) => {
        if (request.url.startsWith("/api/")) {
          response.writeHead(503).end();
        } else if (request.url.includes("/SettingsScreen-")) {
          setTimeout(next, 1500);
        } else next();
      });
    },
  }],
});
const profile = await mkdtemp(join(tmpdir(), "tttp-motion-test-"));
const chrome = spawn(executable, ["--headless=new", "--disable-background-networking", "--no-first-run",
  "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"], { stdio: "ignore", windowsHide: true });
const exited = new Promise((resolve) => { chrome.once("exit", resolve); chrome.once("error", resolve); });
let socket;
try {
  const port = await waitFor(async () => {
    try { return (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(/\r?\n/)[0]; }
    catch { return null; }
  }, "Chromium debugging endpoint");
  const targets = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  socket = new WebSocket(targets.find((target) => target.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let sequence = 0;
  const responses = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    responses.get(message.id)?.(message);
    responses.delete(message.id);
  };
  async function send(method, params = {}) {
    const id = ++sequence;
    const pending = new Promise((resolve) => responses.set(id, resolve));
    socket.send(JSON.stringify({ method, params, id }));
    const response = await pending;
    if (response.error) throw new Error(response.error.message);
    return response.result;
  }
  async function evaluate(expression) {
    const reply = await send("Runtime.evaluate", { expression, returnByValue: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? expression);
    return reply.result.value;
  }
  const screen = (name) => `[data-motion-window="${name}"]:not([data-motion-ghost])`;
  const exists = (selector) => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
  async function ready(name) {
    await waitFor(async () => await exists(screen(name)) && !await exists(".game-viewport[inert], [data-motion-ghost], [data-motion-flight]"), name);
  }
  async function touch(selector) {
    const point = await evaluate(`(() => {const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
  }
  const size = (width, height) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await size(360, 640);
  await send("Page.navigate", { url: server.resolvedUrls.local[0] });
  await ready("menu");
  await touch(".unity-menu-nav button:nth-child(3)");
  await waitFor(() => exists("[data-motion-hold]"), "pending screen cover");
  assert(await exists(".game-viewport[inert]"));
  await touch(screen("loading") + " button");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", windowsVirtualKeyCode: 9 });
  assert.equal(await evaluate("document.activeElement?.closest('.game-viewport') !== null"), false);
  await ready("loading");
  await touch(screen("loading") + " button");
  await ready("menu");
  await delay(1550);
  assert.equal(await exists(screen("settings")), false);
  await touch(".unity-menu-nav button:nth-child(1)");
  await waitFor(() => exists('[data-motion-flight="deck-art"]'), "shared deck icon");
  assert(await exists(".game-viewport[inert]"));
  await ready("collection");
  await touch(".collection-header button");
  await ready("menu");

  await touch(".unity-menu-actions button:last-child");
  await ready("rules");
  await size(640, 320);
  await delay(350);
  const top = await evaluate("(() => { const el=document.querySelector('.rules-modal ol');el.scrollTop=el.scrollHeight;return el.scrollTop })()");
  assert(top > 0, "rules fixture must scroll");
  await touch(".rules-modal .close-button");
  const restored = await evaluate("document.querySelector('[data-motion-ghost=rules] ol')?.scrollTop");
  assert.equal(restored, top);
  await ready("menu");
  await size(360, 640);
  await touch(".unity-menu-actions button:last-child");
  await ready("rules");
  await delay(350);
  await touch(".rules-modal .close-button");
  await touch(".unity-menu-nav button:nth-child(3)");
  await delay(400);
  assert(await exists(screen("menu")), "closing rules must absorb the click over settings");
  await size(320, 568);
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await touch(".unity-menu-nav button:nth-child(1)");
  await ready("collection");
  assert.equal(await exists("[data-motion-enter], [data-motion-ghost], [data-motion-flight]"), false);
  console.log("Passed cold import, cancellation, input isolation, shared travel, scrolled exit and reduced motion.");
} finally {
  socket?.close();
  chrome.kill();
  await exited;
  await server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
