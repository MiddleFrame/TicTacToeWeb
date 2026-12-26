import { useState } from "react";
import { battlePresets } from "../../../game/duel/catalog";
import type { Deck, Trick } from "../../../game/duel/cards";
import type { Presets, Seat } from "../../../game/duel/presets";
import type { useElementProgression } from "../hooks/useElementProgression";
import { DeckEditor } from "./deck-editor";
import { Sheet } from "./dialogs";
import { useDuelUI } from "./presentation";
import { ComboTrial, type Trial } from "./ComboTrial";

type Props = {
  seat: Seat;
  deck: Deck;
  focus?: Trick;
  progression: ReturnType<typeof useElementProgression>;
  nextMatch?: boolean;
  close: (saved: boolean) => void;
};

export function BuildWarning() {
  const { en } = useDuelUI();
  return <p role="alert">{en ? "Could not save your deck. Please retry." : "Не удалось сохранить колоду. Повторите попытку."}</p>;
}

export function BuildSheet({ seat, deck, focus, progression, nextMatch, close }: Props) {
  const { en, deckName, playSfx } = useDuelUI();
  const { battle, busy, error, saveBuild } = progression;
  const [dirty, mark] = useState(false);
  const [leaving, confirm] = useState(false);
  const [ideas, showIdeas] = useState(false);
  const [trial, practice] = useState<Trial | null>(null);
  const discard = () => close(false);
  function save(presets: Presets) {
    if (saveBuild({ seat, deck, presets })) close(true);
  }
  return <>
    <Sheet title={ideas ? (en ? "Ideas · " : "Идеи · ") + deckName(deck) : deckName(deck)} wide covered={!!trial}
      back={() => ideas ? showIdeas(false) : dirty ? confirm(!leaving) : discard()}
      onClick={() => playSfx?.("click", .38)}>
      {nextMatch && <small>{en ? "For your next match" : "Для следующего матча"}</small>}
      <DeckEditor deck={deck} chill="card" initial={battlePresets(battle, seat, deck)} owned={battle.owned} saving={busy}
        ideas={focus ? undefined : { open: ideas, show: showIdeas }}
        focus={focus} changed={() => mark(true)} exit={leaving ? { cancel: () => confirm(false), discard } : undefined}
        save={save} practice={practice} />
      {error && <BuildWarning />}
    </Sheet>
    {trial && <ComboTrial trial={trial} en={en} close={() => practice(null)} />}
  </>;
}
