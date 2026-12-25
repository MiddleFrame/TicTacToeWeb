import type { BoardRank, Profile, RecordView, State } from "../../../game/league/client";
import { division, LEAGUES, PLACEMENTS, REVIEW_MS, seasonCoins, TOP_GAMES, WEEKLY_GOALS } from "../../../game/league/season";
import { useDuelUI } from "../duel/presentation";
import { countdown, date, delta, leagueName, Medal, seasonLabel, stamp, tierName } from "./medal";

function Goal({ text, score, needed }: { text: string; score: number; needed: number }) {
  const { en } = useDuelUI();
  return <div className="rank-goal">
    <strong>{text}</strong>
    <div><progress max={needed} value={Math.min(needed, score)} aria-label={text} />
      <span>{Math.min(needed, score)} / {needed}</span></div>
    <b>{score >= needed ? en ? "Received" : "Получено" : "+" + WEEKLY_GOALS.coins}</b>
  </div>;
}

export function Season({ profile }: { profile: Profile }) {
  const { en } = useDuelUI();
  const { season, rank, weekly, medals, review, badges } = profile;
  const leaderBonus = (place: number) => "+" + seasonCoins(-1, place);
  const goals = WEEKLY_GOALS;
  return <>
    <h2>{en ? "Week " : "Неделя "}{season.week} / 8</h2>
    <Goal text={en ? "Finish " + goals.played + " matches" : "Завершить " + goals.played + " матчей"} score={weekly.played} needed={goals.played} />
    <Goal text={en ? "Win " + goals.wins + " matches" : "Выиграть " + goals.wins + " матча"} score={weekly.wins} needed={goals.wins} />
    <p>{en ? "Only ranked matches played to the end count. Coins arrive automatically."
      : "В зачёт идут рейтинговые матчи до конца, без сдачи и тайм-аута. Монеты зачисляются сразу."}</p>
    <h2>{en ? "Best league" : "Лучшая лига"}</h2>
    <div className="rank-levels">{LEAGUES.map((name, i) => <div key={name} data-best={rank.best === i || undefined}>
      <Medal tier={i} /><b>{tierName(i, en)}</b><span>+{seasonCoins(i, null)}</span>
    </div>)}</div>
    <p>{en ? "Complete " + PLACEMENTS + " placements with at least one match decided by score to enter the ladder. You keep the reward for your highest league."
      : "Сыграйте " + PLACEMENTS + " матчей для калибровки. Хотя бы один нужно завершить по счёту. Награда за лучшую лигу сохранится, даже если спуститесь ниже."}</p>
    <h2>{en ? "Final top 100" : "Итоговый топ-100"}</h2>
    <div className="rank-podium">
      {[[1,"1"], [10,"2–10"], [100,"11–100"]].map(([n,label]) =>
        <div key={n}><b>№ {label}</b><span>{leaderBonus(Number(n))}</span></div>)}
    </div>
    <p>{en ? "Play " + TOP_GAMES + " matches to the end for a top bonus. Master requires 5 in the last 14 days."
      : "Для бонуса за место сыграйте до конца " + TOP_GAMES + " матчей. В лиге «Мастер» для места в таблице нужны 5 таких матчей за последние 14 дней."}</p>
    <p>{en ? "Completed" : "Завершено"} · {rank.complete} / {TOP_GAMES}</p>
    <p>{en ? "New matches close 45 minutes before " : "Новые матчи перестанут начинаться за 45 минут до "}
      {date(season.end, en)} 00:00 UTC. {en ? "Rewards after a 72-hour review. Collection paths carry over."
        : "Награды придут после 72 часов проверки. Прогресс коллекций останется."}</p>
    {review && <p>{en ? "Previous season in review until " : "Проверка прошлого сезона до "}{date(review.closes + REVIEW_MS, en)}</p>}
    {!!badges.length && <>
      <h2>{en ? "Your medals" : "Ваши медали"}</h2>
      <div className="rank-levels">{badges.map(b => <div key={b.tier}>
        <Medal tier={b.tier} /><b>{tierName(b.tier, en)}</b>
        <small>{en ? "Season" : "Сезон"} {b.season.split("-")[1]}<br />{date(b.earned, en)}</small>
      </div>)}</div>
      <p>{en ? "Medals stay with you after each season." : "Все заработанные медали останутся у вас после смены сезона."}</p>
    </>}
    {!!medals.length && <>
      <h2>{en ? "Season results" : "Итоги сезонов"}</h2>
      {medals.map(m => <div className="rank-earned" key={m.season}>
        <Medal tier={m.best} place={m.place} /><div><b>{en ? "Season" : "Сезон"} {m.season.split("-")[1]} · {tierName(m.best, en)}</b>
          <strong>{m.place ? "№ " + m.place + " · " : ""}+{m.coins}</strong></div>
      </div>)}
    </>}
  </>;
}

function Players({ places, code }: { places: BoardRank[]; code: string }) {
  const { en } = useDuelUI();
  return <ol className="rank-players">
    {places.map(entry => <li key={entry.code} data-me={code === entry.code || undefined}>
      <b>{entry.place}</b><div>{entry.code === code ? en ? "You" : "Вы" : entry.code}
        <small>{leagueName(entry.rating, en)}</small></div>
      <strong>{entry.rating}</strong>
    </li>)}
  </ol>;
}

export function Ladder({ state, lobby, preview }: {
  state: State; lobby: () => void; preview?: Pick<Profile["rank"], "games" | "rating">;
}) {
  const { en } = useDuelUI();
  const { profile } = state;
  const rank = profile?.rank ?? preview ?? { games: 0, rating: 1500 };
  const { place, places } = state.ladder ?? { place: null, places: [] };
  const top = places.filter(row => row.place <= 100);
  const calibrating = rank.games < PLACEMENTS || !profile?.rank.complete;
  return <>
    <div className="rank-placement">
      <span>{seasonLabel(profile?.season, en)}</span>
      <span data-motion-anchor="rank-medal"><Medal tier={division(rank.rating).tier} games={rank.games} /></span>
      {profile && <strong>{profile.linked ? stamp(rank.rating, rank.games, en, profile.rank.complete) : en ? "Play ranked" : "Игра на рейтинг"}</strong>}
      {!profile ? null : !profile.linked ? <p>{en ? "Link Google in the Android game to enter the season." : "Для участия в сезоне привяжите Google в игре на Android."}</p>
        : calibrating ? <p>{en ? "Play " + PLACEMENTS + " ranked matches to enter the ladder. Finish at least one by score."
          : "Для места в таблице сыграйте " + PLACEMENTS + " рейтинговых матчей. Хотя бы один завершите по счёту."}</p>
        : !state.ladder ? <p>{rank.rating}</p>
        : <p>{place ? (en ? "Your place" : "Ваше место") + " · " + place : en ? "Outside the table" : "Пока вне таблицы"} · {rank.rating}</p>}
      {profile && <button className="secondary-button" onClick={lobby}>{en ? "Choose deck and mode" : "Выбрать колоду и режим"}</button>}
    </div>
    {profile && place && place > 100 && <Players code={profile.code} places={places.filter(row => Math.abs(row.place - place) <= 2)} />}
    {!state.ladder || !profile ? null : !top.length ? <p className="rank-empty">{en ? "The first players to finish placements will appear here." : "Здесь появятся первые игроки, прошедшие калибровку."}</p>
      : <><h2>{en ? "Top 100" : "Топ-100"}</h2><Players code={profile.code} places={top} /></>}
  </>;
}

function Record({ row }: { row: RecordView }) {
  const { en, name, deckName } = useDuelUI();
  const { winner, side, rounds, before, after, reason } = row;
  const other = side === 1 ? 2 : 1;
  const removed = en ? "Deleted player" : "Игрок удалён";
  const deck = (seat: 1 | 2) => row.builds[seat] ? deckName(row.builds[seat].deck) : removed;
  const outcome = reason === "aborted" ? en ? "Cancelled" : "Отменён"
    : !winner ? en ? "Draw" : "Ничья" : winner === side ? en ? "Win" : "Победа" : en ? "Loss" : "Поражение";
  const method = reason === "resign" ? en ? "Surrender" : "Сдача" : reason === "timeout" ? en ? "Timeout" : "Тайм-аут"
    : reason === "aborted" ? en ? "No result" : "Без результата" : en ? "Score" : "По счёту";
  const score = (n: number) => rounds.filter(winner => winner === n).length;
  return <details className="rank-record">
    <summary>
      <Medal tier={division(after).tier} />
      <span><b>{outcome}{reason !== "aborted" && " · "}{reason === "score" ? score(side) + " – " + score(3 - side)
        : reason === "aborted" ? "" : method}</b>
        <small>{deck(side)} / {deck(other)}</small>
      </span>
      <strong>{delta(before, after)}<small>{after}</small></strong>
    </summary>
    <p>{date(row.ended, en)} · {countdown(row.ended - row.opened)} · {en ? "Season" : "Сезон"} {row.season.split("-").at(-1)}</p>
    <p>{en ? "Rounds" : "Раунды"} {score(side)} – {score(3 - side)} · {before} → {after}</p>
    <small>{en ? "Ranked · Rules " : "Рейтинг · Правила "}{row.rules}</small>
    {([side, other] as const).map(seat => row.builds[seat] && <div key={seat}>
      <b>{seat === side ? en ? "You" : "Вы" : row.opponent} · {seat === 1 ? "X" : "O"} · {deck(seat)}</b>
      {row.builds[seat].build.map((group,i) => <p key={i}>{i ? "II" : "I"} · {group.map(name).join(", ")}</p>)}
    </div>)}
  </details>;
}

export function History({ rows }: { rows: RecordView[] | undefined }) {
  const { en } = useDuelUI();
  if (!rows) return null;
  return rows.length ? rows.map(row => <Record row={row} key={row.id} />)
    : <p>{en ? "Your last 50 ranked matches will appear here." : "Здесь будут 50 последних рейтинговых матчей."}</p>;
}
