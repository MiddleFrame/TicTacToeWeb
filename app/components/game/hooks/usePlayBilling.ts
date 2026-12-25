import { useEffect, useRef, useState } from "react";
import type { createAccountOperationGate } from "../../../game/account-operation-gate";
import { onPlay, startBilling, type PlayStatus } from "../../../game/play-billing";
import { hasPremium } from "../../../game/element-progression";
import { productFor } from "../../../game/pass-products";
import type { PlayerProgressSnapshot } from "../../../game/player-progress";
import type { useCloudAccount } from "./useCloudAccount";

export function usePlayBilling(owner: string, gate: ReturnType<typeof createAccountOperationGate>,
  read: () => PlayerProgressSnapshot, cloud: ReturnType<typeof useCloudAccount>) {
  const [state, setState] = useState<PlayStatus>();
  const shop = useRef<ReturnType<typeof startBilling> | null>(null);
  const { googleLinked, mutationsBlocked, refreshAfterWrite } = cloud;
  const enabled = onPlay && owner !== "local" && googleLinked && !mutationsBlocked;
  useEffect(() => {
    if (!enabled) return;
    const store = startBilling(owner, {
      gate, refresh: refreshAfterWrite, current: () => read().accountId === owner,
      premium: id => hasPremium(read().passes[id]),
      fromPlay: id => !!read().passes[id]?.paidSource,
    }, setState);
    shop.current = store;
    return () => {
      store.close();
      shop.current = null;
    };
  }, [enabled, gate, owner, read, refreshAfterWrite]);

  const status = enabled && state?.owner === owner ? state : undefined;
  return {
    android: onPlay, enabled, busy: Boolean(status?.busy),
    notice: (id: string) => status?.collection && status.collection !== id
      ? undefined : status?.restored?.[productFor(id) ?? ""] ?? status?.notice,
    price: (id: string) => status?.prices[productFor(id) ?? ""],
    buy: (id: string, price: string, stillHere: () => boolean) => shop.current?.buy(id, price, stillHere),
    restore: () => shop.current?.restore(),
  };
}
