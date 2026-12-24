type CollectionShape = {
  node: HTMLElement;
  box: DOMRect;
  art: DOMRect;
  artFilter: string;
  track: DOMRect;
  label: DOMRect;
  borderColor: string;
  borderRadius: string;
  borderWidth: string;
  shadow: string;
  clip: string;
  moving: boolean;
  morph?: { position: number; easing: string };
};

const morphs = new WeakMap<HTMLElement, Animation>();
const morphDuration = 605;
const artSelector = ".pass-shortcut-icon, .banner-art";

function morphPosition(node: HTMLElement) {
  const animation = morphs.get(node);
  const timing = animation?.effect?.getTiming();
  if (!timing || typeof animation?.currentTime !== "number") return;
  const { delay = 0, direction, easing = "linear" } = timing;
  const elapsed = Math.min(1, Math.max(0, (animation.currentTime - delay) / morphDuration));
  return { position: direction === "reverse" ? 1 - elapsed : elapsed, easing };
}

function geometry(rect: DOMRect, x = 0, y = 0) {
  return { left: rect.left - x + "px", top: rect.top - y + "px", width: rect.width + "px", height: rect.height + "px" };
}

export function collectionShapes(root: HTMLElement) {
  const shapes = new Map<string, CollectionShape>();
  for (const node of root.querySelectorAll<HTMLElement>("[data-motion-collection]")) {
    const box = node.getBoundingClientRect();
    const art = node.querySelector<HTMLElement>(artSelector);
    const track = node.querySelector(".element-progress-track");
    const label = node.querySelector(".element-progress strong");
    if (!box.width || !box.height || !art || !track || !label) continue;
    const style = getComputedStyle(node);
    const list = node.closest(".collection-banners")?.getBoundingClientRect();
    const clip = list
      ? `inset(${list.top}px ${innerWidth - list.right}px ${innerHeight - list.bottom}px ${list.left}px)`
      : "inset(0px 0px 0px 0px)";
    shapes.set(node.dataset.motionCollection!, {
      node, box, art: art.getBoundingClientRect(), artFilter: getComputedStyle(art).filter, track: track.getBoundingClientRect(), label: label.getBoundingClientRect(),
      borderColor: style.borderColor, borderRadius: style.borderRadius, borderWidth: style.borderTopWidth, shadow: style.boxShadow, clip,
      moving: node.dataset.motionFlight === "paths", morph: morphPosition(node),
    });
  }
  return shapes;
}

export function moveShortcuts(outgoing: Map<string, CollectionShape>, destination: HTMLElement) {
  const animations: Animation[] = [];
  let order = 0;
  for (const [id, target] of collectionShapes(destination)) {
    const source = outgoing.get(id);
    if (!source) continue;
    const selected = source.node.classList.contains("selected") || target.node.classList.contains("selected");
    const delay = source.moving ? 0 : selected ? 120 : 210 + Math.min(order++, 5) * 31;
    const dx = source.box.left - target.box.left;
    const dy = source.box.top - target.box.top;
    const button = target.node;
    const wasInert = button.inert;
    button.inert = true;
    button.dataset.motionFlight = "paths";
    const travel = button.animate([
      { transform: `translate(${dx}px,${dy}px)`, borderColor: source.borderColor, boxShadow: source.shadow },
      { transform: "none", borderColor: target.borderColor, boxShadow: target.shadow },
    ], { duration: 390, delay, fill: "backwards", easing: "cubic-bezier(.4,.04,.22,1)" });
    const cancel = () => travel.cancel();
    const cleanup = () => {
      window.removeEventListener("resize", cancel);
      button.inert = wasInert;
      delete button.dataset.motionFlight;
    };
    window.addEventListener("resize", cancel);
    void travel.finished.then(cleanup, cleanup);
    animations.push(travel);
  }
  return animations;
}

function frame(shape: CollectionShape) {
  return { ...geometry(shape.box), borderColor: shape.borderColor, borderRadius: shape.borderRadius, borderWidth: shape.borderWidth };
}

function part(shape: CollectionShape, rect: DOMRect) {
  const border = parseFloat(shape.borderWidth);
  return geometry(rect, shape.box.left + border, shape.box.top + border);
}

function expand(start: Keyframe, end: Keyframe) {
  return [start, { left: end.left, width: end.width, offset: .84 }, end];
}

export function morphCollections(stage: HTMLElement, outgoing: Map<string, CollectionShape>, layer: HTMLElement,
  destination: HTMLElement, expanding: boolean) {
  const animations: Animation[] = [];
  const scrollList = destination.querySelector(".collection-banners");
  let order = 0;
  for (const [id, target] of collectionShapes(destination)) {
    const source = outgoing.get(id);
    if (!source) continue;
    const compact = expanding ? source : target;
    const banner = expanding ? target : source;
    const plane = document.createElement("div");
    plane.className = "collection-morph-plane";
    plane.dataset.motionFlight = "collection-" + id;
    plane.inert = true;
    plane.setAttribute("aria-hidden", "true");
    const shell = document.createElement("div");
    shell.className = "collection-morph-shell";
    shell.style.setProperty("--element-color", banner.node.style.getPropertyValue("--element-color"));
    const copy = banner.node.cloneNode(true) as HTMLElement;
    copy.removeAttribute("data-motion-collection");
    copy.classList.add("collection-morph-copy");
    Object.assign(copy.style, { width: banner.box.width + "px", height: banner.box.height + "px",
      left: "-" + banner.borderWidth, top: "-" + banner.borderWidth });
    const art = copy.querySelector(artSelector)!.cloneNode(true) as HTMLElement;
    if (art instanceof HTMLImageElement) art.loading = "eager";
    const track = copy.querySelector(".element-progress-track")!.cloneNode(true) as HTMLElement;
    const level = document.createElement("strong");
    level.textContent = compact.node.querySelector(".element-progress strong")!.textContent;
    Object.assign(level.style, part(compact, compact.label));
    shell.append(copy, art, track, level);
    plane.append(shell);
    stage.append(plane);
    const twin = layer.querySelector<HTMLElement>(`[data-motion-collection="${CSS.escape(id)}"]`);
    if (twin) twin.style.visibility = "hidden";
    const stagger = (expanding ? 95 : 0) + Math.min(order++, 6) * 45;
    const delay = source.morph ? -morphDuration * (expanding ? source.morph.position : 1 - source.morph.position) : stagger;
    const easing = source.morph?.easing ?? (expanding ? "cubic-bezier(.36,.03,.20,1)" : "cubic-bezier(.46,.02,.5,.94)");
    const timing: KeyframeAnimationOptions = { duration: morphDuration, delay, direction: expanding ? "normal" : "reverse", easing, fill: "both" };
    const wasInert = target.node.inert;
    target.node.inert = true;
    const travel = shell.animate(expand(frame(compact), frame(banner)), timing);
    morphs.set(target.node, travel);
    const local = [travel,
      plane.animate([{ clipPath: compact.clip }, { clipPath: banner.clip }], timing),
      art.animate(expand({ ...part(compact, compact.art), filter: compact.artFilter },
        { ...part(banner, banner.art), filter: banner.artFilter }), timing),
      track.animate(expand(part(compact, compact.track), part(banner, banner.track)), timing),
      level.animate([{ clipPath: "inset(0)" }, { clipPath: "inset(0 100% 0 0)", offset: .19 }, { clipPath: "inset(0 100% 0 0)" }], timing),
      copy.animate([{ clipPath: "inset(0 0 100%)" }, { clipPath: "inset(0 0 100%)", offset: .68 }, { clipPath: "inset(0)" }], timing),
      target.node.animate([{ opacity: 0 }, { opacity: 0 }], morphDuration + delay),
    ];
    const cancel = () => local.forEach(animation => animation.cancel());
    const cleanup = () => {
      if (morphs.get(target.node) === travel) morphs.delete(target.node);
      target.node.inert = wasInert;
      plane.remove();
      cancel();
      window.removeEventListener("resize", cancel);
      scrollList?.removeEventListener("scroll", cancel);
    };
    void travel.finished.then(cleanup, cleanup);
    window.addEventListener("resize", cancel);
    scrollList?.addEventListener("scroll", cancel);
    animations.push(...local);
  }
  return animations;
}
