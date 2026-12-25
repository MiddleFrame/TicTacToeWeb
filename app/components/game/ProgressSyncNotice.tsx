import { useState } from "react";
import { useLocalization } from "../../game/localization";
import type { ProgressSyncState } from "../../game/progress-request-error";
import type { ProgressConflict } from "../../game/progress-sync";
import { duelText } from "./duel/text";

const copy = {
  ru: {
    conflict: "Не удалось сверить прогресс. Действия сохранены на устройстве. Покупки пока приостановлены.",
    "auth-required": "Восстановите вход в аккаунт. Действия сохранены на устройстве. Покупки пока приостановлены.",
    "rate-limited": "Сервер временно ограничил начисления. Повторим отправку позже.",
    retry: "Проверить ещё раз", decide: "Сверить", cancel: "Назад", confirm: "Оставить облачную версию",
    title: "Сохранения различаются",
    award: "Эта награда пока недоступна в облаке. Пропустить её получение на этом устройстве?",
    build: "В облаке нет карт для этой сборки. Оставить прежнюю колоду?",
    round: "В облаке нет карт из колоды этого раунда. Продолжить без опыта за него?",
    study: "Изучение недоступно. Убрать эту заявку и оставить монеты в облаке?",
    purchase: "В облаке не хватает монет. Отменить открытие карт на этом устройстве?",
    check: "Ещё раз проверим и пропустим только это действие, если оно всё ещё недоступно.",
  },
  en: {
    conflict: "Progress could not be synced. Actions are saved on this device. Purchases are paused.",
    "auth-required": "Sign in again. Actions are saved on this device. Purchases are paused.",
    "rate-limited": "Rewards are temporarily limited. We'll try again later.",
    retry: "Check again", decide: "Review", cancel: "Back", confirm: "Keep cloud save",
    title: "Saves differ",
    award: "This reward is unavailable in the cloud. Skip this claim on this device?",
    build: "The cloud save lacks cards for this build. Keep the previous deck?",
    round: "The cloud save lacks cards from this round. Continue without its XP?",
    study: "Study is unavailable. Skip this request and keep your coins?",
    purchase: "Not enough coins in the cloud save. Cancel this pack on this device?",
    check: "We'll check again and skip only this action if it is still unavailable.",
  },
};

export type SyncActions = {
  conflict: ProgressConflict | null;
  keepCloud: (conflict: ProgressConflict) => Promise<boolean>;
  onRetrySync: () => void;
};

function message(problem: ProgressConflict, language: keyof typeof copy) {
  const text = copy[language];
  switch (problem.action) {
    case "purchase": return text.purchase;
    case "study": return text.study;
    case "save-build":
    case "save-decks": return text.build;
    case "record-round": return text.round;
    default: {
      if (!problem.card || !problem.cloudCard) return text.award;
      const { name } = duelText(language === "en");
      const local = name(problem.card);
      const cloud = name(problem.cloudCard);
      return language === "ru" ? "В облаке выбрана «" + cloud + "». Если её оставить, «" + local + "» не добавится."
        : "The cloud save has " + cloud + ". Keeping it means you won't receive " + local + " here.";
    }
  }
}

function Review({ problem, onRetrySync, keepCloud }: Omit<SyncActions, "conflict"> & { problem: ProgressConflict }) {
  const { language } = useLocalization();
  const text = copy[language];
  const [review, setReview] = useState<ProgressConflict | null>(null);
  const deciding = review === problem;
  return <section className="progress-review" aria-live="polite">
    <strong>{text.title}</strong>
    <p>{message(problem, language)}</p>
    {deciding && <p>{text.check}</p>}
    <div>
      <button className="path-link" onClick={deciding ? () => setReview(null) : onRetrySync}>
        {deciding ? text.cancel : text.retry}
      </button>
      <button className="path-take" onClick={deciding ? () => void keepCloud(problem) : () => setReview(problem)}>
        {deciding ? text.confirm : text.decide}
      </button>
    </div>
  </section>;
}

export function ProgressSyncNotice({ state, conflict, keepCloud, onRetrySync }: SyncActions & { state: ProgressSyncState }) {
  const { language } = useLocalization();
  if (state === "ready" || state === "offline" || state === "restoring" || state === "syncing") return null;
  if (state === "conflict" && conflict) {
    return <Review key={conflict.id} problem={conflict} keepCloud={keepCloud} onRetrySync={onRetrySync} />;
  }
  return <div role="status">
    <p>{copy[language][state]}</p>
    {(state === "conflict" || state === "auth-required") && <button className="secondary-button" onClick={onRetrySync}>{copy[language].retry}</button>}
  </div>;
}
