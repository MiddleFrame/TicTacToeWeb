import { useState } from "react";
import type { LeagueClient, LeagueMatch, State } from "../../../game/league/client";
import { ROUND_MS, TURN_MS } from "../../../game/league/match";
import { division } from "../../../game/league/season";
import { ResultAnimation } from "../GameOverlays";
import { Outcome, Sheet } from "../duel/dialogs";
import { PlaySurface } from "../duel/play";
import { useDuelUI } from "../duel/presentation";
import { RoundExperience } from "../RoundExperience";
import type { useElementProgression } from "../hooks/useElementProgression";
import { countdown, delta, Medal, stamp } from "./medal";
import { useLeagueRound } from "./use-league-round";
import { useTime } from "./use-time";

type Props = {
  match: LeagueMatch;
  state: State;
  progression: ReturnType<typeof useElementProgression>;
  client: LeagueClient;
  done: () => void;
};

function Time({ state, match }: Pick<Props, "state" | "match">) {
  const { en } = useDuelUI();
  const now = useTime(state.offset);
  const limit = match.recent.at(-1)?.table.game.phase === "round-over" ? ROUND_MS : TURN_MS;
  const left = Math.min(limit, match.due - now);
  const message = state.error ? en ? "Reconnecting" : "Нет связи"
    : match.reconnecting === match.side ? en ? "Extra time" : "Резерв"
    : !match.online ? en ? "Away" : "Вне сети" : "";
  return <small className="rank-time" data-low={left <= 10_000 || undefined}>
    {message && message + " · "}{countdown(left)}
  </small>;
}

export function LeagueBattle({ state, match, progression, client, done }: Props) {
  const { en, active, playSfx, onMenu } = useDuelUI();
  const [leaving, confirm] = useState<number | null>(null);
  const latest = match.recent.at(-1)!.table;
  const pause = leaving === latest.round && !match.finish && latest.game.phase === "playing";
  const { port, current, presenting, presented } = useLeagueRound(match, client, active && !pause, playSfx);
  const { game, round } = port.table;
  const result = match.result;
  const more = !result && game.phase === "round-over";
  const ended = presenting || (current && (more || Boolean(result)));
  const winner = result ? result.winner : game.roundWinner;
  const win = winner === match.side;
  const title = match.finish === "aborted" ? en ? "Match cancelled" : "Матч отменён"
    : !winner ? en ? "Draw" : "Ничья"
    : win ? more ? en ? "Round won!" : "Раунд за вами!" : en ? "Victory!" : "Победа!"
      : more ? en ? "Round lost" : "Раунд за соперником" : en ? "Defeat" : "Поражение";
  const awards = match.awards[round-1];
  const rank = state.profile?.rank;
  const disabled = !current || state.busy || !!state.error || game.phase !== "playing";

  return <>
    <PlaySurface key={round} visible paused={pause} round={port} blocked={disabled}
      open={() => confirm(round)} previewLooks={[]} swapMode={done} advance={done}
      clock={<Time state={state} match={match} />} />
    {pause && <Sheet title={en ? "Ranked match" : "Матч на рейтинг"} back={() => confirm(null)}>
      <p>{en ? "Opponent" : "Соперник"} · {match.opponent}</p>
      <p>{en ? "The clock keeps running. Surrender counts as a loss." :
        "Время хода идёт. Если сдадитесь, засчитаем поражение."}</p>
      <Time state={state} match={match} />
      <button className="primary-button" onClick={() => confirm(null)}>{en ? "Keep playing" : "Вернуться к игре"}</button>
      {state.error ? <button className="secondary-button" onClick={onMenu}>{en ? "Main menu · clock runs" : "В меню · время идёт"}</button>
        : <button className="secondary-button" disabled={disabled}
        onClick={() => { if (client.play(match.id, match.step, { resign: true })) confirm(null); }}>
        {en ? "Surrender" : "Сдаться"}</button>}
    </Sheet>}
    {ended && <Outcome key={more ? round : "final"} onPresented={more ? presented : undefined} title={title} nextTitle={more ? (en ? "Round " : "Раунд ") + (round + 1) : title}
      game={game} intro={match.finish !== "aborted" &&
        <ResultAnimation tone={!winner ? "draw" : win ? "victory" : "defeat"} winner={winner} />}
      receipt={awards || result?.coins ? stage => <RoundExperience stage={stage}
        result={{ awards: awards ?? [], pending: false, failed: false, retry: () => undefined }}
        progression={progression} wallet={result?.wallet} coins={result?.coins}
        draw={!game.roundWinner && !!awards} automatic /> : undefined}>
      {match.finish === "timeout" && <p>{win ? en ? "Opponent ran out of time." : "У соперника закончилось время."
        : en ? "Time ran out." : "Время хода закончилось."}</p>}
      {match.finish === "resign" && <p>{win ? en ? "Opponent surrendered." : "Соперник сдался."
        : en ? "You surrendered." : "Вы сдались."}</p>}
      {result && (match.finish === "aborted" ? <p>{en ? "Rating unchanged." : "Рейтинг не изменился."}</p> :
        <div className="rank-earned"><Medal tier={division(result.after).tier} games={rank?.games ?? 0} />
          <div><b>{stamp(result.after, rank?.games ?? 0, en, rank?.complete)}</b>
            <strong>{result.after} <span data-loss={result.after < result.before || undefined}>{delta(result.before, result.after)}</span></strong>
          </div>
        </div>)}
      {result ? <button className="primary-button" onClick={done}>{en ? "Back to season" : "К сезону"}</button>
        : state.error ? <button className="secondary-button" onClick={onMenu}>{en ? "Main menu · clock runs" : "В меню · время идёт"}</button>
        : <small className="rank-next">{en ? "Starts in " : "Начало через "}<Time state={state} match={match} /></small>}
    </Outcome>}
  </>;
}
