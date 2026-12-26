import { useState, type CSSProperties } from "react";
import { COLLECTIONS, collectionById } from "../../game/collections";
import { claimableRewards, equipped, pathXp, passLevel, PASS_LEVELS, starterXp, type SkinStep } from "../../game/element-progression";
import { freeTrack } from "../../game/path-rewards";
import type { Trick } from "../../game/duel/cards";
import { useLocalization } from "../../game/localization";
import { progressionCopy } from "../../game/progression-copy";
import { ElementProgress, PassShortcuts } from "./ElementProgress";
import { BackIcon } from "./Primitives";
import { Image } from "./Image";
import type { PlaySound } from "./hooks/useGameAudio";
import type { useElementProgression } from "./hooks/useElementProgression";
import type { PlayAccount } from "./PlayPass";
import { PathChoice } from "./PathChoice";
import { InkReward, StyleSheet } from "./PassStyle";
import { duelText } from "./duel/text";
import { DuelPresentation } from "./duel/presentation";
import { motionWindow } from "./window-motion";

type Props = {
  active: boolean;
  playSfx: PlaySound;
  progression: ReturnType<typeof useElementProgression>;
  initialId?: string;
  coins: number;
  account: PlayAccount;
  onResolve?: () => void;
  onBack: () => void;
  onDeck: (card: Trick) => void;
};
type Sheet = { card: number } | { skin: SkinStep } | "rules" | null;

export function PassScreen({ active, playSfx, progression, initialId, onBack, onDeck, onResolve, account, coins }: Props) {
  const { language, t } = useLocalization();
  const blocked = progression.busy || Boolean(onResolve);
  const copy = progressionCopy[language];
  const { name } = duelText(language === "en");
  const [id, setId] = useState(initialId ?? COLLECTIONS[0].id);
  const [sheet, show] = useState<Sheet>(null);
  const [taken, remember] = useState<Trick | null>(null);
  const [reward, report] = useState(0);
  const collection = collectionById(id);
  const pass = progression.passes[id];
  const legacy = claimableRewards(pass);
  const xp = pathXp(pass);
  const level = passLevel(xp, id);
  const chosen = equipped(pass, id);
  const track = freeTrack(pass, id, progression.battle.owned);
  const ready = track.filter(row => row.reached && !row.claimed);
  const currency = ready.filter(row => !row.choice);
  const allCoins = currency.reduce((sum, item) => sum + item.coins, 0);
  const focus = ready[0]?.level ?? track.find(row => !row.reached)?.level ?? PASS_LEVELS;
  const starter = id === "regular" ? copy.firstXp : starterXp(id) + " " + copy.xp;
  const focusRewards = () => document.getElementById("pass-level-" + id + "-" + focus)?.scrollIntoView({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center",
  });
  function collect(levels: number[], amount: number) {
    if (progression.take(id, levels)) { report(amount); remember(null); }
  }
  function changeCollection(value: string) {
    setId(value);
    remember(null);
    report(0);
  }
  const close = () => show(null);
  const received = (card: Trick) => { remember(card); report(0); close(); };
  const color = { "--element-color": collection.color } as CSSProperties;
  return <>
    <main {...motionWindow("passes")} className="pass-shell" style={color} inert={sheet !== null}>
      <header className="section-screen-header">
        <button className="back-button" onClick={onBack} aria-label={t("back")}><BackIcon /></button>
        <div><span>{copy.passes}</span><h1>{collection.neutral ? copy.base : collection.name[language]}</h1></div>
        <strong className="store-coins">{coins}<Image src="/game/menu/coin.png" alt="" width="21" height="21" unoptimized /></strong>
      </header>
      <PassShortcuts passes={progression.passes} onOpen={changeCollection} selectedId={id} />
      <section className="pass-overview" aria-label={copy.progressSummary}>
        <ElementProgress collectionId={id} xp={xp} />
        {pass.pendingPath && <p role="status">{language === "en" ? "New rewards will unlock after your profile syncs."
          : "Новые награды откроются после сверки профиля при подключении."}</p>}
        <div className="pass-overview-footer">
          <button className="path-link" onClick={() => show("rules")}>{copy.more}</button>
          {allCoins > 0 && <button className="path-take" disabled={blocked}
            onClick={() => collect(currency.map(item => item.level), allCoins)}>{copy.claimCoins} · {allCoins}</button>}
          <button className="path-link" onClick={focusRewards}>{ready.length ? copy.readyCount + " · " + ready.length : copy.showNearest}</button>
        </div>
      </section>
      {legacy.keys.length > 0 && <button className="pass-claim-all-button" disabled={blocked}
        onClick={() => void progression.claimAll(id)}>{copy.legacyRewards} · +{legacy.coins}</button>}
      <div className="pass-action-status" aria-live="polite">
        {onResolve ? <button className="path-link" onClick={onResolve}>
          {language === "en" ? "Review saves in settings" : "Сверить сохранения в настройках"}
        </button> : progression.error ? <p className="pass-action-error" role="alert">{copy.failed}</p> :
          taken ? <p className="pass-action-success">{copy.claimed} · {name(taken)}
            <button className="path-link" onClick={() => onDeck(taken)}>{copy.toDeck} →</button></p> :
            reward > 0 && <p className="pass-action-success">{copy.claimed} · +{reward} {copy.coinsReceived}</p>}
      </div>
      <div className="pass-track-head"><span>{copy.level}</span><strong>{copy.free}</strong>
        <button className="path-link" onClick={() => show({ skin: 0 })}>{copy.premium} ›</button></div>
      <div className="pass-levels" key={id} role="region" aria-label={copy.passes} tabIndex={0}>
        {track.map(row => {
          const canTake = row.reached && !row.claimed;
          return <div className={"pass-level" + (row.level === level ? " current" : "")}
            data-motion-static={row.level < 5 ? undefined : ""} id={"pass-level-" + id + "-" + row.level} key={row.level}>
            <strong className="pass-level-number">{row.level || copy.first}</strong>
            <button className={"pass-reward" + (canTake ? " claimable" : row.claimed ? " claimed" : "")}
              disabled={!canTake || blocked}
              onClick={() => row.choice ? show({ card: row.level }) : collect([row.level], row.coins)}>
              <strong>{row.claimed?.card ? name(row.claimed.card) : row.choice ? copy.oneCard : <>
                <Image src="/game/menu/coin.png" alt={copy.coinsReceived} width="17" height="17" unoptimized /> {row.coins}</>}</strong>
              <small>{row.claimed ? copy.claimed : canTake ? row.choice ? copy.choose : copy.claim :
                row.level === 0 ? starter : copy.level + " " + row.level}</small>
            </button>
            <InkReward id={id} level={row.level} chosen={chosen} onPreview={skin => show({ skin })} />
          </div>;
        })}
      </div>
    </main>
    {sheet === "rules" ? <div {...motionWindow("xp")} className="modal-backdrop path-dialog">
      <section role="dialog" aria-modal="true" aria-label={copy.more}>
        <h2>{copy.more}</h2><p>{copy.roundRules}</p><p>{copy.duplicates}</p>
        <button className="secondary-button" onClick={close}>{copy.done}</button>
      </section>
    </div> : sheet && ("card" in sheet ?
      <DuelPresentation.Provider value={{ en: language === "en", active, playSfx }}>
        <PathChoice id={id} progression={progression} level={sheet.card} close={close} received={received} />
      </DuelPresentation.Provider> :
      <StyleSheet id={id} account={account} progression={progression} level={sheet.skin} close={close} />)}
  </>;
}
