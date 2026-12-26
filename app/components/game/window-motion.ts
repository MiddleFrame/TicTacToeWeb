import { collectionShapes, morphCollections, moveShortcuts } from "./collection-morph.ts";

type WindowExit = {
  name: string;
  stage: HTMLElement;
  source: HTMLElement;
  layer: HTMLElement;
  anchors: Map<string, { box: DOMRect; filter: string; moving: boolean }>;
  collections: ReturnType<typeof collectionShapes>;
  held: boolean;
  depart: () => void;
  remove: () => void;
};

const exits = new Set<WindowExit>();
const refs = new Map<string, (node: HTMLElement | null) => void | (() => void)>();
const sharedRoutes: Record<string, readonly string[]> = {
  "world-loading:menu": ["plus-logo"],
  "world-loading:rogue-menu": ["rogue-x", "rogue-o"],
  "result:battle": ["duel-card-0", "duel-card-1", "duel-card-2"],
  "choice:battle": ["trial-card"],
  "battle:choice": ["trial-card"],
  "menu:lineup": ["deck-art"],
  "lineup:menu": ["deck-art"],
  "league:menu": ["rank-medal"],
  "menu:league": ["rank-medal"],
  "season:menu": ["rank-medal"],
  "menu:season": ["rank-medal"],
  "league:season": ["rank-back", "rank-medal"],
  "season:league": ["rank-back", "rank-medal"],
  "lineup:collection": ["deck-art"],
  "collection:lineup": ["deck-art"],
  "menu:passes": ["paths"],
  "passes:menu": ["paths"],
  "menu:store": ["coins"],
  "store:menu": ["coins"],
};

const inputOwners = new WeakMap<HTMLElement, number>();
const flights = new WeakMap<HTMLElement, HTMLElement>();

function holdInput(stage: HTMLElement) {
  const count = inputOwners.get(stage) ?? 0;
  if (!count && stage.inert) return;
  inputOwners.set(stage, count + 1);
  stage.inert = true;
  let released = false;
  function release() {
    if (released) return;
    released = true;
    const remaining = (inputOwners.get(stage) ?? 1) - 1;
    if (remaining) inputOwners.set(stage, remaining);
    else {
      inputOwners.delete(stage);
      stage.inert = false;
    }
  }
  return release;
}

function reduced() {
  return document.visibilityState === "hidden" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function sharedElements(node: HTMLElement) {
  return Array.from(node.querySelectorAll<HTMLElement>("[data-motion-anchor]"));
}

function measureAnchor(element: HTMLElement) {
  const visible = flights.get(element) ?? element;
  return { box: visible.getBoundingClientRect(), filter: getComputedStyle(visible).filter, moving: visible !== element };
}

function capturePlayback(sources: Element[], copies: Element[]) {
  const positions = new Map<Element, Map<string, CSSNumberish>>();
  for (const animation of sources[0].getAnimations({ subtree: true })) {
    if (!(animation instanceof CSSAnimation) || !(animation.effect instanceof KeyframeEffect)) continue;
    const target = animation.effect.target;
    if (!target || animation.currentTime === null) continue;
    const copy = copies[sources.indexOf(target)];
    if (!(copy instanceof HTMLElement)) continue;
    if (["lift-sticker", "tab-in", "ink-line", "ink-down", "path-card-in"].includes(animation.animationName)) {
      const style = getComputedStyle(target);
      copy.style.translate = style.translate;
      copy.style.rotate = style.rotate;
      if (style.clipPath !== "none") {
        copy.style.clipPath = style.clipPath;
        copy.style.setProperty("--exit-clip", style.clipPath);
      }
    }
    const times = positions.get(copy) ?? new Map<string, CSSNumberish>();
    times.set(animation.animationName, animation.currentTime);
    positions.set(copy, times);
  }
  return () => {
    if (!positions.size) return;
    for (const animation of copies[0].getAnimations({ subtree: true })) {
      if (!(animation instanceof CSSAnimation) || !(animation.effect instanceof KeyframeEffect)) continue;
      const target = animation.effect.target;
      const time = target && positions.get(target)?.get(animation.animationName);
      if (time == null) continue;
      animation.pause();
      animation.currentTime = time;
    }
  };
}

function handoff(node: HTMLElement, name: string, outgoing: WindowExit[]) {
  for (const exit of [...outgoing].reverse()) {
    const keys = sharedRoutes[exit.name + ":" + name];
    if (!keys || exit.source.isConnected) continue;
    const stage = exit.stage;
    const storeRoute = (name === "menu" && exit.name === "store") || (name === "store" && exit.name === "menu");
    const animations = storeRoute ? morphCollections(stage, exit.collections, exit.layer, node, name === "store") : [];
    if (animations.length) {
      node.dataset.collectionMorph = "";
      exit.layer.querySelectorAll('[data-motion-remnant^="collection-"]').forEach((el) => el.remove());
    }
    if (name === "menu" && exit.name === "lineup") node.dataset.deckReturn = "";

    for (const target of sharedElements(node)) {
      const key = target.dataset.motionAnchor!;
      const anchor = exit.anchors.get(key);
      if (!anchor || !keys.includes(key)) continue;
      const from = anchor.box;
      const dealt = key.startsWith("duel-card-") || key === "trial-card";
      if (dealt) target.dataset.motionDealt = "";
      const to = target.getBoundingClientRect();
      if (!to.width || !to.height || !from.width || !from.height) continue;
      exit.layer.querySelector(`[data-motion-remnant="${key}"]`)?.remove();
      const duplicate = exit.layer.querySelector<HTMLElement>(`[data-motion-anchor="${key}"]`);
      if (duplicate) duplicate.style.visibility = "hidden";
      if (key === "paths") {
        animations.push(...moveShortcuts(exit.collections, target));
        continue;
      }
      const flight = target.cloneNode(true) as HTMLElement;
      flight.inert = true;
      flight.setAttribute("aria-hidden", "true");
      flight.dataset.motionFlight = key;
      if (dealt) {
        flight.querySelector("[hidden]")?.remove();
        if (target.closest(".opponent-turn")) flight.classList.add("opponent-turn");
      }
      Object.assign(flight.style, { position: "fixed", left: to.x + "px", top: to.y + "px",
        width: to.width + "px", height: to.height + "px", margin: "0", padding: getComputedStyle(target).padding,
        transformOrigin: "0 0", pointerEvents: "none", zIndex: "1003" });
      stage.append(flight);
      flights.set(target, flight);
      const duration = 390;
      const delay = anchor.moving ? 0 : key === "deck-art" ? (name === "menu" ? 600 : 340)
        : dealt ? Number(target.style.getPropertyValue("--fan-index")) * 45 : key === "rogue-o" ? 65 : 0;
      const travel = flight.animate([
        { filter: anchor.filter, transform: `translate(${from.x - to.x}px,${from.y - to.y}px) scale(${from.width / to.width},${from.height / to.height})` },
        { filter: getComputedStyle(target).filter, transform: "none" },
      ], { duration, delay, fill: "backwards", easing: "cubic-bezier(.4,.04,.22,1)" });
      const hide = target.animate([{ visibility: "hidden" }, { visibility: "hidden" }], duration + delay);
      const cancel = () => { travel.cancel(); hide.cancel(); };
      const cleanup = () => {
        window.removeEventListener("resize", cancel);
        if (flights.get(target) === flight) flights.delete(target);
        flight.remove();
      };
      window.addEventListener("resize", cancel);
      void travel.finished.then(cleanup, cleanup);
      animations.push(travel, hide);
    }
    return animations;
  }
  return [];
}

function motionNodes(root: HTMLElement) {
  return [root, ...root.querySelectorAll<HTMLElement>(":not([data-motion-static] *)")];
}

function captureTravel(animations: Animation[], sources: HTMLElement[], copies: HTMLElement[]) {
  for (const animation of animations) {
    if (animation.playState !== "running" && animation.playState !== "paused") continue;
    const effect = animation.effect;
    if (!(effect instanceof KeyframeEffect) || !(effect.target instanceof HTMLElement)) continue;
    const target = effect.target;
    let copy = copies[sources.indexOf(target)];
    if (!copy) {
      const flight = target.closest<HTMLElement>("[data-motion-flight]");
      if (!flight) continue;
      const mask = document.createElement("div");
      mask.dataset.motionRemnant = flight.dataset.motionFlight;
      const frozen = flight.cloneNode(true) as HTMLElement;
      frozen.removeAttribute("data-motion-anchor");
      mask.append(frozen);
      copies[0].append(mask);
      sources.push(...motionNodes(flight));
      copies.push(...motionNodes(frozen));
      copy = copies[sources.indexOf(target)];
    }
    const style = getComputedStyle(target);
    for (const key of Object.keys(effect.getKeyframes()[0])) {
      if (key !== "offset" && key in style) Reflect.set(copy.style, key, Reflect.get(style, key));
    }
  }
}

function leave(node: HTMLElement, name: string, animations: Animation[]) {
  const stage = node.closest<HTMLElement>(".game-viewport");
  if (!stage || reduced() || !node.isConnected) return;
  if (name === "loading" && Array.from(exits).some((exit) => exit.layer.parentElement === stage && exit.layer.hasAttribute("data-motion-hold"))) return;
  if (Array.from(exits).some((exit) => exit.source !== node && exit.source.contains(node))) return;
  const box = node.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const layer = node.cloneNode(true) as HTMLElement;
  layer.inert = true;
  layer.setAttribute("aria-hidden", "true");
  const sourceNodes = motionNodes(node);
  const copyNodes = motionNodes(layer);
  const restorePlayback = capturePlayback(sourceNodes, copyNodes);
  const scrolled = sourceNodes.flatMap((source, index) => {
    if (source.hasAttribute("data-motion-static")) return [];
    const { scrollLeft: x, scrollTop: y } = source;
    return x || y ? [{ copy: copyNodes[index], x, y }] : [];
  });
  captureTravel(animations, sourceNodes, copyNodes);
  layer.querySelectorAll("iframe, video, audio, object, embed, script, [data-motion-ghost]").forEach((el) => el.remove());
  for (const el of [layer, ...layer.querySelectorAll("[id], [data-motion-enter], [data-motion-flight]")]) {
    el.removeAttribute("id");
    el.removeAttribute("data-motion-enter");
    el.removeAttribute("data-motion-flight");
  }
  const collections = name === "menu" || name === "store" || name === "passes" ? collectionShapes(node) : new Map();
  const anchors = new Map(sharedElements(node).map((el) => [el.dataset.motionAnchor!, measureAnchor(el)]));
  Object.assign(layer.style, { position: "fixed", inset: "auto", left: box.x + "px", top: box.y + "px",
    width: box.width + "px", height: box.height + "px", minHeight: "0", margin: "0", pointerEvents: "none" });
  layer.dataset.motionGhost = name;
  let timer: number;
  let releaseInput: (() => void) | undefined;
  const exit: WindowExit = { name, stage, source: node, layer, anchors, collections, held: false, depart() {
    window.clearTimeout(timer);
    exit.held = false;
    delete layer.dataset.motionHold;
    timer = window.setTimeout(exit.remove, 370);
  }, remove() {
    window.clearTimeout(timer);
    layer.remove();
    releaseInput?.();
    exits.delete(exit);
  } };
  exits.add(exit);
  queueMicrotask(() => {
    if (!exits.has(exit)) return;
    const covered = name !== "world-loading" && Array.from(exits).some((other) => other.stage === stage && other.name === "world-loading");
    if (covered || !stage.isConnected || (node.isConnected && node.dataset.motionWindow === name)) { exit.remove(); return; }
    releaseInput = holdInput(stage);
    stage.append(layer);
    for (const { copy, x, y } of scrolled) copy.scrollTo(x, y);
    restorePlayback();
    if (stage.querySelector('[data-motion-window="loading"]:not([data-motion-ghost])')) {
      layer.dataset.motionHold = "";
      exit.held = true;
      timer = window.setTimeout(exit.depart, 450);
    } else {
      exit.depart();
    }
  });
}

export function motionWindow(name: string) {
  let ref = refs.get(name);
  if (!ref) {
    ref = (node) => {
      if (!node) return;
      let active = true;
      let animations: Animation[] = [];
      let timer: number;
      queueMicrotask(() => {
        if (!active || !node.isConnected || reduced()) return;
        const stage = node.closest<HTMLElement>(".game-viewport");
        const outgoing = Array.from(exits).filter((exit) => stage && exit.layer.parentElement === stage);
        if (stage && outgoing.length) {
          node.dataset.motionPaired = outgoing[outgoing.length - 1].name;
          if (name !== "loading") {
            for (const exit of outgoing) if (exit.held) exit.depart();
          }
        }
        animations = handoff(node, name, outgoing);
        node.dataset.motionEnter = name;
        timer = window.setTimeout(() => {
          delete node.dataset.motionEnter;
          delete node.dataset.motionPaired;
          delete node.dataset.deckReturn;
          delete node.dataset.collectionMorph;
        }, name === "menu" ? 1350 : 1100);
      });
      return () => {
        active = false;
        window.clearTimeout(timer);
        leave(node, name, animations);
        animations.forEach((animation) => animation.cancel());
        delete node.dataset.motionPaired;
        delete node.dataset.deckReturn;
        delete node.dataset.collectionMorph;
        delete node.dataset.motionEnter;
      };
    };
    refs.set(name, ref);
  }
  return { ref, "data-motion-window": name };
}
