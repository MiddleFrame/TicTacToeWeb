import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { CARD_DEFINITIONS, type CardKind } from "../../game/cards";
import { useLocalization } from "../../game/localization";
import { CardMechanicHints } from "./CardMechanicHints";

export type CardInspectionOrigin = {
  height: number;
  left: number;
  top: number;
  width: number;
};

type DeckCardInspectionProps = {
  kind: CardKind;
  onClose: () => void;
  origin: CardInspectionOrigin;
};

function originTransform(origin: CardInspectionOrigin, target: DOMRect) {
  const sourceX = origin.left + origin.width / 2;
  const sourceY = origin.top + origin.height / 2;
  const targetX = target.left + target.width / 2;
  const targetY = target.top + target.height / 2;
  return `translate(${sourceX - targetX}px, ${sourceY - targetY}px) scale(${origin.width / target.width}, ${origin.height / target.height})`;
}

export function DeckCardInspection({ kind, onClose, origin }: DeckCardInspectionProps) {
  const { card } = useLocalization();
  const closingRef = useRef(false);
  const shadeRef = useRef<HTMLDivElement | null>(null);
  const sourceRef = useRef<HTMLElement | null>(null);
  const motion = useRef<Animation[]>([]);
  const cardRef = useRef<HTMLElement | null>(null);
  const definition = CARD_DEFINITIONS[kind];
  const localized = card(kind);

  useLayoutEffect(() => {
    const inspectedCard = cardRef.current;
    const shade = shadeRef.current;
    if (!inspectedCard || !shade || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const source = inspectedCard.closest(".collection-shell")?.querySelector<HTMLElement>(`[data-card-kind="${CSS.escape(kind)}"]`);
    sourceRef.current = source ?? null;
    if (source) source.dataset.inspecting = "";
    const transform = originTransform(origin, inspectedCard.getBoundingClientRect());
    motion.current = [
      inspectedCard.animate([{ transform }, { transform: "none" }],
        { duration: 520, easing: "cubic-bezier(.22,.64,.19,1)", fill: "backwards" }),
      shade.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: "ease", fill: "backwards" }),
    ];
    return () => {
      motion.current.forEach(animation => animation.cancel());
      motion.current = [];
      if (source) delete source.dataset.inspecting;
      sourceRef.current = null;
    };
  }, [kind, origin]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const close = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    const inspectedCard = cardRef.current;
    const shade = shadeRef.current;
    if (!inspectedCard || !shade || !motion.current.length || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onClose();
      return;
    }
    const start = getComputedStyle(inspectedCard).transform;
    const opacity = getComputedStyle(shade).opacity;
    motion.current.forEach(animation => animation.cancel());
    const destination = sourceRef.current?.getBoundingClientRect();
    const transform = originTransform(destination?.width ? destination : origin, inspectedCard.getBoundingClientRect());
    const returning = inspectedCard.animate([{ transform: start }, { transform }],
      { duration: 430, easing: "cubic-bezier(.4,.04,.22,1)", fill: "both" });
    motion.current = [returning, shade.animate([{ opacity }, { opacity: 0 }], { duration: 430, easing: "ease-in", fill: "both" })];
    const hints = inspectedCard.parentElement?.querySelector(".deck-inspection-hints");
    if (hints) {
      const clip = getComputedStyle(hints).clipPath;
      motion.current.push(hints.animate([{ clipPath: clip === "none" ? "inset(-12px)" : clip }, { clipPath: "inset(100% 0 0)" }],
        { duration: 175, easing: "ease-in", fill: "both" }));
    }
    const finish = () => { if (motion.current.includes(returning)) onClose(); };
    void returning.finished.then(finish, finish);
  }, [onClose, origin]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [close]);

  return (
    <div
      className="deck-inspection-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      role="presentation"
    >
      <div className="deck-inspection-shade" aria-hidden="true" ref={shadeRef} />
      <section className="deck-inspection-content" role="dialog" aria-modal="true" aria-label={localized.name}>
        <article className="deck-inspection-card" ref={cardRef}>
          <span className="deck-inspection-cost">{definition.cost}</span>
          <span className="deck-inspection-art" style={{ backgroundImage: `url("${definition.image[1]}")` }} aria-hidden="true" />
          <h2>{localized.name}</h2>
          <p>{localized.description}</p>
        </article>
        <CardMechanicHints className="deck-inspection-hints" kind={kind} visible />
      </section>
    </div>
  );
}
