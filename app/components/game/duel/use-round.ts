import { useCallback, useEffect, useRef, useState } from "react";
import type { PlaySound } from "../hooks/useGameAudio";
import { flightMs, hitMs, staggerMs } from "../damage-flight.ts";
import { finishTurn, play } from "../../../game/duel/battle.ts";
import { legalMoves } from "../../../game/duel/targets.ts";
import { seededSearch, type Strategy } from "../../../game/duel/bot.ts";
import { getGamePlayers } from "../../../game/game-presentation.ts";
import { accepts, type Command } from "../../../game/network-message.ts";
import type { MatchSession } from "./presentation";
import { other, type Move, type Table } from "../../../game/duel/cards.ts";

type Frame = { table: Table; move?: Move };
type Round = { frame: Frame; hits: number; previous: Frame[]; effect: "clear" | "grow" | "pass" | null };

export function address(index: number, size: number) {
  return String.fromCharCode(65 + index % size) + (1 + Math.floor(index / size));
}

function advance(state: Round, command: Command, auto = false): Round {
  const { table } = state.frame;
  const next = "move" in command ? play(table, command.move) : finishTurn(table);
  if (next === table) return state;
  const growing = table.game.size < next.game.size;
  return {
    hits: 0,
    previous: table.game.turn === 1 && !auto ? [...state.previous, state.frame] : state.previous,
    frame: { table: next, move: "move" in command && !growing ? command.move : undefined },
    effect: growing ? "grow" : next.lastCells.length ? "clear" : null,
  };
}

function initial(start: () => Table): Round {
  return { frame: { table: start() }, hits: 0, previous: [], effect: null };
}

export function requestBotChoice(table: Table, strategy: Strategy, seed: string, commit: (choice: Command) => void) {
  const earliest = performance.now() + 740;
  const search = seededSearch(table, strategy, seed, false);
  let cancelled = false;
  let timer = setTimeout(think, 0);

  function think() {
    if (cancelled) return;
    const until = performance.now() + 6;
    do {
      const step = search.next();
      if (step.done) {
        timer = setTimeout(() => {
          if (!cancelled) commit(step.value);
        }, Math.max(0, earliest - performance.now()));
        return;
      }
    } while (performance.now() < until);
    timer = setTimeout(think, 0);
  }

  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}

type Timeline = {
  frame: Frame;
  effect: Round["effect"];
  elapsed: number;
  impacts: number;
};

function playSequence(track: Timeline, finish: () => void, hit: (count: number) => void, playSfx?: PlaySound) {
  const count = track.frame.table.lastCells.length;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const started = performance.now();
  const timers = new Set<number>();
  function schedule(ms: number, callback: () => void) {
    const id = window.setTimeout(() => {
      if (timers.delete(id)) callback();
    }, Math.max(0, ms - track.elapsed));
    timers.add(id);
  }

  if (track.effect === "clear") {
    if (!track.elapsed) playSfx?.("erase", .31);
    for (let i = track.impacts + 1; i <= count; i++) {
      if (reduced && i < count) continue;
      schedule(reduced ? 60 : hitMs + (i - 1) * staggerMs, () => {
        track.impacts = i;
        playSfx?.("impact", .46);
        hit(i);
      });
    }
  }
  const motion = track.effect === "grow" ? 560 : flightMs + 80 + (count - 1) * staggerMs;
  const discard = track.effect === null || track.effect === "pass";
  schedule(discard ? reduced ? 80 : 270 : reduced ? 180 : motion, finish);
  return () => {
    track.elapsed += performance.now() - started;
    timers.forEach((id) => window.clearTimeout(id));
    timers.clear();
  };
}

export function useRound(start: () => Table, active: boolean, strategy: Strategy, autoEnd: boolean, seed = "0", playSfx?: PlaySound, session?: MatchSession) {
  const progress = useRef<Timeline | null>(null);
  const [state, setState] = useState(() => initial(start));
  const { frame, effect: phase } = state;
  const { table } = frame;
  const { peer, mode = "bot" } = session ?? {};
  const practice = !session;
  const { displayedPlayer: viewing } = getGamePlayers(mode, table.game.turn, session?.viewer ?? null);
  const waiting = table.game.turn !== viewing && table.game.phase === "playing";
  const botTurn = waiting && mode === "bot";
  const effect = state.effect === "pass" ? null : state.effect;
  const passing = state.effect === "pass" || (autoEnd && table.game.phase === "playing" && !botTurn && table.played.length > 0 && !legalMoves(table).length);

  useEffect(() => {
    if (!effect && !passing) progress.current = null;
    if (!active || (!botTurn && !passing && !effect)) return;
    if (!effect && botTurn) {
      return requestBotChoice(table, strategy, seed, (choice) => {
        setState((now) => now.frame === frame ? advance(now, choice) : now);
      });
    }
    if (progress.current?.frame !== frame || progress.current.effect !== phase) {
      progress.current = { frame, effect: phase, elapsed: 0, impacts: 0 };
    }
    const finish = () => setState((now) => now.frame !== frame || now.effect !== phase ? now
      : effect ? { ...now, effect: null } : advance(now, { end: true }, !practice || phase !== "pass"));
    const hit = (hits: number) => setState((now) => now.frame === frame && now.effect === "clear" ? { ...now, hits } : now);
    return playSequence(progress.current, finish, hit, playSfx);
  }, [active, botTurn, passing, effect, table, frame, phase, strategy, seed, playSfx, practice]);

  useEffect(() => {
    const action = peer?.incoming;
    if (!active || !peer || !action || effect || passing || table.game.phase !== "playing") return;
    let current = true;
    const timer = window.setTimeout(() => {
      if (!current) return;
      current = false;
      if (waiting && accepts(peer.match, table, action, other(viewing))) {
        setState((now) => now.frame !== frame || now.effect ? now : "end" in action.command
          ? { ...now, effect: "pass" } : advance(now, action.command, true));
      }
      peer.consume(action);
    }, 0);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [active, peer, effect, passing, table, frame, viewing, waiting]);

  function send(command: Command) {
    if (!active || effect || waiting || passing || table.game.phase !== "playing") return;
    if (mode === "online" && !peer?.send(table, command)) return;
    setState((now) => {
      if (now.frame !== frame || now.effect) return now;
      if ("end" in command && table.played.length && table.unlock === "split") return { ...now, effect: "pass" };
      return advance(now, command, !practice);
    });
  }

  const undo = useCallback(() => {
    if (!practice) return;
    setState((now) => {
      if (now.effect === "pass") return { ...now, effect: null };
      const frame = now.previous.at(-1);
      return frame ? { frame, hits: 0, previous: now.previous.slice(0, -1), effect: null } : now;
    });
  }, [practice]);

  return {
    ...state.frame, hits: state.hits, send, undo, waiting, viewing, passing, collecting: effect === "clear", growing: effect === "grow",
    canUndo: state.previous.length > 0, reset: () => setState(initial(start)),
  };
}
