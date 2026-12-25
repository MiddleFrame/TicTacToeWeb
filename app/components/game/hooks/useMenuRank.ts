import { useEffect, useState } from "react";
import { apiRequest } from "../../../game/player-progress-client";
import { ProgressRequestError, progressRetryDelay } from "../../../game/progress-request-error.ts";

export type RankPreview = { owner: string; games: number; rating: number };
type Ranking = RankPreview & { v: 1; playing: boolean; pending?: true };

export function useMenuRank(owner?: string, remember?: (rank: RankPreview) => void) {
  const [rank, show] = useState<Ranking>();
  useEffect(() => {
    if (!owner || owner === "local") return;
    let flight: AbortController | undefined;
    let timer: number | undefined;
    let failures = 0;
    let blockedUntil = 0;
    function schedule(ms: number) {
      timer = window.setTimeout(() => {
        timer = undefined;
        void check();
      }, Math.min(ms, 2_147_483_647));
    }
    async function check() {
      if (flight) return;
      window.clearTimeout(timer);
      timer = undefined;
      if (blockedUntil > Date.now()) return schedule(blockedUntil - Date.now());
      flight = new AbortController();
      const { signal } = flight;
      try {
        const result = await apiRequest<Ranking>("/api/league?view=summary", { signal });
        if (signal.aborted || result.owner !== owner || result.v !== 1 || !Number.isSafeInteger(result.games)
            || result.games < 0 || !Number.isSafeInteger(result.rating) || typeof result.playing !== "boolean") return;
        failures = 0;
        show(result);
        remember?.({ owner: result.owner, games: result.games, rating: result.rating });
        if (result.pending) schedule(2100);
      } catch (error) {
        if (signal.aborted) return;
        const wait = progressRetryDelay(error, failures++);
        if (wait === null) return;
        if (error instanceof ProgressRequestError && (error.status === 429 || error.retryAfterMs !== null)) {
          blockedUntil = Date.now() + (error.retryAfterMs ?? wait);
        }
        if (failures <= 3) schedule(wait);
      } finally {
        flight = undefined;
      }
    }
    window.addEventListener("online", check);
    void check();
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", check);
      flight?.abort();
    };
  }, [owner, remember]);
  return rank && rank.owner === owner ? rank : undefined;
}
