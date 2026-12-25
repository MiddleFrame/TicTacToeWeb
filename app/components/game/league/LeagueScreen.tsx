import { useEffect, useRef, useState, type CSSProperties } from "react";
import { leagueClient, EMPTY_LEAGUE, type LeagueClient, type LeaguePage, type State } from "../../../game/league/client";
import { division } from "../../../game/league/season";
import { RULESET } from "../../../game/league/match";
import { battlePresets, loadout } from "../../../game/duel/catalog";
import { deckList } from "../../../game/duel/cards";
import { useLocalization } from "../../../game/localization";
import { DuelPresentation, useDuelUI } from "../duel/presentation";
import { Sign } from "../duel/ink";
import { MatchmakingAnimation } from "../MatchmakingScreen";
import { BackIcon } from "../Primitives";
import { motionWindow } from "../window-motion";
import type { PlaySound } from "../hooks/useGameAudio";
import type { usePlayerCollection } from "../hooks/usePlayerCollection";
import type { RankPreview } from "../hooks/useMenuRank";
import { LeagueBattle } from "./LeagueBattle";
import { History, Ladder, Season } from "./Season";
import { countdown, date, Medal, seasonLabel, stamp } from "./medal";
import { useTime } from "./use-time";
import "../duel/style.css";
import "../duel/ink.css";
import "../duel/mobile.css";
import "../duel/screen.css";
import "./league.css";

type PlayerAccount = Pick<ReturnType<typeof usePlayerCollection>, "progression" | "accountId" | "googleAvailable"
  | "connectGoogle" | "googleRestore" | "googlePending" | "googleError" | "googlePaused" | "mutationsBlocked"
  | "refreshAfterWrite" | "synchronize" | "cloudReady">;
type Props = {
  account: PlayerAccount; onMenu: () => void; active: boolean; edit: () => void;
  casual?: () => void; playSfx: PlaySound; initial?: LeaguePage;
  preview?: RankPreview; rememberRank: (rank: RankPreview) => void;
};
type Page = LeaguePage | "season";
type HeaderProps = { back: () => void; title: string; busy: boolean };

function Header({ back, title, busy }: HeaderProps) {
  const { en } = useDuelUI();
  return <header className="rank-header">
    <button className="back-button" data-motion-anchor="rank-back" onClick={back} aria-label={en ? "Back" : "Назад"}><BackIcon /></button>
    <h1>{title}</h1>
    {busy && <progress className="rank-loading" aria-label={title} />}
  </header>;
}

function Searching({ queue, state, cancel }: { queue: NonNullable<State["queue"]>; state: State; cancel: () => void }) {
  const { en, deckName, onMenu } = useDuelUI();
  const [leaving, confirm] = useState(false);
  const now = useTime(state.offset);
  return <main {...motionWindow("matchmaking")} className="matchmaking-screen">
    <section className="matchmaking-panel">
      <span className="matchmaking-eyebrow">{en ? "Ranked" : "Рейтинг"} · {deckName(queue.deck.deck)}</span>
      <MatchmakingAnimation failed={!!state.error} matched={false} />
      <div className="matchmaking-copy">
        <h1>{state.error ? en ? "Reconnecting" : "Восстанавливаем связь" : en ? "Finding a player" : "Ищем соперника"}</h1>
        <p>{countdown(now - queue.joined)} · {state.ping} {en ? "ms" : "мс"}</p>
      </div>
      <button className="matchmaking-action" disabled={state.busy} onClick={() => { confirm(true); cancel(); }}>{state.busy
        ? en ? "Stopping…" : "Отменяем…" : en ? "Stop search" : "Отменить поиск"}</button>
      {state.error && (leaving || state.busy) && <>
        <small>{en ? "Stop not confirmed. You can rejoin from the menu." : "Отмена не подтверждена. В матч можно вернуться из меню."}</small>
        <button className="secondary-button" onClick={onMenu}>{en ? "Main menu" : "В меню"}</button>
      </>}
    </section>
  </main>;
}

function Preset({ account, edit }: Pick<Props, "account" | "edit">) {
  const { battle, saveBuild } = account.progression;
  const { en, deckName } = useDuelUI();
  const { deck } = loadout(battle, "x");
  const presets = battlePresets(battle, "x", deck);
  const position = deckList.indexOf(deck);
  const change = (n: number) => saveBuild({ seat: "x", deck: deckList[(position + n + deckList.length) % deckList.length] });
  const switchBuild = () => saveBuild({ seat: "x", deck, presets: { ...presets, index: presets.index ? 0 : 1 } });
  return <div className="rank-build">
    <button disabled={account.mutationsBlocked} aria-label={en ? "Previous deck" : "Предыдущая колода"} onClick={() => change(-1)}>‹</button>
    <button key={deck} onClick={edit} className="rank-selected" aria-label={(en ? "Edit deck" : "Изменить колоду") + " · " + deckName(deck)}>
      <Sign side={1} ink={deck === "basic" ? "" : deck} /><b>{deckName(deck)}</b>
    </button>
    <button className="rank-preset" disabled={account.mutationsBlocked} onClick={switchBuild}>
      {en ? "Build" : "Сборка"} {presets.index + 1} ⇄
    </button>
    <button disabled={account.mutationsBlocked} aria-label={en ? "Next deck" : "Следующая колода"} onClick={() => change(1)}>›</button>
  </div>;
}

function message(error: string | undefined, en: boolean) {
  switch (error) {
    case "invalid-build": return en ? "Sync this deck first." : "Сначала синхронизируйте колоду.";
    case "season-closed": return en ? "Season over." : "Сезон закончился.";
    case "update-required": return en ? "Update the game to play ranked." : "Для рейтинга обновите игру.";
    case "rate-limited": return en ? "Please wait a moment." : "Сделайте небольшую паузу.";
    case "queue-full": return en ? "Queue full. Try again soon." : "Поиск сейчас занят. Попробуйте чуть позже.";
    default: return en ? "Season offline" : "Нет связи с сезоном";
  }
}

function Actions({ account, state, client, casual }: Pick<Props, "account" | "casual"> & { state: State; client: LeagueClient | null }) {
  const { en } = useDuelUI();
  const { profile, busy } = state;
  const now = useTime(state.offset);
  const linked = profile?.linked;
  const cooldown = (profile?.until ?? 0) - now;
  const locked = !profile?.active || cooldown > 0;
  const update = profile && profile.rules !== RULESET;
  return <div className="rank-actions">
    {profile && !state.error ? linked ? <>
      <button className="primary-button" disabled={busy || locked || account.mutationsBlocked || !account.cloudReady || update}
        onClick={() => client?.search(loadout(account.progression.battle, "x"))}>
        {cooldown > 0 ? countdown(cooldown) : en ? "Play ranked" : "Играть на рейтинг"}
      </button>
      <small>{update ? message("update-required", en)
        : cooldown > 0 ? en ? "Break after early exits" : "Перерыв после досрочных выходов"
        : locked ? en ? "Ranked games are closed." : "Рейтинговые игры закрыты."
        : en ? "60 seconds per turn · First to two wins" : "60 секунд на ход · До двух побед"}</small>
    </> : <>
      {account.googleAvailable && <button className="primary-button" disabled={account.googlePending || account.googlePaused}
        onClick={() => void account.connectGoogle()}>{account.googleRestore ? en ? "Restore profile" : "Восстановить профиль"
          : en ? "Link Google" : "Привязать Google"}</button>}
      <small>{en ? "Ranked needs a linked profile. Link Google in the Android game." :
        "Для рейтинга привяжите Google в Android-версии игры."}</small>
    </> : <button className="secondary-button" disabled={busy} onClick={() => {
      if (!account.cloudReady) void account.synchronize();
      client?.retry();
    }}>{busy ? en ? "Ranked" : "Рейтинг" : message(state.error, en) + (en ? " · Retry" : " · Повторить")}</button>}
    {!profile && busy && <small aria-hidden="true" />}
    {account.googleError && <small role="alert">{en ? "Could not link Google." : "Не удалось привязать Google."}</small>}
    {casual && <button className="secondary-button" disabled={busy && !!profile} onClick={casual}>{en ? "Casual game" : "Без рейтинга"}</button>}
  </div>;
}

function Hub({ account, active, onMenu, casual, edit, initial = "lobby", preview, rememberRank }: Props) {
  const { en, playSfx } = useDuelUI();
  const { accountId, refreshAfterWrite, googlePending } = account;
  const [page, change] = useState<Page>(initial);
  const [state, display] = useState(EMPTY_LEAGUE);
  const [present, reveal] = useState(accountId === "local");
  const current = useRef<LeagueClient | null>(null);
  const [client, setClient] = useState<LeagueClient | null>(null);

  useEffect(() => {
    if (accountId === "local" || googlePending) return;
    const link = leagueClient(accountId, display, () => { void refreshAfterWrite(); });
    current.current = link;
    const online = () => link.retry();
    window.addEventListener("online", online);
    const show = window.setTimeout(() => reveal(true), 260);
    const start = window.setTimeout(() => {
      setClient(link);
      link.load(initial);
    }, 0);
    return () => {
      window.clearTimeout(start);
      window.clearTimeout(show);
      window.removeEventListener("online", online);
      current.current = null;
      link.close();
    };
  }, [accountId, refreshAfterWrite, googlePending, initial]);
  useEffect(() => { current.current?.suspend(!active); }, [active, accountId, googlePending]);

  const { match, profile, queue } = state;
  const verified = profile?.linked;
  const rating = profile?.rank.rating;
  const games = profile?.rank.games;
  useEffect(() => {
    if (verified && rating !== undefined && games !== undefined) rememberRank({ owner: accountId, rating, games });
  }, [accountId, verified, rating, games, rememberRank]);

  function open(next: Page) {
    change(next);
    if (next !== "season") client?.load(next);
  }
  const home = () => open("lobby");
  if (client && match) return <LeagueBattle key={match.id} state={state} client={client} match={match}
    progression={account.progression} done={home} />;
  if (client && queue) return <Searching state={state} queue={queue} cancel={() => client.leave()} />;
  if (!present && !profile && !state.error && !googlePending) {
    return <main {...motionWindow("loading")} className="rank-fold" aria-hidden="true" />;
  }

  const label = {
    lobby: en ? "Multiplayer" : "Мультиплеер",
    season: en ? "Rewards" : "Награды", ladder: en ? "Leaderboard" : "Рейтинг", history: en ? "Matches" : "Матчи",
  };
  const wins = profile?.rank.wins;
  const end = profile?.season.end;
  const lobby = page === "lobby";
  return <main key={page} {...motionWindow(lobby ? "league" : "season")} className="duel-home rank-home"
    onClickCapture={() => playSfx?.("click", .31)}>
    <section className={lobby ? "rank-hub" : "rank-book"}>
      <Header title={label[page]} busy={!lobby && state.busy} back={lobby || page === initial ? onMenu : home} />
      {lobby ? <>
        <button className="rank-title" onClick={() => open("season")} disabled={!profile || state.busy}>
          <span>{seasonLabel(profile?.season, en)}</span>
          <span data-motion-anchor="rank-medal"><Medal games={games ?? preview?.games ?? 0} tier={division(rating ?? preview?.rating ?? 1500).tier} /></span>
          <strong>{profile ? stamp(profile.rank.rating, profile.rank.games, en, profile.rank.complete) : en ? "Play online" : "Игра по сети"}</strong>
          <small>{rating && profile ? rating + " · " + wins + (en ? " W / " : " В / ") + profile.rank.losses + (en ? " L" : " П")
            : en ? "Two players · One board" : "Два игрока · Одно поле"}</small>
        </button>
        <Preset account={account} edit={edit} />
        {account.progression.error && <p role="alert">{en ? "Could not save your build." : "Не удалось сохранить сборку."}</p>}
        <Actions account={account} state={state} client={client} casual={casual} />
        <nav>{(["ladder", "season", "history"] as const).map((value, i) => <button key={value}
          style={{ "--order": i } as CSSProperties} disabled={!profile || state.busy} onClick={() => open(value)}>{label[value]}</button>)}</nav>
        <small>{end ? (en ? "Until " : "До ") + date(end, en) + " · " + state.ping + (en ? " ms" : " мс") : null}</small>
      </> : <>
        {page === "ladder" && <Ladder state={state} lobby={home} preview={preview} />}
        {state.error && <button className="secondary-button" onClick={() => client?.retry()}>{message(state.error, en)} ↻</button>}
        {page === "history" && <History rows={state.history} />}
        {page === "season" && profile && <Season profile={profile} />}
        {!state.busy && !profile && !state.error && <p>{message(undefined, en)}</p>}
      </>}
    </section>
  </main>;
}

export function LeagueScreen(props: Props) {
  const { language } = useLocalization();
  return <DuelPresentation.Provider value={{ en: language === "en", active: props.active, playSfx: props.playSfx,
      league: props.account.progression.passes, onMenu: props.onMenu }}>
    <Hub key={props.account.accountId} {...props} />
  </DuelPresentation.Provider>;
}
