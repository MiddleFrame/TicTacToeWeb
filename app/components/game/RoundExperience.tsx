import { collectionById } from "../../game/collections";
import { emptyPass } from "../../game/element-progression";
import { readyRewards } from "../../game/path-rewards";
import { useState } from "react";
import { createPortal } from "react-dom";
import { PathChoice } from "./PathChoice";
import { useLocalization } from "../../game/localization";
import { progressionCopy } from "../../game/progression-copy";
import { ElementProgress } from "./ElementProgress";
import type { RoundProgressResult } from "./hooks/useRoundProgression";
import type { useElementProgression } from "./hooks/useElementProgression";

export function RoundExperience({ result, progression, forfeit = false, draw = false, automatic = false }: {
  result: RoundProgressResult; progression: ReturnType<typeof useElementProgression>; forfeit?: boolean; draw?: boolean; automatic?: boolean;
}) {
  const [choice, show] = useState<{ id: string; level: number; host: Element } | null>(null);
  const { language } = useLocalization();
  const copy = progressionCopy[language];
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
      return <div key={award.collectionId}>
        <strong>{collectionById(award.collectionId).name[language]} · +{award.amount} {copy.xp}</strong>
        <ElementProgress key={`${award.collectionId}-${award.before}`} collectionId={award.collectionId} xp={award.after} from={award.before} />
        {claim && !automatic && <button className="path-link" disabled={progression.busy} onClick={event => {
          if (!claim.choice) progression.take(award.collectionId, [claim.level]);
          else show({ id: award.collectionId, level: claim.level, host: event.currentTarget.closest(".game-viewport") ?? document.body });
        }}>{claim.choice ? copy.choose : copy.claim + " · +" + claim.coins}</button>}
      </div>;
    })}
    {progression.error && <p role="alert">{copy.failed}</p>}
    {choice && createPortal(<PathChoice id={choice.id} level={choice.level} progression={progression}
      close={() => show(null)} received={() => show(null)} />, choice.host)}
  </section>;
}
