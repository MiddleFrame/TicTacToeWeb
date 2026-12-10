type WindowExit = {
  name: string;
  source: HTMLElement;
  layer: HTMLElement;
  anchors: Map<string, DOMRect>;
  held: boolean;
  depart: () => void;
  remove: () => void;
};

const exits = new Set<WindowExit>();
const refs = new Map<string, (node: HTMLElement | null) => void | (() => void)>();
const sharedRoutes: Record<string, readonly string[]> = {
  "menu:collection": ["deck-art"],
  "collection:menu": ["deck-art"],
  "menu:passes": ["paths"],
  "passes:menu": ["paths"],
  "menu:store": ["coins"],
  "store:menu": ["coins"],
};

const inputOwners = new WeakMap<HTMLElement, number>();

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

function handoff(node: HTMLElement, name: string, outgoing: WindowExit[]) {
  for (const exit of [...outgoing].reverse()) {
    const keys = sharedRoutes[exit.name + ":" + name];
    if (!keys || exit.source.isConnected) continue;
    const animations: Animation[] = [];
    for (const target of sharedElements(node)) {
      const key = target.dataset.motionAnchor!;
      const from = exit.anchors.get(key);
      if (!from || !keys.includes(key)) continue;
      const to = target.getBoundingClientRect();
      if (!to.width || !to.height || !from.width || !from.height) continue;
      const duplicate = exit.layer.querySelector<HTMLElement>(`[data-motion-anchor="${key}"]`);
      if (duplicate) duplicate.style.visibility = "hidden";
      exit.layer.dataset.motionHandoff = "";
      const flight = target.cloneNode(true) as HTMLElement;
      flight.inert = true;
      flight.setAttribute("aria-hidden", "true");
      flight.dataset.motionFlight = key;
      Object.assign(flight.style, { position: "fixed", left: to.x + "px", top: to.y + "px",
        width: to.width + "px", height: to.height + "px", margin: "0", transformOrigin: "0 0", pointerEvents: "none", zIndex: "1003" });
      node.closest(".game-viewport")?.append(flight);
      const duration = 390;
      const travel = flight.animate([
        { transform: `translate(${from.x - to.x}px,${from.y - to.y}px) scale(${from.width / to.width},${from.height / to.height})` },
        { transform: "none" },
      ], { duration, easing: "cubic-bezier(.22,.78,.2,1)" });
      const hide = target.animate([{ visibility: "hidden" }, { visibility: "hidden" }], duration);
      void travel.finished.then(() => flight.remove(), () => flight.remove());
      animations.push(travel, hide);
    }
    return animations;
  }
  return [];
}

function leave(node: HTMLElement, name: string) {
  const stage = node.closest<HTMLElement>(".game-viewport");
  if (!stage || reduced() || !node.isConnected) return;
  if (name === "loading" && Array.from(exits).some((exit) => exit.layer.parentElement === stage && exit.layer.hasAttribute("data-motion-hold"))) return;
  if (Array.from(exits).some((exit) => exit.source !== node && exit.source.contains(node))) return;
  const box = node.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const layer = node.cloneNode(true) as HTMLElement;
  layer.inert = true;
  layer.setAttribute("aria-hidden", "true");
  const sourceNodes = [node, ...node.querySelectorAll<HTMLElement>("*")];
  const copyNodes = [layer, ...layer.querySelectorAll<HTMLElement>("*")];
  const scrolled = sourceNodes.flatMap((source, index) => source.scrollLeft || source.scrollTop
    ? [{ copy: copyNodes[index], x: source.scrollLeft, y: source.scrollTop }] : []);
  layer.querySelectorAll("iframe, video, audio, object, embed, script, [data-motion-ghost]").forEach((el) => el.remove());
  for (const el of copyNodes) el.removeAttribute("id");
  const anchors = new Map(sharedElements(node).map((el) => [el.dataset.motionAnchor!, el.getBoundingClientRect()]));
  Object.assign(layer.style, { position: "fixed", inset: "auto", left: box.x + "px", top: box.y + "px",
    width: box.width + "px", height: box.height + "px", minHeight: "0", margin: "0", pointerEvents: "none" });
  delete layer.dataset.motionEnter;
  layer.dataset.motionGhost = name;
  let timer: number;
  let releaseInput: (() => void) | undefined;
  const exit: WindowExit = { name, source: node, layer, anchors, held: false, depart() {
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
    if (!stage.isConnected || (node.isConnected && node.dataset.motionWindow === name)) { exit.remove(); return; }
    releaseInput = holdInput(stage);
    stage.append(layer);
    for (const { copy, x, y } of scrolled) copy.scrollTo(x, y);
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
          node.dataset.motionPaired = "";
          if (name !== "loading") {
            for (const exit of outgoing) if (exit.held) exit.depart();
          }
        }
        animations = handoff(node, name, outgoing);
        node.dataset.motionEnter = name;
        timer = window.setTimeout(() => { delete node.dataset.motionEnter; delete node.dataset.motionPaired; }, 1100);
      });
      return () => {
        active = false;
        window.clearTimeout(timer);
        animations.forEach((animation) => animation.cancel());
        leave(node, name);
        delete node.dataset.motionPaired;
        delete node.dataset.motionEnter;
      };
    };
    refs.set(name, ref);
  }
  return { ref, "data-motion-window": name };
}
