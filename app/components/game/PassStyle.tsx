import { useState } from "react";
import { equipped, hasPremium, isSkinStep, passLevel, pathXp, SKIN_STEPS, type SkinStep } from "../../game/element-progression";
import { collectionById } from "../../game/collections";
import { useLocalization } from "../../game/localization";
import { progressionCopy } from "../../game/progression-copy";
import type { useElementProgression } from "./hooks/useElementProgression";
import { material } from "./pass-material";
import { Figure } from "./Primitives";
import { PlayPass, type PlayAccount } from "./PlayPass";
import { motionWindow } from "./window-motion";

const names = {
  0: ["Фирменная тушь", "Signature ink"], 5: ["Штрих", "Fine line"], 10: ["Тень", "Shadow"],
  20: ["Двойная линия", "Twin line"], 30: ["Срез", "Bevel"], 40: ["Открытие карты", "Card reveal"],
  50: ["Сухая кисть", "Dry brush"], 60: ["Кромка карты", "Card edge"], 70: ["Водяной знак", "Watermark"],
  80: ["Постановка", "Placement"], 90: ["Гравюра", "Engraving"], 100: ["Фигура на поле", "Board piece"],
};

export function InkReward({ level, id, chosen, onPreview }: {
  level: number; id: string; chosen: SkinStep[]; onPreview: (step: SkinStep) => void;
}) {
  const { language } = useLocalization();
  const copy = progressionCopy[language];
  if (!isSkinStep(level)) return <span aria-hidden="true" className="path-thread" />;
  return <button className="ink-prize" onClick={() => onPreview(level)} {...material(id, [level])}>
    <span className="ink-chip" aria-hidden="true" />
    <strong>{names[level][language === "en" ? 1 : 0]}</strong>
    <small>{chosen.includes(level) ? copy.worn : copy.sample}</small>
  </button>;
}

type Props = {
  level: SkinStep;
  id: string;
  progression: ReturnType<typeof useElementProgression>;
  account: PlayAccount;
  close: () => void;
};

export function StyleSheet({ level, id, progression, account, close }: Props) {
  const { language } = useLocalization();
  const en = language === "en";
  const copy = progressionCopy[language];
  const [step, setStep] = useState(level);
  const [play, replay] = useState(0);
  const pass = progression.passes[id];
  const ready = passLevel(pathXp(pass), id) >= step;
  const on = equipped(pass, id).includes(step);
  const card = step === 40 || step === 60;
  const name = names[step][en ? 1 : 0];
  const title = collectionById(id).name[language];
  const index = SKIN_STEPS.indexOf(step);
  const previous = SKIN_STEPS[(index + SKIN_STEPS.length - 1) % SKIN_STEPS.length];
  const next = SKIN_STEPS[(index + 1) % SKIN_STEPS.length];
  return <div {...motionWindow("print")} className="modal-backdrop path-dialog">
    <section className="ink-sheet" role="dialog" aria-modal="true" aria-label={title + " · " + copy.premium}>
      <div className="ink-content">
        <small>{title} · {copy.premium}</small>
        <h2 aria-live="polite">{name}</h2>
        <div className="ink-carousel">
          <button aria-label={(en ? "Previous" : "Назад") + " · " + names[previous][en ? 1 : 0]}
            onClick={() => setStep(previous)}>‹</button>
          <button className="ink-preview" onClick={() => replay(value => value + 1)}
            aria-label={en ? "Replay preview" : "Повторить просмотр"} key={step + "-" + play} {...material(id, [step])}>
            <span className={card ? "ink-card" : "ink-cell"}>
              {card && <small>I</small>}<Figure player={1} />{!card && <Figure player={2} />}
            </span>
          </button>
          <button aria-label={(en ? "Next" : "Далее") + " · " + names[next][en ? 1 : 0]}
            onClick={() => setStep(next)}>›</button>
        </div>
        <div className="ink-pages" aria-hidden="true">{SKIN_STEPS.map(value =>
          <i key={value} data-active={value === step || undefined} {...material(id,[value])} />)}</div>
        <strong>{step === 0 ? copy.starts : (ready ? copy.level : copy.until) + " " + step}</strong>
        {ready && hasPremium(pass) &&
          <button className="primary-button" disabled={progression.busy}
            onClick={() => progression.equip(id, step)}>{on ? copy.reset : copy.putOn}</button>}
        {progression.error && <p role="alert">{copy.failed}</p>}
        <PlayPass key={id} id={id} account={account} active={hasPremium(pass)} />
      </div>
      <button className="secondary-button" onClick={close}>{copy.done}</button>
    </section>
  </div>;
}
