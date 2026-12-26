import { useEffect, useState, type CSSProperties } from "react";
import { battlePresets, cardCollection, cardsInCollection, collectionId, isDeck, type BuildChange } from "../../../game/duel/catalog";
import type { Deck, Trick } from "../../../game/duel/cards";
import { inBuild } from "../../../game/duel/combos";
import { featuredCombo } from "../../../game/duel/starter-ideas";
import type { Seat } from "../../../game/duel/presets";
import type { useElementProgression } from "../hooks/useElementProgression";
import { BackIcon } from "../Primitives";
import { Image } from "../Image";
import { motionWindow } from "../window-motion";
import { splitDefaults } from "./Duel";
import { BuildSheet, BuildWarning } from "./BuildSheet";
import { ComboTrial, type Trial } from "./ComboTrial";
import { DeckChoice } from "./dialogs";
import { useDuelUI } from "./presentation";

type Props = {
  progression: ReturnType<typeof useElementProgression>;
  focus: Trick | null;
  onArchive?: () => void;
  back?: () => void;
  origin?: string;
};

export function Lineup({ progression, focus, onArchive, back, origin }: Props) {
  const { en, onMenu, playSfx, deckName, name } = useDuelUI();
  const { battle, busy, error, saveBuild } = progression;
  const { lineup, owned } = battle;
  const id = focus && cardCollection(focus);
  const [changes, select] = useState<Partial<Record<Seat, Deck>>>(() => isDeck(id) ? { x: id } : {});
  const seats = { x: changes.x ?? lineup.x, o: changes.o ?? lineup.o };
  const [editing, edit] = useState<{ seat: Seat; deck: Deck } | null>(focus ? { seat: "x", deck: seats.x } : null);
  const [trial, practice] = useState<Trial | null>(null);
  const draft = { ...splitDefaults, ...lineup, ...seats };
  const x = seats.x !== lineup.x;
  const o = seats.o !== lineup.o;
  const leave = back ?? onMenu;
  const title = back ? en ? "Next match" : "Следующий матч" : en ? "Deck" : "Колода";
  useEffect(() => {
    if (!back || editing || trial) return;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") back(); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [back, editing, trial]);

  function pick(seat: Seat, deck: Deck) {
    select((current) => ({ ...current, [seat]: deck === lineup[seat] ? undefined : deck }));
  }

  function choice(seat: Seat): BuildChange {
    return { seat, deck: seats[seat] };
  }

  function apply() {
    if ((!x && !o) || saveBuild(x && o ? [choice("x"), choice("o")] : choice(x ? "x" : "o"))) leave?.();
  }

  function close(saved: boolean) {
    if (editing && saved) select((current) => ({ ...current, [editing.seat]: undefined }));
    edit(null);
  }

  const cards = cardsInCollection(collectionId(seats.x));
  const open = cards.filter((kind) => owned.includes(kind)).length;
  const { choices, index } = battlePresets(battle, "x", seats.x);
  const build = choices[index];
  const combo = featuredCombo(seats.x, build);
  const playable = combo && inBuild(combo, build);
  return <div role={back ? "dialog" : undefined} aria-modal={back ? true : undefined}
    aria-label={back ? title : undefined} className={back ? "match-lineup" : undefined}>
    <main {...motionWindow("lineup")} className="duel-home" inert={!!editing || !!trial}
      onClickCapture={() => playSfx?.("click", .38)} data-rematch={back ? "" : undefined}
      style={{ "--deck-origin": origin } as CSSProperties}>
      <div className="duel-setup">
        <header>
          <button className="back-button" onClick={leave} aria-label={en ? "Back" : "Назад"}><BackIcon /></button>
          <h1>{title}</h1>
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
          {playable && <button className="duel-try" onClick={() => practice({ deck: seats.x, build, combo })}>
            {en ? "Try" : "Попробовать"} · {combo.solution.map(m => name(m.card)).join(" → ")}
          </button>}
          {(!back || !playable) && <span>{en ? "Base cards fit every deck. In multiplayer you use your own deck as X or O."
            : "Карты Основы подходят любой стихии. В сети вы играете своей колодой и за X, и за O."}</span>}
        </div>
        <footer>
          {!editing && error && <BuildWarning />}
          <button className="primary-button" disabled={busy} onClick={apply}>
            {x || o ? en ? "Save" : "Сохранить" : en ? "Done" : "Готово"}
          </button>
          {onArchive && <button className="lab-quiet" onClick={onArchive}>{en ? "Original cards" : "Архив прежних карт"}</button>}
        </footer>
      </div>
    </main>
    {editing && <BuildSheet {...editing} progression={progression} close={close}
      focus={editing.seat === "x" && focus && (id === "regular" || id === editing.deck) ? focus : undefined} />}
    {trial && <ComboTrial trial={trial} en={en} close={() => practice(null)} />}
  </div>;
}
