import { useCallback, useEffect, useRef, useState } from "react";
import type { GameState, Player } from "../../../game/engine";
import type { Loadout } from "../../../game/duel/catalog";
import type { RoundRecord } from "../../../game/round-progression";
import type { PlusMode } from "../types";
import type { RoundOutcome, XpAward } from "../../../game/element-progression";

export type RoundAccount = {
  viewer: Player;
  mode: PlusMode;
  deck: Loadout;
  record: (id: string, deck: Loadout, outcome: RoundOutcome, mode: PlusMode, proof?: RoundRecord) => Promise<XpAward[]>;
};
export type RoundProgressResult = { awards: XpAward[]; pending: boolean; failed: boolean; unverified?: true; retry: () => void };

export function useRoundProgression(game: GameState, account?: RoundAccount, proof?: RoundRecord): RoundProgressResult {
  const [result, setResult] = useState<Omit<RoundProgressResult, "retry">>({ awards: [], pending: !!account, failed: false });
  const operation = useRef<{ id: string; account: RoundAccount; outcome: RoundOutcome; proof?: RoundRecord } | null>(null);
  const mounted = useRef(false);
  const submitted = useRef(false);
  const submit = useCallback(async () => {
    const round = operation.current;
    if (!mounted.current || !round || submitted.current) return;
    submitted.current = true;
    setResult({ awards: [], pending: true, failed: false });
    try {
      const { deck, mode, record } = round.account;
      const awards = round.proof ? await record(round.id, deck, round.outcome, mode, round.proof)
        : await record(round.id, deck, round.outcome, mode);
      if (mounted.current) setResult({ awards, pending: false, failed: false });
    } catch (error) {
      const invalid = error instanceof Error && error.message === "invalid-round-record";
      submitted.current = invalid;
      if (mounted.current) setResult({ awards: [], pending: false, failed: !invalid, ...(invalid ? { unverified: true } : {}) });
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!account || operation.current || (game.phase !== "round-over" && game.phase !== "game-over")) return;
    const outcome = game.roundWinner === null ? "draw" : game.roundWinner === account.viewer ? "win" : "loss";
    operation.current = { id: crypto.randomUUID(), account, outcome, proof };
    void submit();
  }, [game.phase, game.roundWinner, account, submit, proof]);

  return { ...result, retry: () => { if (result.failed) void submit(); } };
}
