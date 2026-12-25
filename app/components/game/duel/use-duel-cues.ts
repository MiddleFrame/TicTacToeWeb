import { useEffect, useRef } from "react";
import type { PlaySound } from "../hooks/useGameAudio";
import type { useRound } from "./use-round";

type Round = Pick<ReturnType<typeof useRound>, "table" | "move">;

export function useDuelCues(round: Round, running: boolean, lesson: boolean, play?: PlaySound) {
  const { table, move } = round;
  const previous = useRef(table);

  useEffect(() => {
    const before = previous.current;
    previous.current = table;
    if (!running || !play || before === table || !move || table.played.length <= before.played.length) return;
    play("placeFill", .32);
    const timer = window.setTimeout(() => play("placeScale", .52), 70);
    return () => window.clearTimeout(timer);
  }, [table, move, running, play]);

  return !lesson && table.game.phase === "playing" ? table.turnNumber === 1 ? "opening" : "turn" : undefined;
}
