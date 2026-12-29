export function showTime(
  root: Element | null, clock: { elapsed: number }, duration: number,
  names: RegExp, finish: () => void, tick?: (ms: number) => void,
) {
  const effects = (root?.getAnimations({ subtree: true }) ?? [])
    .filter((item): item is CSSAnimation => item instanceof CSSAnimation && names.test(item.animationName));
  for (const effect of effects) {
    effect.pause();
    effect.currentTime = clock.elapsed;
  }
  let live = true;
  let previous = performance.now();
  let frame = requestAnimationFrame(update);
  function update(now: number) {
    if (!live) return;
    clock.elapsed += Math.min(50, Math.max(0, now - previous));
    previous = Math.max(previous, now);
    for (const effect of effects) effect.currentTime = clock.elapsed;
    tick?.(clock.elapsed);
    if (clock.elapsed < duration) frame = requestAnimationFrame(update);
    else {
      live = false;
      finish();
    }
  }
  return () => {
    if (!live) return;
    live = false;
    cancelAnimationFrame(frame);
  };
}
