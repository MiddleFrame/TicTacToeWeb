import { useEffect, useRef, useState } from "react";
import type { LeagueClient, LeagueMatch } from "../../../game/league/client";
import type { Frame } from "../../../game/league/match";
import type { RoundPort } from "../duel/play";
import { playSequence, useMoveDelay } from "../duel/use-round";
import type { PlaySound } from "../hooks/useGameAudio";

type Playback = { frame: Frame; effect: "clear" | "grow" | null; hits: number };
const ignore = () => undefined;

export function useLeagueRound(match: LeagueMatch, client: LeagueClient, active: boolean, sound?: PlaySound) {
  const [shown, show] = useState<Playback>(() => ({ frame: match.recent.at(-1)!, effect: null, hits: 0 }));
  const { frame, effect, hits } = shown;
  const { table, step } = frame;
  const { side } = match;
  const latest = match.recent.at(-1)!;
  const successor = match.recent.find(item => item.step === step + 1);
  const next = step < latest.step ? successor ?? latest : undefined;
  const track = useRef<Parameters<typeof playSequence>[0] | null>(null);
  const skip = latest.step - step > 4 || (next && !successor);
  const delay = useMoveDelay(frame, active);

  useEffect(() => {
    if (!active || (!effect && !next)) return;
    if (skip) {
      const timer = window.setTimeout(() => show({ frame: latest, effect: null, hits: 0 }), 0);
      return () => window.clearTimeout(timer);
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
        previous.frame === frame ? { ...previous, hits: count } : previous), sound);
    }
    let current = true;
    const timer = window.setTimeout(() => {
      if (current) finish();
    }, next?.move ? delay() : 0);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [active, delay, effect, frame, latest, next, skip, sound, table]);

  const port: RoundPort = {
    table, move: effect === "grow" ? undefined : frame.move, hits, canUndo: false, undo: ignore, reset: ignore,
    waiting: table.game.turn !== side, viewing: side,
    collecting: effect === "clear", growing: effect === "grow",
    passing: Boolean(next && table.round === next.table.round && table.turnNumber !== next.table.turnNumber),
    send: command => { if (!effect && !next) client.play(match.id, step, command); },
  };
  return { port, current: step === match.step && !effect };
}
