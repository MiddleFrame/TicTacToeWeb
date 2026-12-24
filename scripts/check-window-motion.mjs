import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import * as react from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { preview } from "vite";
import { COLLECTIONS } from "../app/game/collections.ts";
import * as roundTransition from "../app/game/round-transition.ts";
import { loadFrontendModule } from "../tests/helpers/frontend-runtime.mjs";

const executable = process.argv[2];
if (!executable) throw new Error("Pass the path to a Chromium executable. Build android:web first.");

function matchmakingMarkup(phase) {
  const runtime = { react, "react/jsx-runtime": jsxRuntime };
  const localization = loadFrontendModule("app/game/localization.tsx", { ...runtime, "./cards": {} });
  const { MatchmakingScreen } = loadFrontendModule("app/components/game/MatchmakingScreen.tsx", {
    ...runtime, "../../game/localization": localization, "../../game/round-transition": roundTransition,
    "./hooks/useMatchmakingAnimation": { useMatchmakingAnimation: () => ({
      board: ["x", ...Array(8).fill(null)], activeMark: "o", drawing: { index: 4, mark: "o" },
      tokenPoints: { x: { x: 25, y: 25 }, o: { x: 50, y: 50 } },
    }) },
  });
  return renderToStaticMarkup(react.createElement(localization.LocalizationProvider, null,
    react.createElement(MatchmakingScreen, { network: { phase } })));
}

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
    await waitFor(async () => await exists(screen(name)) && !await exists(".game-viewport[inert], [data-motion-ghost], [data-motion-flight]") && !await exists(screen(name) + "[data-motion-enter]"), name);
  }
  async function touch(selector) {
    const point = await evaluate(`(() => {const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
  }
  async function checkEarlyReturn(link, flight, back, time) {
    const sample = (ms) => evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(flight)});
      const motion = el.getAnimations()[0];
      motion.pause();
      motion.currentTime = ${ms};
      const {x, y, width, height} = el.getBoundingClientRect();
      if (!${ms}) motion.play();
      return {bounds: [x, y, width, height], delay: motion.effect.getTiming().delay};
    })()`);
    await touch(link);
    await waitFor(() => exists(flight), "outbound " + flight);
    const before = await sample(time);
    await waitFor(async () => !await exists(".game-viewport[inert]"), "back button enabled");
    await touch(back);
    await waitFor(async () => await exists(screen("menu")) && await exists(flight), "returning " + flight);
    const after = await sample(0);
    assert.equal(await exists("[data-motion-remnant]"), false, "an adopted flight must not be duplicated");
    assert(after.bounds.every((n, i) => Math.abs(n - before.bounds[i]) < 2), flight + " jumped on early return");
    assert(after.delay <= 0, flight + " stalled on early return");
    await ready("menu");
  }
  const size = (width, height) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await size(360, 640);
  await send("Page.navigate", { url: server.resolvedUrls.local[0] });
  await waitFor(() => exists('[data-motion-enter="menu"]'), "first menu animation");
  const menuTiming = await evaluate(`(() => {
    const menu = document.querySelector('[data-motion-window="menu"]');
    const timing = [...menu.querySelectorAll(".unity-menu-actions > button")].map(button => {
      const animation = button.getAnimations()[0];
      const {delay} = animation.effect.getTiming();
      const time = animation.currentTime;
      animation.currentTime = delay;
      const {left, right} = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      const opaque = style.opacity === "1";
      animation.currentTime = time;
      return {delay, opaque, side: right <= 0 ? -1 : left >= innerWidth ? 1 : 0};
    });
    const rootAnimation = getComputedStyle(menu).animationName;
    return {timing, rootAnimation};
  })()`);
  assert.equal(menuTiming.rootAnimation, "none");
  assert(menuTiming.timing.length >= 3);
  assert(menuTiming.timing.every(button => button.opaque && button.side), "stickers must start outside the viewport");
  assert(menuTiming.timing.slice(1).every((button, index) =>
    button.delay > menuTiming.timing[index].delay && button.side !== menuTiming.timing[index].side));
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
  await evaluate("document.documentElement.dataset.theme = 'dark'");
  await touch(".unity-menu-nav button:nth-child(1)");
  await waitFor(() => exists('[data-motion-flight="deck-art"]'), "shared deck icon");
  assert(await exists(".game-viewport[inert]"));
  const deckDelay = await evaluate("document.querySelector('[data-motion-flight=deck-art]').getAnimations()[0].effect.getTiming().delay");
  assert(deckDelay >= 300, "deck icon should wait while the outgoing menu clears");
  await ready("lineup");
  assert.notEqual(await evaluate("getComputedStyle(document.querySelector('.duel-setup header img')).filter"), "none");
  await touch(".duel-setup footer .lab-quiet");
  await ready("collection");
  assert.notEqual(await evaluate("getComputedStyle(document.querySelector('.deck-header-count img')).filter"), "none");
  const firstCard = ".collection-card:not(.locked)";
  await evaluate(`document.querySelector("${firstCard}").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))`);
  await waitFor(() => exists(".deck-inspection-card"), "opening a card");
  const reversal = await evaluate(`(() => {
    const card = document.querySelector(".deck-inspection-card");
    const animation = card.getAnimations()[0];
    animation.pause();
    animation.currentTime = 65;
    const start = card.getBoundingClientRect();
    const opaque = getComputedStyle(card).opacity === "1" && getComputedStyle(card.closest(".deck-inspection-backdrop")).opacity === "1";
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    const end = card.getBoundingClientRect();
    return {jump: Math.hypot(end.x - start.x, end.y - start.y), opaque};
  })()`);
  assert(reversal.jump < 2, `closing mid-flight moved the card by ${reversal.jump}px`);
  assert(reversal.opaque, "only the shade behind the inspection card may fade");
  await waitFor(async () => !await exists(".deck-inspection-backdrop"), "card returned to its slot");
  assert.equal(await evaluate(`getComputedStyle(document.querySelector("${firstCard}")).visibility`), "visible");
  await touch(".collection-header button");
  await ready("lineup");
  await touch(".duel-setup header button");
  await ready("menu");

  await checkEarlyReturn(".unity-menu-nav button:first-child", "[data-motion-flight=deck-art]", ".duel-setup header button", 445);
  await checkEarlyReturn(".unity-menu-nav button:nth-child(2)", "[data-motion-flight=collection-ice] .collection-morph-shell",
    ".section-screen-header .back-button", 410);
  await checkEarlyReturn(".pass-shortcuts > button:last-child", "[data-motion-flight=paths][data-motion-collection=regular]",
    ".section-screen-header .back-button", 410);

  const firstTile = ".pass-shortcuts > button[data-motion-collection]";
  const tileWidth = await evaluate(`document.querySelector("${firstTile}").getBoundingClientRect().width`);
  await touch(".unity-menu-nav button:nth-child(2)");
  const morph = ".collection-morph-shell";
  await waitFor(() => exists(morph), "collection tiles expanding");
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.collection-morph-plane'), el => el.dataset.motionFlight)"),
    COLLECTIONS.map(({ id }) => "collection-" + id));
  const width = () => evaluate(`document.querySelector("${morph}")?.getBoundingClientRect().width`);
  await waitFor(async () => await width() > tileWidth + 15, "banner growing from its tile");
  assert(await evaluate("document.querySelector('.collection-banner[data-motion-collection]').inert"));
  await ready("store");
  assert.equal(await evaluate("document.querySelector('.collection-banner[data-motion-collection]').inert"), false);
  assert(await evaluate("[...document.querySelectorAll('.collection-banner .banner-art')].every(el => (getComputedStyle(el).filter !== 'none') === (el.tagName === 'IMG'))"));
  assert(await evaluate("(() => {const list=document.querySelector('.collection-banners');list.scrollTop=90;return list.scrollTop>0})()"));
  await touch(".section-screen-header .back-button");
  await waitFor(() => exists(morph), "collection banners folding back");
  assert(await evaluate("document.querySelector('.collection-morph-shell').getAnimations()[0].effect.getTiming().direction === 'reverse'"));
  await delay(310);
  assert(await width() > tileWidth, "restoring the outgoing list scroll must not cancel the folding banner");
  await ready("menu");
  await touch(".unity-menu-nav button:nth-child(2)");
  await waitFor(() => exists(morph), "repeat store navigation");
  await size(375, 640);
  await waitFor(async () => !await exists(morph), "resized morph cancelled");
  await ready("store");
  await size(360, 640);
  await touch(".section-screen-header .back-button");
  await ready("menu");
  await evaluate("document.documentElement.dataset.theme = 'light'");
  await touch(".pass-shortcuts > button:last-child");
  await waitFor(() => exists('[data-motion-flight="paths"]'), "moving shortcuts");
  const starts = await evaluate(`[...document.querySelectorAll('.pass-shell .pass-shortcuts > button')].map(button =>
    button.getAnimations()[0]?.effect.getTiming().delay ?? -1)`);
  assert.equal(starts.length, COLLECTIONS.length);
  assert(starts.at(-1) >= 0 && starts.slice(0, -1).every(delay => delay > starts.at(-1)), "the selected collection should lead all tiles");
  await ready("passes");
  assert(await exists('.pass-shortcuts [aria-current="page"][data-motion-collection="' + COLLECTIONS.at(-1).id + '"]'));
  await size(640, 320);
  assert(await evaluate("document.querySelector('.pass-levels').clientHeight >= 130"), "rewards remain scrollable in landscape");
  const levelPosition = () => evaluate(`(() => {
    const list = document.querySelector(".pass-levels");
    const row = list.querySelectorAll(".pass-level")[74].getBoundingClientRect();
    return {scroll: list.scrollTop, total: list.scrollHeight, y: row.y, visible: row.top > 0 && row.bottom < innerHeight};
  })()`);
  const start = await levelPosition();
  await evaluate("document.querySelectorAll('.pass-level')[74].scrollIntoView({block:'center'})");
  await waitFor(async () => (await levelPosition()).visible, "distant reward scrolled into view");
  await delay(110);
  const current = await levelPosition();
  assert.equal(current.total, start.total, "the reward track changed height while scrolling");
  assert(current.scroll > 0 && current.visible);
  await touch(".section-screen-header .back-button");
  assert(await exists("[data-motion-ghost=passes]"));
  assert.deepEqual(await levelPosition(), current, "visible reward moved on exit");
  await ready("menu");
  assert(await evaluate(`[...document.querySelectorAll(".unity-menu-nav, .unity-menu-actions > button, .pass-shortcuts")]
    .every(el => el.getBoundingClientRect().bottom <= document.querySelector(".menu-world-footer").getBoundingClientRect().top)`),
    "world switch covers menu navigation or an action");
  await size(360, 640);
  await touch(".unity-menu-actions button:last-child");
  await ready("pause");
  await size(640, 320);
  await delay(350);
  const top = await evaluate("(() => { const el=document.querySelector('.lab-sheet:has(.lab-manual)');el.scrollTop=el.scrollHeight;return el.scrollTop })()");
  assert(top > 0, "rules fixture must scroll");
  await touch(".lab-sheet:has(.lab-manual) > .secondary-button");
  const restored = await evaluate("document.querySelector('[data-motion-ghost=pause] .lab-sheet')?.scrollTop");
  assert.equal(restored, top);
  await ready("menu");
  await size(360, 640);
  await touch(".unity-menu-actions button:last-child");
  await ready("pause");
  await delay(350);
  await touch(".lab-sheet .lab-back");
  await touch(".unity-menu-nav button:nth-child(3)");
  await delay(400);
  assert(await exists(screen("menu")), "closing rules must absorb the click over settings");
  await size(320, 568);
  const menuFits = () => evaluate(`[...document.querySelectorAll('.unity-menu-top > *,.unity-menu-actions button,.unity-menu-nav button,.world-controls button')]
    .every(node => {const r = node.getBoundingClientRect();return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight})`);
  assert(await menuFits(), "narrow menu clips wallet, navigation or world controls");
  await touch(".world-switch");
  await waitFor(() => exists('[data-motion-ghost="world-loading"]'), "world reveal");
  assert.equal(await exists('[data-motion-ghost="menu"]'), false, "loading must not reveal the previous world again");
  const signs = await evaluate(`[...document.querySelectorAll('[data-motion-flight^="rogue-"]')]
    .map(sign => [sign.dataset.motionFlight, sign.getAnimations()[0].effect.getTiming().delay])`);
  assert.deepEqual(signs.map(([name]) => name), ["rogue-x", "rogue-o"]);
  assert(signs[0][1] < signs[1][1], "the two marks should land separately");
  await ready("rogue-menu");
  assert(await menuFits(), "narrow roguelite menu clips actions");
  await touch(".world-switch");
  await waitFor(() => exists('[data-motion-flight="plus-logo"]'), "logo travelling from the loading sheet");
  await ready("menu");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await touch(".unity-menu-nav button:nth-child(1)");
  await ready("lineup");
  assert.equal(await exists("[data-motion-enter], [data-motion-ghost], [data-motion-flight]"), false);
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  await touch(".duel-setup header button");

  async function startDuringReturn(origin) {
    await waitFor(() => exists("[data-motion-enter=menu]"), "returning menu");
    const start = await evaluate(`(() => {
      for (const root of document.querySelectorAll("[data-motion-enter=menu], .game-viewport > [data-motion-flight]")) {
        for (const animation of root.getAnimations({subtree:true})) {
          animation.pause();
          animation.currentTime = 425;
        }
      }
      const node = document.querySelector(${JSON.stringify(origin)});
      const {x, y, width, height} = node.getBoundingClientRect();
      return [x, y, width, height];
    })()`);
    await waitFor(async () => !await exists(".game-viewport[inert]"), "menu input enabled");
    await touch(".unity-menu-actions > button:first-child");
    await waitFor(() => exists("[data-motion-ghost=menu]"), "early departure from the menu");
    const exit = await evaluate(`(() => {
      const menu = document.querySelector("[data-motion-ghost=menu]");
      for (const animation of menu.getAnimations({subtree:true})) animation.currentTime = 0;
      const hidden = (selector) => {
        const s = getComputedStyle(menu.querySelector(selector));
        return s.clipPath.includes("100%") || s.opacity === "0" || s.visibility === "hidden";
      };
      const flying = menu.querySelector("[data-motion-remnant=deck-art] > img, [data-motion-remnant=collection-ice] .collection-morph-shell");
      const tile = ".pass-shortcuts button:nth-child(2)";
      const {x, y, width, height} = (flying ?? menu.querySelector(tile)).getBoundingClientRect();
      return {
        covered: [".unity-menu-nav button:nth-child(2)", ".world-switch"].every(hidden)
          && (!flying || hidden(tile)) && (!menu.querySelector("[data-motion-remnant=deck-art]") || hidden(".unity-menu-nav button:first-child img")),
        bounds: [x, y, width, height],
        banner: !!document.querySelector(".unity-turn-banner"),
      };
    })()`);
    assert(exit.covered, "unrevealed actions flashed on the first frame of the outgoing menu");
    assert(exit.bounds.every((n, i) => Math.abs(n - start[i]) < 2), origin + " moved when the battle interrupted the return");
    assert.equal(exit.banner, false, "the first turn should not compete with the departing menu");
    await waitFor(() => exists(".unity-turn-banner"), "first turn after the menu leaves");
  }
  await startDuringReturn("[data-motion-flight=deck-art]");
  const card = ".unity-hand-card:not(:disabled)";
  await waitFor(async () => await exists(screen("battle") + "[data-motion-enter]") &&
    !await exists(".game-viewport[inert]") && await exists(card), "interactive battle entrance");
  const point = await evaluate(`(() => {
    const rect = document.querySelector("${card}").getBoundingClientRect();
    return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
  })()`);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y - 20, buttons: 1 });
  await waitFor(() => exists(".lab-carried"), "drag during hand entrance");
  const anchored = await evaluate(`(() => {
    const card = document.querySelector(".lab-carried");
    const box = card.getBoundingClientRect();
    return getComputedStyle(card).position === "fixed" && Math.abs(box.left + box.width / 2 - ${point.x}) < 3
      && Math.abs(box.top + box.height * .8 - ${point.y - 20}) < 3;
  })()`);
  assert(anchored, "the grabbed card must keep viewport coordinates during the deal");
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
  await ready("battle");
  assert(await evaluate(`(() => {
    const board = document.querySelector(".unity-board").getBoundingClientRect();
    const enemy = document.querySelector(".unity-health.enemy strong").getBoundingClientRect();
    const player = document.querySelector(".unity-health.player strong").getBoundingClientRect();
    return board.top > enemy.bottom && board.bottom < player.top && Math.abs(board.width - board.height) < 1;
  })()`), "the board must stay square and clear of both scores");
  assert(await evaluate(`document.querySelector(".unity-health.enemy .unity-health-track").getBoundingClientRect().right <
    document.querySelector(".unity-pause-button").getBoundingClientRect().left`), "pause touches the health bar");
  const thaw = await evaluate(`(() => {
    const board = document.querySelector(".unity-board").cloneNode(false);
    const cell = document.querySelector(".unity-board .cell").cloneNode(false);
    const mark = document.querySelector(".unity-health.enemy .figure").cloneNode(false);
    cell.classList.add("thawing");
    cell.append(mark);
    board.append(cell);
    document.querySelector(".game-viewport").append(board);
    try {
      for (const animation of mark.getAnimations()) animation.finish();
      const before = getComputedStyle(mark).clipPath;
      cell.classList.remove("thawing");
      return {before, after: getComputedStyle(mark).clipPath, restarts: mark.getAnimations().length};
    } finally { board.remove(); }
  })()`);
  assert.equal(thaw.restarts, 0, "a revealed mark must not be redrawn after the ice clears");
  assert.equal(thaw.after, thaw.before);
  await touch(".unity-pause-button");
  await ready("pause");
  await touch(".pause-modal .primary-button");
  const exit = await evaluate(`(() => {
    const sheet = document.querySelector('[data-motion-ghost="pause"] .pause-modal');
    const animation = sheet.getAnimations()[0];
    const duration = animation.effect.getTiming().duration;
    animation.currentTime = duration / 2;
    const middle = sheet.getBoundingClientRect().top;
    const clip = getComputedStyle(sheet.parentElement).clipPath;
    animation.currentTime = duration;
    return {middle, clip, top: sheet.getBoundingClientRect().top, height: innerHeight};
  })()`);
  assert.equal(exit.clip, "none", "an outgoing sticker must not be sliced by its backdrop");
  assert(exit.middle < exit.top && exit.top >= exit.height, "the sticker should exit through the bottom edge");
  await ready("battle");
  for (const [link, route, origin] of [
    [".unity-menu-nav button:nth-child(2)", "store", "[data-motion-flight=collection-ice] .collection-morph-shell"],
    [".pass-shortcuts button:first-child", "passes", "[data-motion-flight=paths][data-motion-collection=ice]"],
  ]) {
    await touch(".unity-pause-button");
    await ready("pause");
    await touch(".pause-modal .lab-quiet");
    await ready("menu");
    await touch(link);
    await ready(route);
    await touch(".section-screen-header .back-button");
    await startDuringReturn(origin);
    await ready("battle");
  }
  for (const [width, height, phase] of [[568, 320, "waiting"], [568, 320, "error"], [320, 520, "error"]]) {
    await size(width, height);
    const search = await evaluate(`(() => {
      const wrapper = document.createElement("div");
      wrapper.style.cssText = "position:absolute;inset:0;z-index:1100;--safe-area-bottom:48px";
      wrapper.innerHTML = ${JSON.stringify(matchmakingMarkup(phase))};
      document.querySelector(".game-viewport").append(wrapper);
      try {
        const buttons = [...wrapper.querySelectorAll(".matchmaking-action")];
        const reachable = buttons.length === 2 && buttons.every(button => {
          const r = button.getBoundingClientRect();
          return r.bottom <= innerHeight - 48 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === button;
        });
        const ink = wrapper.querySelector(".matchmaking-token.is-o .matchmaking-mark-fill i");
        const drawing = ink.getAnimations()[0];
        if (drawing) drawing.currentTime = 325;
        const style = getComputedStyle(ink);
        const placed = wrapper.querySelector(".matchmaking-cell-mark");
        for (const animation of placed.getAnimations()) animation.currentTime = 0;
        const solid = getComputedStyle(placed).opacity === "1";
        const field = wrapper.querySelector(".matchmaking-animation").getBoundingClientRect();
        const contained = [...wrapper.querySelectorAll(".matchmaking-token")].every(token => {
          const r = token.getBoundingClientRect();
          return r.left >= field.left && r.right <= field.right;
        });
        return {reachable, contained, solid, visible: style.opacity === "1", drawing: style.clipPath.startsWith("polygon(")};
      } finally { wrapper.remove(); }
    })()`);
    assert.deepEqual(search, { reachable: true, contained: true, solid: true, visible: true, drawing: phase === "waiting" },
      phase + " at " + width + "x" + height);
  }
  console.log("Passed cold import, cancellation, input isolation, shared travel, early returns, scrolled exit, reduced motion, narrow menus and battle.");
} finally {
  socket?.close();
  chrome.kill();
  await exited;
  await server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
}
