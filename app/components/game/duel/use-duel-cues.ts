import { useEffect, useRef } from "react";
import type { PlaySound } from "../hooks/useGameAudio";
import { useTurnBanner } from "../hooks/useTurnBanner";
import type { useRound } from "./use-round";

type Round = ReturnType<typeof useRound>;

export function useDuelCues(round: Round, running: boolean, lesson: boolean, play?: PlaySound) {
  const { table, move } = round;
  const { turn, phase } = table.game;
  const { show, hide, player } = useTurnBanner();
  const previous = useRef(table);

  useEffect(() => {
    if (!running || lesson || phase !== "playing") return;
    show(turn, table.turnNumber === 1 ? "opening" : "turn");
    return hide;
  }, [show, hide, running, lesson, phase, turn, table.turnNumber]);

  useEffect(() => {
    const before = previous.current;
    previous.current = table;
    if (!running || !play || before === table || !move || table.played.length <= before.played.length) return;
    play("placeFill", .32);
    const timer = window.setTimeout(() => play("placeScale", .52), 70);
    return () => window.clearTimeout(timer);
  }, [table, move, running, play]);

  return !lesson && running && player === turn ? player : null;
}
