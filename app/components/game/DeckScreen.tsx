import { motionWindow } from "./window-motion";
import { CLASSIC_COLLECTIONS as COLLECTIONS } from "../../game/collections";
import { DeckLibraryControls } from "./DeckLibraryControls";
import type { useElementProgression } from "./hooks/useElementProgression";
import { useEffect, useRef, useState } from "react";
import { CARD_COUNTS, type CardKind } from "../../game/cards";
import { deckFilterForCard, deckKindsForFilter, type DeckCardFilter } from "../../game/card-filters";
import { useLocalization } from "../../game/localization";
import { DeckCardGrid } from "./DeckCardGrid";
import { DeckCardInspection, type CardInspectionOrigin } from "./DeckCardInspection";
import { Image } from "./Image";
import { BackIcon } from "./Primitives";

type DeckScreenProps = {
  progression: ReturnType<typeof useElementProgression>;
  selectedKinds: CardKind[];
  unlockedKinds: CardKind[];
  onBack: () => void;
  onToggle: (kind: CardKind) => void;
  onSave: () => void;
  focusKind?: CardKind | null;
};

export function DeckScreen({ progression, selectedKinds, unlockedKinds, onBack, onToggle, onSave, focusKind }: DeckScreenProps) {
  const { t, language } = useLocalization();
  const shellRef = useRef<HTMLElement | null>(null);
  const [filter, setFilter] = useState<DeckCardFilter>(() => focusKind ? deckFilterForCard(focusKind) : "all");
  const [inspection, setInspection] = useState<{ kind: CardKind; origin: CardInspectionOrigin } | null>(null);
  const cardCount = selectedKinds.reduce((total, kind) => total + CARD_COUNTS[kind], 0);
  const visibleKinds = deckKindsForFilter(filter);

  useEffect(() => {
    if (!focusKind) return;
    shellRef.current?.querySelector<HTMLElement>(`[data-card-kind="${focusKind}"]`)
      ?.scrollIntoView({ block: "center" });
  }, [filter, focusKind]);

  return (
    <main {...motionWindow("collection")} className="collection-shell">
      <header className="collection-header deck-header">
        <button className="back-button" onClick={onBack} aria-label={language === "ru" ? "Вернуться к колоде" : "Back to deck"}><BackIcon /></button>
        <div>
          <span>{language === "ru" ? "Архив" : "Archive"}</span>
          <h1>{language === "ru" ? "Прежние карты" : "Original cards"}</h1>
        </div>
        <span className="deck-header-count"><Image data-motion-anchor="deck-art" src="/game/menu/deck.png" alt="" width="34" height="30" unoptimized /><strong>{selectedKinds.length}/16</strong></span>
      </header>
      <DeckLibraryControls key={progression.deckLibrary.activeId} progression={progression} selectedKinds={selectedKinds} />
      <p className="collection-lead">
        {language === "ru" ? "Ваши прежние карты и колоды сохранены. Изменения в архиве не влияют на матчи." : "Your original cards and decks are preserved. Edits here do not affect matches."}
      </p>
      <nav className="deck-filters" aria-label={t("deckFilters")}>
        {(["all", ...COLLECTIONS.map((collection) => collection.id)] as DeckCardFilter[]).map((value) => (
          <button
            className={filter === value ? "active" : ""}
            key={value}
            onClick={() => setFilter(value)}
            aria-pressed={filter === value}
          >
            {value === "all" ? t("allCards") : COLLECTIONS.find((collection) => collection.id === value)!.name[language]}
          </button>
        ))}
      </nav>
      <section ref={shellRef} className="deck-card-list" role="region" aria-label={t("allCards")} tabIndex={0}>
      <DeckCardGrid
        kinds={visibleKinds}
        onInspect={(kind, origin) => setInspection({ kind, origin })}
        onToggle={onToggle}
        selectedKinds={selectedKinds}
        unlockedKinds={unlockedKinds}
      />
      </section>
      <footer className="collection-footer">
        <span>{t("deckCopies")}: {cardCount}</span>
        <button className="primary-button" disabled={progression.busy} onClick={onSave}>{language === "ru" ? "Сохранить в архиве" : "Save in archive"}</button>
      </footer>
      {inspection && (
        <DeckCardInspection
          kind={inspection.kind}
          onClose={() => setInspection(null)}
          origin={inspection.origin}
        />
      )}
    </main>
  );
}
