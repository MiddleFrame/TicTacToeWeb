import { useState } from "react";
import { battlePresets, cardCollection, cardsInCollection, collectionId, isDeck, type BuildChange } from "../../../game/duel/catalog";
import type { Deck, Trick } from "../../../game/duel/cards";
import type { Presets, Seat } from "../../../game/duel/presets";
import type { useElementProgression } from "../hooks/useElementProgression";
import { BackIcon } from "../Primitives";
import { Image } from "../Image";
import { motionWindow } from "../window-motion";
import { splitDefaults } from "./Duel";
import { DeckEditor } from "./deck-editor";
import { DeckChoice, Sheet } from "./dialogs";
import { useDuelUI } from "./presentation";

type Props = {
  progression: ReturnType<typeof useElementProgression>;
  focus: Trick | null;
  onArchive: () => void;
};

export function Lineup({ progression, focus, onArchive }: Props) {
  const { en, onMenu, playSfx, deckName } = useDuelUI();
  const { battle, busy, error, saveBuild } = progression;
  const { lineup, owned } = battle;
  const id = focus && cardCollection(focus);
  const [changes, select] = useState<Partial<Record<Seat, Deck>>>(() => isDeck(id) ? { x: id } : {});
  const seats = { x: changes.x ?? lineup.x, o: changes.o ?? lineup.o };
  const [editing, edit] = useState<{ seat: Seat; deck: Deck } | null>(focus ? { seat: "x", deck: seats.x } : null);
  const [dirty, mark] = useState(false);
  const [leaving, confirm] = useState(false);
  const draft = { ...splitDefaults, ...lineup, ...seats };
  const x = seats.x !== lineup.x;
  const o = seats.o !== lineup.o;

  function pick(seat: Seat, deck: Deck) {
    select((current) => ({ ...current, [seat]: deck === lineup[seat] ? undefined : deck }));
  }

  function choice(seat: Seat): BuildChange {
    return { seat, deck: seats[seat] };
  }

  function apply() {
    if ((!x && !o) || saveBuild(x && o ? [choice("x"), choice("o")] : choice(x ? "x" : "o"))) onMenu?.();
  }

  function save(presets: Presets) {
    if (!editing || !saveBuild({ ...editing, presets })) return;
    select((current) => ({ ...current, [editing.seat]: undefined }));
    close();
  }

  function close() {
    confirm(false);
    mark(false);
    edit(null);
  }

  const warning = error && <p role="alert">{en ? "Could not save your deck. Please retry." : "Не удалось сохранить колоду. Повторите попытку."}</p>;
  const cards = cardsInCollection(collectionId(seats.x));
  const open = cards.filter((kind) => owned.includes(kind)).length;
  return <div onClickCapture={() => playSfx?.("click", .38)}>
    <main {...motionWindow("lineup")} className="duel-home" inert={!!editing}>
      <div className="duel-setup">
        <header>
          <button className="back-button" onClick={onMenu} aria-label={en ? "Back" : "Назад"}><BackIcon /></button>
          <h1>{en ? "Deck" : "Колода"}</h1>
          <Image data-motion-anchor="deck-art" src="/game/menu/deck.png" width="36" height="30" unoptimized alt="" />
          <p>{en ? "Five cards for each tier" : "По пять карт каждого уровня"}</p>
        </header>
        <div className="lab-pickers">
          {(["x", "o"] as const).map((seat) => <DeckChoice key={seat} seat={seat} options={draft}
            label={seat === "x" ? en ? "Your deck" : "Ваша колода" : en ? "Bot or friend" : "Бот или друг"}
            edit={() => edit({ seat, deck: seats[seat] })} select={(deck) => pick(seat, deck)} emblem />)}
        </div>
        <div className="duel-rounds">
          <strong>{deckName(seats.x)} · {open} / {cards.length}</strong>
          <span>{en ? "Base cards fit every deck. In multiplayer you use your own deck as X or O."
            : "Карты Основы подходят любой стихии. В сети вы играете своей колодой и за X, и за O."}</span>
        </div>
        <footer>
          {!editing && warning}
          <button className="primary-button" disabled={busy} onClick={apply}>
            {x || o ? en ? "Save" : "Сохранить" : en ? "Done" : "Готово"}
          </button>
          <button className="lab-quiet" onClick={onArchive}>{en ? "Original cards" : "Архив прежних карт"}</button>
        </footer>
      </div>
    </main>
    {editing && <Sheet title={deckName(editing.deck)} wide back={() => dirty ? confirm(!leaving) : close()}>
      <DeckEditor deck={editing.deck} chill="card" initial={battlePresets(battle, editing.seat, editing.deck)} owned={owned} saving={busy}
        focus={editing.seat === "x" && focus && (id === "regular" || id === editing.deck) ? focus : undefined}
        changed={() => mark(true)} exit={leaving ? { cancel: () => confirm(false), discard: close } : undefined}
        save={save} />
      {warning}
    </Sheet>}
  </div>;
}
