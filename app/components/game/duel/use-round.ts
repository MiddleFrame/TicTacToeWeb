import { useCallback, useEffect, useRef, useState } from "react";
import { showTime } from "./show-time.ts";
import type { PlaySound } from "../hooks/useGameAudio";
import { duelTiming, flyingCells, movesPiece } from "../damage-flight.ts";
import { finishTurn, play } from "../../../game/duel/battle.ts";
import { legalMoves } from "../../../game/duel/targets.ts";
import { seededSearch, type Strategy } from "../../../game/duel/bot.ts";
import { getGamePlayers } from "../../../game/game-presentation.ts";
import { accepts, type Command } from "../../../game/network-message.ts";
import type { MatchSession } from "./presentation";
import { other, type Move, type Table } from "../../../game/duel/cards.ts";

type Frame = { table: Table; move?: Move };
type Round = { frame: Frame; hits: number; previous: (Frame & { commandCount: number })[]; effect: "clear" | "grow" | "pass" | null; commands: Command[]; first: Table["game"]["turn"] };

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
    first: state.first,
    commands: [...state.commands, command],
    previous: table.game.turn === 1 && !auto ? [...state.previous, { ...state.frame, commandCount: state.commands.length }] : state.previous,
    frame: { table: next, move: "move" in command && !growing ? command.move : undefined },
    effect: growing ? "grow" : next.lastCells.length ? "clear" : null,
  };
}

function initial(start: () => Table): Round {
  const table = start();
  return { frame: { table }, hits: 0, previous: [], effect: null, first: table.game.turn, commands: [] };
}

const reactionMs = 410;

export function requestBotChoice(table: Table, strategy: Strategy, seed: string, commit: (choice: Command) => void, wait = reactionMs) {
  const earliest = performance.now() + wait;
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
  sounded?: boolean;
};

function moveDuration(move?: Move) {
  return movesPiece(move) ? 255 : 230;
}

export function useMoveDelay(frame: Frame, active: boolean) {
  const exposure = useRef({ frame, elapsed: 0, start: 0 });
  useEffect(() => {
    if (!active || !frame.move || frame.table.lastCells.length) return;
    const elapsed = exposure.current.frame === frame ? exposure.current.elapsed : 0;
    const visible = { frame, elapsed, start: performance.now() };
    exposure.current = visible;
    return () => { visible.elapsed += performance.now() - visible.start; };
  }, [active, frame]);
  return useCallback(() => {
    const visible = exposure.current;
    if (visible.frame !== frame || !frame.move || frame.table.lastCells.length) return 0;
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 80 : moveDuration(frame.move);
    return Math.max(0, duration - visible.elapsed - (performance.now() - visible.start));
  }, [frame]);
}

export function playSequence(track: Timeline, finish: () => void, hit: (count: number) => void, playSfx?: PlaySound, bot = false, surface: Element | null = null) {
  const count = flyingCells(track.frame.table).length;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (track.effect === "clear") {
    const motion = duelTiming(count, track.frame.move);
    return showTime(surface, track, reduced ? 330 : motion.finish, /^(lab-flight|lab-impact|lab-hit-out|lab-travel|cross-ink|circle-ink)$/, finish, ms => {
      if (!track.sounded) {
        track.sounded = true;
        playSfx?.("erase", .31);
      }
      const next = reduced ? ms >= 60 ? count : 0 : ms < motion.hit ? 0
        : motion.gap ? Math.min(count, 1 + Math.floor((ms - motion.hit) / motion.gap)) : count;
      if (next <= track.impacts) return;
      track.impacts = next;
      playSfx?.("impact", .46);
      hit(next);
    });
  }
  const pass = bot && (count || !track.frame.move) ? 90 : moveDuration(track.frame.move);
  const duration = track.effect === "grow" ? reduced ? 180 : 560 : reduced ? 80 : pass;
  const started = performance.now();
  let active = true;
  const timer = window.setTimeout(() => {
    if (active) finish();
    active = false;
  }, Math.max(0, duration - track.elapsed));
  return () => {
    active = false;
    track.elapsed += performance.now() - started;
    window.clearTimeout(timer);
  };
}

export function useRound(start: () => Table, active: boolean, strategy: Strategy, autoEnd: boolean, seed = "0", playSfx?: PlaySound, session?: MatchSession) {
  const surface = useRef<HTMLElement>(null);
  const progress = useRef<Timeline | null>(null);
  const thinking = useRef<{ frame: Frame; elapsed: number } | null>(null);
  const [state, setState] = useState(() => initial(start));
  const { frame, effect: phase } = state;
  const { table } = frame;
  const { peer, mode = "bot" } = session ?? {};
  const practice = !session;
  const { displayedPlayer: viewing } = getGamePlayers(mode, table.game.turn, session?.viewer ?? null);
  const waiting = table.game.turn !== viewing && table.game.phase === "playing";
  const botTurn = waiting && mode === "bot";
  const effect = state.effect === "pass" ? null : state.effect;
  const passing = state.effect === "pass" || ((autoEnd || botTurn) && table.game.phase === "playing" && table.played.length > 0 && !legalMoves(table).length);

  useEffect(() => {
    if (!effect && !passing) progress.current = null;
    if (!active || (!botTurn && !passing && !effect)) return;
    if (!effect && botTurn && !passing) {
      if (thinking.current?.frame !== frame) thinking.current = { frame, elapsed: 0 };
      const current = thinking.current;
      const started = performance.now();
      const wait = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 260 : reactionMs;
      const cancel = requestBotChoice(table, strategy, seed, (choice) => {
        setState((now) => now.frame === frame ? advance(now, choice) : now);
      }, Math.max(0, wait - current.elapsed));
      return () => {
        current.elapsed += performance.now() - started;
        cancel();
      };
    }
    if (progress.current?.frame !== frame || progress.current.effect !== phase) {
      progress.current = { frame, effect: phase, elapsed: 0, impacts: 0 };
    }
    const finish = () => setState((now) => now.frame !== frame || now.effect !== phase ? now
      : effect ? { ...now, effect: null } : advance(now, { end: true }, !practice || phase !== "pass"));
    const hit = (hits: number) => setState((now) => now.frame === frame && now.effect === "clear" ? { ...now, hits } : now);
    return playSequence(progress.current, finish, hit, playSfx, botTurn, surface.current);
  }, [active, botTurn, passing, effect, table, frame, phase, strategy, seed, playSfx, practice]);

  const delay = useMoveDelay(frame, active && !!peer);
  const { incoming: action, consume, match } = peer ?? {};
  useEffect(() => {
    if (!active || !match || !consume || !action || effect || passing || table.game.phase !== "playing") return;
    let current = true;
    const timer = window.setTimeout(() => {
      if (!current) return;
      current = false;
      if (waiting && accepts(match, table, action, other(viewing))) {
        setState((now) => now.frame !== frame || now.effect ? now : "end" in action.command
          ? { ...now, effect: "pass" } : advance(now, action.command, true));
      }
      consume(action);
    }, waiting && "move" in action.command ? delay() : 0);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [active, action, consume, match, delay, effect, passing, table, frame, viewing, waiting]);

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
      return frame ? { ...now, frame, hits: 0, commands: now.commands.slice(0, frame.commandCount), previous: now.previous.slice(0, -1), effect: null } : now;
    });
  }, [practice]);

  return {
    first: state.first, commands: state.commands,
    ...state.frame, surface, hits: state.hits, send, undo, waiting, viewing, passing, collecting: effect === "clear", growing: effect === "grow",
    canUndo: state.previous.length > 0, reset: () => setState(initial(start)),
  };
}
