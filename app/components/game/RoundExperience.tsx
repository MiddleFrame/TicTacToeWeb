import { collectionById } from "../../game/collections";
import { emptyPass, pathXp, starterXp } from "../../game/element-progression";
import { fullCollection, readyRewards } from "../../game/path-rewards";
import { loadout } from "../../game/duel/catalog";
import type { Deck, Trick } from "../../game/duel/cards";
import { groupOf } from "../../game/duel/builds";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Image } from "./Image";
import type { ResultStage } from "./duel/presentation";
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

function Coins({ gained, total, landed, en }: {
  gained: number; total?: number; landed: boolean; en: boolean;
}) {
  const count = landed ? total ?? gained : Math.max(0, (total ?? gained) - gained);
  return <div className="outcome-award outcome-coins">
    <strong>+{gained}<small>{en ? "Coins" : "Монеты"}</small></strong>
    <div className="outcome-ticket">
      <b>{total === undefined ? en ? "Received" : "Получено" : en ? "Balance" : "Баланс"}</b>
      <span className="store-coins">{count}<Image src="/game/menu/coin.png" alt="" width="22" height="22" unoptimized /></span>
    </div>
    <i aria-hidden="true"><Image src="/game/menu/coin.png" alt="" width="24" height="24" unoptimized /></i>
  </div>;
}

export function RoundExperience({ result, progression, rewards, lineup, stage, wallet, coins = 0, draw = false, automatic = false }: {
  result: RoundProgressResult; progression: ReturnType<typeof useElementProgression>; stage: ResultStage; wallet?: number; coins?: number; draw?: boolean; automatic?: boolean;
  rewards?: MatchRewards;
  lineup?: (back: () => void, origin: string) => ReactNode;
}) {
  const [late] = useState(stage === "actions" && (result.pending || result.failed));
  const [paid, setPaid] = useState<{ id: string; amount: number } | null>(null);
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
  if (stage !== "actions") {
    const landed = stage === "land";
    return <section className="outcome-gains" aria-label={copy.roundXp} aria-live="polite">
      {draw && <p>{copy.noXp}</p>}
      {result.awards.map(award => {
        const { collectionId: id, before, after, amount } = award;
        const pass = progression.passes[id] ?? emptyPass();
        const firstCard = id !== "regular" && !pass.pendingPath && before < starterXp(id)
          && after === pathXp(pass) && !fullCollection(id, progression.battle.owned)
          && !pass.path?.earned.some(row => row.level === 0);
        const collection = collectionById(id);
        return <div key={id} className="outcome-award" style={{ "--tint": collection.color } as CSSProperties}>
          <strong>{amount > 0 ? "+" + amount : copy.maxLevel}{amount > 0 && <small>{en ? "XP" : "Опыт"}</small>}</strong>
          <div className="outcome-ticket">
            <b>{collection.name[language]}</b>
            <ElementProgress collectionId={id} xp={landed ? after : before} firstCard={firstCard} />
          </div>
          {amount > 0 && <i aria-hidden="true">+{amount}</i>}
        </div>;
      })}
      {coins > 0 && <Coins gained={coins} total={wallet} landed={landed} en={en} />}
    </section>;
  }
  return <section className="round-experience" aria-live="polite">
    {result.pending && <p>{copy.xpPending}</p>}
    {result.unverified && <p>{en ? "Could not verify the round. No XP awarded."
      : "Не удалось проверить раунд. Опыт не начислен."}</p>}
    {result.failed && <p>{copy.xpUnavailable} <button className="secondary-button" onClick={result.retry}>{copy.retry}</button></p>}
    {late && result.awards.map(award => <small key={"xp-" + award.collectionId}>
      {collectionById(award.collectionId).name[language]} · +{award.amount} {copy.xp}
    </small>)}
    {paid && <Coins key={paid.id} gained={paid.amount} total={wallet} landed en={en} />}
    {!automatic && result.awards.map(({ collectionId: id }) => {
      const pass = progression.passes[id] ?? emptyPass();
      const claim = readyRewards(pass, id, progression.battle.owned)[0];
      if (!claim) return null;
      return <button key={id} className="path-link" disabled={progression.busy} onClick={event => {
        if (claim.choice) show({ id, level: claim.level, host: host(event.currentTarget) });
        else if (progression.take(id, [claim.level])) setPaid({ id: id + claim.level, amount: claim.coins });
      }}>{claim.choice ? copy.choose : copy.claim + " · +" + claim.coins}
        {result.awards.length > 1 && " · " + collectionById(id).name[language]}</button>;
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
