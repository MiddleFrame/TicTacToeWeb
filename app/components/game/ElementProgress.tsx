import { useEffect, useState, type CSSProperties } from "react";
import { collectionById, COLLECTIONS, type CollectionDefinition } from "../../game/collections";
import { hasRewards, pathXp, emptyPass, levelProgress, levelThreshold, passLevel, PASS_LEVELS, starterXp, type ElementPasses } from "../../game/element-progression";
import { useLocalization } from "../../game/localization";
import { progressionCopy } from "../../game/progression-copy";
import { Image } from "./Image";
import { Figure } from "./Primitives";
import "./duel/ink.css";

export function CollectionArt({ collection, size, className }: { collection: CollectionDefinition; size: number; className: string }) {
  if (collection.image) return <Image className={className} src={collection.image} alt="" width={size} height={size} unoptimized />;
  return <span className={className + " path-mark mark-" + collection.id} aria-hidden="true">
    <Figure player={1} className={"ink-" + collection.id} />
    <Figure player={2} className={"ink-" + collection.id} />
  </span>;
}

export function ElementProgress({ collectionId, xp, from = xp, compact = false, firstCard }: {
  collectionId: string; xp: number; from?: number; compact?: boolean; firstCard?: boolean;
}) {
  const { language } = useLocalization();
  const copy = progressionCopy[language];
  const [shown, setShown] = useState(from);
  useEffect(() => {
    if (from === xp) return;
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 950;
    const started = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const fraction = duration === 0 ? 1 : Math.min(1, (now - started) / duration);
      setShown(Math.round(from + (xp - from) * fraction));
      if (fraction < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [from, xp]);
  const bar = levelProgress(from === xp ? xp : shown, collectionId);
  const { level } = bar;
  const maximum = firstCard ? starterXp(collectionId) : levelThreshold(collectionId, PASS_LEVELS);
  const total = Math.min(maximum, bar.total);
  const percent = firstCard ? 100 * total / maximum : bar.percent;
  const label = firstCard ? language === "en" ? "First card" : "Первая карта" : `${copy.level} ${level}`;
  const numbers = firstCard ? `${total} / ${maximum}` : level === PASS_LEVELS ? copy.maxLevel : `${bar.current} / ${bar.required}`;
  return (
    <div className={`element-progress${compact ? " element-progress-compact" : ""}`} style={{ "--element-color": collectionById(collectionId).color } as CSSProperties}>
      <div><strong>{compact ? `lvl ${level}` : firstCard ? label : `${label} / ${PASS_LEVELS}`}</strong>{!compact && <small>{numbers}</small>}</div>
      <div className="element-progress-track" role="progressbar" aria-label={`${collectionById(collectionId).name[language]}: ${label}`} aria-valuenow={total} aria-valuemin={0} aria-valuemax={maximum}>
        <span style={{ width: `${percent}%`, transition: from === xp ? undefined : "none" }} />
      </div>
    </div>
  );
}

export function PassShortcuts({ passes, onOpen, selectedId }: { passes: ElementPasses; onOpen: (id: string) => void; selectedId?: string }) {
  const { language } = useLocalization();
  const copy = progressionCopy[language];
  return (
    <nav data-motion-anchor="paths" className="pass-shortcuts" aria-label={copy.passes}>
      {COLLECTIONS.map((collection, order) => {
        const pass = passes[collection.id] ?? emptyPass();
        const ready = hasRewards(pass, collection.id);
        const label = `${collection.name[language]} · ${copy.level} ${passLevel(pathXp(pass), collection.id)}${ready ? `, ${copy.rewardReady}` : ""}`;
        return <button style={{ "--path-order": order, "--element-color": collection.color } as CSSProperties} data-motion-collection={collection.id} className={selectedId === collection.id ? "selected" : ""} key={collection.id} aria-label={label} aria-current={selectedId === collection.id ? "page" : undefined} title={label} onClick={() => onOpen(collection.id)}>
          <CollectionArt className="pass-shortcut-icon" collection={collection} size={32} />
          {ready && <span className="pass-shortcut-dot" aria-hidden="true" />}
          <ElementProgress collectionId={collection.id} xp={pathXp(pass)} compact />
        </button>;
      })}
    </nav>
  );
}
