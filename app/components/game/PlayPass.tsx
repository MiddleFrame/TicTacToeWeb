import { useEffect, useRef } from "react";
import type { usePlayerCollection } from "./hooks/usePlayerCollection";
import { useLocalization } from "../../game/localization";
import type { PlayNotice } from "../../game/play-billing";

export type PlayAccount = Pick<ReturnType<typeof usePlayerCollection>, "billing" | "googleAvailable" | "googleLinked" |
  "googlePending" | "googlePaused" | "googleError" | "connectGoogle" | "googleRestore">;

const messages: Record<PlayNotice, [string, string]> = {
  checked: ["Покупки проверены.", "Purchases checked."],
  active: ["Пропуск в профиле.", "Pass saved to your profile."],
  cancelled: ["Покупка отменена.", "Purchase cancelled."],
  none: ["Других покупок нет.", "No other purchases."],
  pending: ["Google Play ещё обрабатывает платёж.", "Google Play is still processing a payment."],
  confirming: ["Подтверждаем покупку в Google Play.", "Confirming your purchase with Google Play."],
  "purchase-account": ["Покупка связана с другим игровым профилем.", "This purchase belongs to another game profile."],
  "purchase-invalid": ["Не удалось подтвердить покупку.", "Purchase verification failed."],
  revoked: ["Google Play отменил покупку.", "Google Play reversed this purchase."],
  unavailable: ["Магазин временно недоступен.", "Store temporarily unavailable."],
  "verify-later": ["Проверим покупку снова при подключении.", "We'll check the purchase again when connected."],
  "price-changed": ["Цена изменилась. Обновляем.", "Price changed. Refreshing."],
  busy: ["Завершите получение награды.", "Finish collecting your reward."],
};

export function PlayPass({ id, account, active }: { id: string; account: PlayAccount; active: boolean }) {
  const { language } = useLocalization();
  const en = language === "en";
  const { billing } = account;
  const price = billing.price(id);
  const receipt = billing.notice(id);
  const notice = receipt === "active" && !active ? undefined : receipt;
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  if (active && (!billing.android || (!account.googleLinked && !account.googleAvailable))) return null;
  return <div className="play-pass">
    {!active && <p>{en ? "Permanent for this collection. Visuals only. All cards are free to unlock."
      : "Для этой коллекции навсегда. Меняется только оформление. Все карты можно открыть бесплатно."}</p>}
    {!billing.android ? <small>{en ? "Available in the Google Play version." : "Покупка доступна в версии из Google Play."}</small>
      : !account.googleLinked ? <>
        <button className="primary-button" disabled={!account.googleAvailable || account.googlePending || account.googlePaused}
          onClick={() => void account.connectGoogle()}>{account.googleRestore ? en ? "Restore profile" : "Восстановить профиль"
            : en ? "Link Google to your profile" : "Привязать Google к профилю"}</button>
        {(!account.googleAvailable || account.googleError) && <small role="status">{en ? "Check your connection to Google." : "Проверьте подключение к Google."}</small>}
      </> : <>
        {!active && price && <button className="primary-button" disabled={billing.busy}
          onClick={() => void billing.buy(id, price, () => live.current)}>{en ? "Buy pass" : "Купить пропуск"} · {price}</button>}
        <button className="path-link" disabled={!billing.enabled || billing.busy}
          onClick={() => void billing.restore()}>{billing.busy ? en ? "Checking…" : "Проверяем…" : en ? "Restore purchases" : "Восстановить покупки"}</button>
        <small role="status">{notice ? messages[notice][en ? 1 : 0]
          : !active && !price && !billing.busy && (en ? "Pass currently unavailable." : "Пропуск пока недоступен.")}</small>
      </>}
  </div>;
}
