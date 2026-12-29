import { useEffect, useRef, useState } from "react";
import type { LeagueClient, LeagueMatch } from "../../../game/league/client";
import type { Frame } from "../../../game/league/match";
import type { RoundPort } from "../duel/play";
import { playSequence, useMoveDelay } from "../duel/use-round";
import type { PlaySound } from "../hooks/useGameAudio";

type Playback = { frame: Frame; effect: "clear" | "grow" | null; hits: number; presented?: boolean };
const ignore = () => undefined;

function resume(recent: Frame[], after = -1): Playback {
  const latest = recent.at(-1)!;
  const ending = latest.table.game.phase === "playing" && recent.slice().reverse().find(item =>
    item.step > after && item.table.game.phase === "round-over");
  const previous = recent.at(-2);
  const passed = !latest.move && !latest.table.lastCells.length && previous && previous.step > after && previous.table.lastCells.length
    && previous.table.round === latest.table.round && previous.table.turnNumber + 1 === latest.table.turnNumber;
  const frame = ending || (passed ? previous : latest);
  return { frame, effect: frame.table.lastCells.length ? "clear" : null, hits: 0 };
}

export function useLeagueRound(match: LeagueMatch, client: LeagueClient, active: boolean, sound?: PlaySound) {
  const surface = useRef<HTMLElement>(null);
  const [shown, show] = useState<Playback>(() => resume(match.recent));
  const { frame, effect, hits } = shown;
  const { table, step } = frame;
  const { side } = match;
  const latest = match.recent.at(-1)!;
  const successor = match.recent.find(item => item.step === step + 1);
  const next = step < latest.step ? successor ?? latest : undefined;
  const track = useRef<Parameters<typeof playSequence>[0] | null>(null);
  const skip = latest.step - step > 4 || (next && !successor);
  const delay = useMoveDelay(frame, active);
  const holding = !match.finish && table.game.phase === "round-over" && !shown.presented;

  useEffect(() => {
    if (!active || (!effect && (!next || holding))) return;
    if (skip && !effect) {
      let active = true;
      const timer = window.setTimeout(() => {
        if (active) show(previous => previous.frame === frame ? resume(match.recent, frame.step) : previous);
      }, 0);
      return () => {
        active = false;
        window.clearTimeout(timer);
      };
    }
    const finish = () => show(previous => {
      if (previous.frame !== frame) return previous;
      if (effect) return { ...previous, effect: null };
      if (!next) return previous;
      const growth = next.table.round === table.round && next.table.game.size > table.game.size;
      const stage = growth ? "grow" : next.table.lastCells.length ? "clear" : null;
      return { frame: next, effect: stage, hits: 0 };
    });
    if (effect || next && next.table.turnNumber !== table.turnNumber && next.table.round === table.round) {
      const phase = effect ?? "pass";
      if (track.current?.frame !== frame || track.current.effect !== phase) {
        track.current = { frame, effect: phase, elapsed: 0, impacts: 0 };
      }
      return playSequence(track.current, finish, count => show(previous =>
        previous.frame === frame ? { ...previous, hits: count } : previous), sound, false, surface.current);
    }
    let current = true;
    const timer = window.setTimeout(() => {
      if (current) finish();
    }, next?.move ? delay() : 0);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [active, delay, effect, frame, holding, match.recent, next, skip, sound, table]);

  const port: RoundPort = {
    surface, table, move: effect === "grow" ? undefined : frame.move, hits, canUndo: false, undo: ignore, reset: ignore,
    waiting: table.game.turn !== side, viewing: side,
    collecting: effect === "clear", growing: effect === "grow",
    passing: Boolean(next && table.round === next.table.round && table.turnNumber !== next.table.turnNumber),
    send: command => { if (!effect && !next) client.play(match.id, step, command); },
  };
  const presented = () => show(previous => previous.frame === frame ? { ...previous, presented: true } : previous);
  return { port, current: step === match.step && !effect, presenting: holding && !effect, presented };
}
