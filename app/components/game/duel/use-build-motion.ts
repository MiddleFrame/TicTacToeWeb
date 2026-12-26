import { useCallback, useLayoutEffect, useRef } from "react";

function cards(tray: HTMLElement) {
  return Array.from(tray.querySelectorAll<HTMLElement>("[data-trick]"));
}

function motionAllowed() {
  return !document.hidden && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function exchange(tray: HTMLElement, previous: Map<string, DOMRect>) {
  const running = new Set<Animation>();
  const row = cards(tray);
  for (const card of row) {
    if (!previous.has(card.dataset.trick!)) continue;
    for (const animation of card.getAnimations()) {
      if ("animationName" in animation && animation.animationName === "lab-deal") animation.cancel();
    }
  }
  const positions = row.map(card => card.getBoundingClientRect());
  const left = Math.min(...positions.map(box => box.left));
  const right = Math.max(...positions.map(box => box.right));
  row.forEach((card, i) => {
    const from = previous.get(card.dataset.trick!);
    const to = positions[i];
    if (!from || !to.width || !from.width) return;
    const dx = (from.left + from.right - to.left - to.right) / 2;
    const dy = (from.top + from.bottom - to.top - to.bottom) / 2;
    if (Math.hypot(dx, dy) < 1) return;
    const arc = Math.abs(dy) > to.height ? Math.sign(dy) : 0;
    const radius = to.width * .78;
    const midpoint = (from.left + to.left) / 2;
    const center = Math.max(left + radius, Math.min(right - to.width - radius, midpoint));
    const x = arc ? center - to.left + arc * radius : dx / 2;
    const y = dy / 2 - (arc ? dx * .22 : 0);
    const animation = card.animate([
      { translate: dx + "px " + dy + "px", scale: String(from.width / to.width) },
      { translate: x + "px " + y + "px", rotate: arc * 7 + "deg", offset: .48 },
      { translate: "0px 0px", scale: "1" },
    ], { duration: arc ? 430 : 260, delay: (arc < 0 ? 35 : 0) + (i % 5) * 14, easing: "cubic-bezier(.36,.06,.24,1)", fill: "backwards" });
    running.add(animation);
    animation.onfinish = animation.oncancel = () => running.delete(animation);
  });
  return () => running.forEach(animation => animation.cancel());
}

export function useBuildMotion(page: string, edits: object) {
  const mounted = useRef<HTMLDivElement | null>(null);
  const previous = useRef<Map<string, DOMRect> | null>(null);
  const capture = useCallback(() => {
    const tray = mounted.current;
    previous.current = tray && motionAllowed() ? new Map(cards(tray).map(card => [card.dataset.trick!, card.getBoundingClientRect()])) : null;
  }, []);
  const tray = useCallback((node: HTMLDivElement | null) => {
    if (!node) capture();
    mounted.current = node;
  }, [capture]);
  useLayoutEffect(() => {
    const snapshot = previous.current;
    previous.current = null;
    if (mounted.current && snapshot && motionAllowed()) return exchange(mounted.current, snapshot);
  }, [page, edits]);
  return { tray, capture };
}
