import { useCallback, useEffect, useRef, useState } from "react";
import type { GameState, Player } from "../../../game/engine";
import type { Loadout } from "../../../game/duel/catalog";
import type { PlusMode } from "../types";
import type { RoundOutcome, XpAward } from "../../../game/element-progression";

export type RoundAccount = {
  viewer: Player;
  mode: PlusMode;
  deck: Loadout;
  record: (id: string, deck: Loadout, outcome: RoundOutcome, mode: PlusMode) => Promise<XpAward[]>;
};
export type RoundProgressResult = { awards: XpAward[]; pending: boolean; failed: boolean; retry: () => void };

export function useRoundProgression(game: GameState, account?: RoundAccount): RoundProgressResult {
  const [result, setResult] = useState({ awards: [] as XpAward[], pending: !!account, failed: false });
  const operation = useRef<{ id: string; account: RoundAccount; outcome: RoundOutcome } | null>(null);
  const mounted = useRef(false);
  const submitted = useRef(false);
  const submit = useCallback(async () => {
    const round = operation.current;
    if (!mounted.current || !round || submitted.current) return;
    submitted.current = true;
    setResult({ awards: [], pending: true, failed: false });
    try {
      const { deck, mode, record } = round.account;
      const awards = await record(round.id, deck, round.outcome, mode);
      if (mounted.current) setResult({ awards, pending: false, failed: false });
    } catch {
      submitted.current = false;
      if (mounted.current) setResult({ awards: [], pending: false, failed: true });
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!account || operation.current || (game.phase !== "round-over" && game.phase !== "game-over")) return;
    const outcome = game.roundWinner === null ? "draw" : game.roundWinner === account.viewer ? "win" : "loss";
    operation.current = { id: crypto.randomUUID(), account, outcome };
    void submit();
  }, [game.phase, game.roundWinner, account, submit]);

  return { ...result, retry: () => { if (result.failed) void submit(); } };
}
