import { useCallback, useEffect, useState } from "react";
import { finishTurn, play } from "./battle.ts";
import { legalMoves } from "./targets.ts";
import { seededSearch, type Strategy } from "./bot.ts";
import { type Move, type Table } from "./cards.ts";

type Frame = { table: Table; move?: Move };
type Round = { frame: Frame; previous: Frame[]; effect: "clear" | "grow" | null };
type Command = { move: Move } | { end: true };

export function address(index: number, size: number) {
  return String.fromCharCode(65 + index % size) + (1 + Math.floor(index / size));
}

function advance(state: Round, command: Command, auto = false): Round {
  const { table } = state.frame;
  const next = "move" in command ? play(table, command.move) : finishTurn(table);
  if (next === table) return state;
  const growing = table.game.size < next.game.size;
  return {
    previous: table.game.turn === 1 && !auto ? [...state.previous, state.frame] : state.previous,
    frame: { table: next, move: "move" in command && !growing ? command.move : undefined },
    effect: growing ? "grow" : next.lastCells.length ? "clear" : null,
  };
}

function initial(start: () => Table): Round {
  return { frame: { table: start() }, previous: [], effect: null };
}

export function requestBotChoice(table: Table, strategy: Strategy, seed: string, commit: (choice: Command) => void) {
  const earliest = performance.now() + 740;
  const search = seededSearch(table, strategy, seed, false);
  let timer = setTimeout(think, 0);

  function think() {
    const until = performance.now() + 6;
    do {
      const step = search.next();
      if (step.done) {
        timer = setTimeout(() => commit(step.value), Math.max(0, earliest - performance.now()));
        return;
      }
    } while (performance.now() < until);
    timer = setTimeout(think, 0);
  }

  return () => clearTimeout(timer);
}

export function useRound(start: () => Table, active: boolean, strategy: Strategy, autoEnd: boolean, seed = "0") {
  const [state, setState] = useState(() => initial(start));
  const { table } = state.frame;
  const waiting = table.game.turn === 2 && table.game.phase === "playing";
  const { effect } = state;
  const passing = autoEnd && table.game.phase === "playing" && !waiting && table.played.length > 0 && !legalMoves(table).length;

  useEffect(() => {
    if (!active || (!waiting && !passing && !effect)) return;
    if (!effect && waiting) {
      return requestBotChoice(table, strategy, seed, (choice) => {
        setState((now) => now.frame === state.frame ? advance(now, choice) : now);
      });
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = effect === "grow" ? 560 : 930 + (table.lastCells.length - 1) * 75;
    const delay = effect ? reduced ? 180 : duration : reduced ? 80 : 270;
    const timer = window.setTimeout(() => {
      setState((now) => now.frame !== state.frame ? now
        : effect ? { ...now, effect: null } : advance(now, { end: true }, true));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [active, waiting, passing, effect, table, state.frame, strategy, seed]);

  function send(command: Command) {
    if (!active || effect || waiting || passing) return;
    setState((now) => now.frame === state.frame && now.frame.table.game.turn === 1 ? advance(now, command) : now);
  }

  const undo = useCallback(() => {
    setState((now) => {
      const frame = now.previous.at(-1);
      return frame ? { frame, previous: now.previous.slice(0, -1), effect: null } : now;
    });
  }, []);

  return {
    ...state.frame, send, undo, waiting, passing, collecting: effect === "clear", growing: effect === "grow",
    canUndo: state.previous.length > 0, reset: () => setState(initial(start)),
  };
}
