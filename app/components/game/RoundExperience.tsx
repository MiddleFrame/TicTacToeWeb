import { collectionById } from "../../game/collections";
import { emptyPass, pathXp, starterXp } from "../../game/element-progression";
import { fullCollection, readyRewards } from "../../game/path-rewards";
import { loadout } from "../../game/duel/catalog";
import type { Deck, Trick } from "../../game/duel/cards";
import { groupOf } from "../../game/duel/builds";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PathChoice } from "./PathChoice";
import { useLocalization } from "../../game/localization";
import { progressionCopy } from "../../game/progression-copy";
import { ElementProgress } from "./ElementProgress";
import { BuildSheet } from "./duel/BuildSheet";
import { duelText } from "./duel/text";
import type { RoundProgressResult } from "./hooks/useRoundProgression";
import type { useElementProgression } from "./hooks/useElementProgression";

export type MatchRewards = { cards: Trick[]; received: (card: Trick) => void };
type Panel = { host: Element } & ({ id: string; level: number } | { card: Trick; deck: Deck } | { lineup: string });

export function RoundExperience({ result, progression, rewards, lineup, forfeit = false, draw = false, automatic = false }: {
  result: RoundProgressResult; progression: ReturnType<typeof useElementProgression>; forfeit?: boolean; draw?: boolean; automatic?: boolean;
  rewards?: MatchRewards;
  lineup?: (back: () => void, origin: string) => ReactNode;
}) {
  const [choice, show] = useState<Panel | null>(null);
  const resultSheet = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const sheet = resultSheet.current;
    if (!choice || !sheet || sheet.inert) return;
    sheet.inert = true;
    return () => { sheet.inert = false; };
  }, [choice]);
  const { language } = useLocalization();
  const copy = progressionCopy[language];
  const en = language === "en";
  const { name, deckName } = duelText(en);
  const { deck, build } = loadout(progression.battle, "x");
  function host(button: HTMLButtonElement) {
    const sheet = button.closest<HTMLElement>('[role="dialog"]');
    resultSheet.current = sheet;
    return sheet?.parentElement ?? document.body;
  }
  function chooseDeck(button: HTMLButtonElement) {
    const surface = host(button);
    const frame = surface.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    const edges = [box.top - frame.top, frame.right - box.right, frame.bottom - box.bottom, box.left - frame.left];
    show({ host: surface, lineup: edges.map(side => side + "px").join(" ") });
  }
  const close = () => show(null);
  if (forfeit) return <p className="round-experience">{copy.forfeit}</p>;
  return <section className="round-experience" aria-live="polite">
    <h3>{copy.roundXp}</h3>
    {draw && <p>{copy.noXp}</p>}
    {result.pending && <p>{copy.xpPending}</p>}
    {result.unverified && <p>{language === "en" ? "The round could not be verified. No XP awarded."
      : "Запись раунда не прошла проверку. Опыт за него не начислен."}</p>}
    {result.failed && <p>{copy.xpUnavailable} <button className="secondary-button" onClick={result.retry}>{copy.retry}</button></p>}
    {result.awards.map((award) => {
      const pass = progression.passes[award.collectionId] ?? emptyPass();
      const claim = readyRewards(pass, award.collectionId, progression.battle.owned)[0];
      const firstCard = award.collectionId !== "regular" && !pass.pendingPath && award.before < starterXp(award.collectionId)
        && award.after === pathXp(pass) && !fullCollection(award.collectionId, progression.battle.owned)
        && !pass.path?.earned.some(row => row.level === 0);
      return <div key={award.collectionId}>
        <strong>{collectionById(award.collectionId).name[language]} · +{award.amount} {copy.xp}</strong>
        <ElementProgress key={`${award.collectionId}-${award.before}`} collectionId={award.collectionId}
          xp={award.after} from={award.before} firstCard={firstCard} />
        {claim && !automatic && <button className="path-link" disabled={progression.busy} onClick={event => {
          if (!claim.choice) {
            progression.take(award.collectionId, [claim.level]);
            return;
          }
          show({ id: award.collectionId, level: claim.level, host: host(event.currentTarget) });
        }}>{claim.choice ? copy.choose : copy.claim + " · +" + claim.coins}</button>}
      </div>;
    })}
    {!automatic && rewards?.cards.map(card => {
      if (!progression.battle.owned.includes(card) || !groupOf(deck, card)) return null;
      if (build.flat().includes(card)) return <small key={card}>{name(card)} · {en ? "in your next match" : "со следующего матча"}</small>;
      return <button className="path-link" key={card} disabled={progression.busy}
        onClick={event => show({ card, deck, host: host(event.currentTarget) })}>
        {en ? "Add to deck" : "В колоду"} · {name(card)}
      </button>;
    })}
    {lineup && !automatic && <button className="path-link" disabled={progression.busy || result.pending}
      onClick={event => chooseDeck(event.currentTarget)}>
      {en ? "Change deck" : "Сменить колоду"} · {deckName(deck)}
    </button>}
    {progression.error && <p role="alert">{copy.failed}</p>}
    {choice && createPortal("lineup" in choice ? lineup?.(close, choice.lineup) : "card" in choice
      ? <BuildSheet seat="x" deck={choice.deck} progression={progression} focus={choice.card} nextMatch close={close} />
      : <PathChoice id={choice.id} level={choice.level} progression={progression}
        close={close} received={card => { rewards?.received(card); close(); }} />, choice.host)}
  </section>;
}
