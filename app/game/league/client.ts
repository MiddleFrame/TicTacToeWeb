import { RULESET, matchesRules, supportedRules, type BoardView, type Finish, type MatchOrder, type Orders, type Pair } from "./match.ts";
import type { Player } from "../engine.ts";
import type { Loadout } from "../duel/catalog.ts";
import type { XpAward } from "../element-progression.ts";
import type { Season } from "./season.ts";
import { apiRequest } from "../player-progress-client";
import { ProgressRequestError, progressRetryDelay } from "../progress-request-error.ts";

export type RecordView = {
  id: string; season: string; rules: string; opened: number; ended: number; reason: Finish;
  side: Player; winner: Player | null; rounds: Array<Player | null>; before: number; after: number;
  coins: number; opponent: string | null; builds: Partial<Pair<Loadout>>; awards: XpAward[][];
};

export type LeagueMatch = BoardView & {
  opponent: string; online: boolean; awards: XpAward[][]; result: (RecordView & { wallet?: number }) | null;
};

export type Profile = {
  season: Season; rules: string; code: string; linked: boolean; active: boolean; until: number;
  rank: { rating: number; games: number; wins: number; losses: number; complete: number; best: number };
  weekly: { played: number; wins: number; coins: number };
  badges: Array<{ season: string; tier: number; earned: number }>;
  medals: Array<{ season: string; best: number; place: number | null; coins: number; awarded: number }>;
  review: { id: string; closes: number; best: number } | null;
};

export type BoardRank = { place: number; code: string; rating: number; games: number };
export type LeaguePage = "lobby" | "ladder" | "history";
type Query = LeaguePage | "tick";
type Request = { action: "search"; deck: Loadout; rules: string; season: string; region: string; ping: number }
  | { action: "leave"; ticket: string }
  | { action: "play"; order: MatchOrder };
type Body = Request & { owner: string; v: 1; id: string };
type Data = {
  match: LeagueMatch | null;
  queue: { deck: Loadout; joined: number; ticket: string } | null;
  profile?: Profile;
  ladder?: { places: BoardRank[]; place: number | null };
  history?: RecordView[];
};

type Reply = Data & { owner: string; v: 1; now: number; accepted: string | null };
export type State = Data & { busy: boolean; error?: string; offset: number; ping: number };
export const EMPTY_LEAGUE: State = { queue: null, match: null, busy: false, offset: 0, ping: 0 };

function mergeMatch(previous: LeagueMatch | null, next: LeagueMatch | null) {
  if (!next) return null;
  if (!supportedRules(next.rules) || !Array.isArray(next.recent) || next.recent.some(frame => !matchesRules(next.rules, frame.table)) ||
    ![1, 2].includes(next.side)) throw new ProgressRequestError("update-required", 409);
  if (!previous || previous.id !== next.id) {
    if (next.recent.at(-1)?.step !== next.step) throw new Error("incomplete-frame");
    return next;
  }
  if (next.rules !== previous.rules || next.side !== previous.side || next.step < previous.step) throw new Error("stale-frame");
  if (next.step === previous.step) return { ...next, recent: previous.recent };
  if (next.recent.at(-1)?.step !== next.step || next.recent[0].step <= previous.step) throw new Error("incomplete-frame");
  return { ...next, recent: [...previous.recent, ...next.recent].slice(-10) };
}

function locationGroup() {
  const offset = new Date().getTimezoneOffset();
  return offset >= 180 ? "west" : offset <= -300 ? "east" : "eu";
}

export function leagueClient(owner: string, publish: (state: State) => void, refresh: () => void) {
  let state = EMPTY_LEAGUE;
  let flight: AbortController | undefined;
  let timer: number | undefined;
  let pending: Body | undefined;
  let failures = 0;
  let blockedUntil = 0;
  let closed = false;
  let background = false;
  let lastPage: Query = "lobby";

  function change(patch: Partial<State>) {
    if (closed) return;
    state = { ...state, ...patch };
    publish(state);
  }

  function cancel() {
    window.clearTimeout(timer);
    timer = undefined;
    flight?.abort();
    flight = undefined;
  }

  function later(query: Query, delay: number) {
    if (closed || background) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = undefined;
      void get(query);
    }, Math.min(delay, 2_147_483_647));
  }

  async function get(query: Query) {
    if (closed || background) return;
    cancel();
    if (pending?.action === "search" && state.queue && Date.now() + state.offset - state.queue.joined >= 15_000) {
      pending = { action: "leave", owner, v: 1, id: crypto.randomUUID(), ticket: pending.id };
      change({ busy: true });
    }
    lastPage = query;
    if (Date.now() < blockedUntil) return later(query, blockedUntil - Date.now());
    const ac = new AbortController();
    flight = ac;
    const valid = () => !closed && ac === flight && !ac.signal.aborted;
    const command = pending;
    const { match, queue } = state;
    const params = new URLSearchParams({ view: query, rules: RULESET });
    if (match) {
      params.set("match", match.id);
      params.set("since", String(match.step));
    }
    if (queue) params.set("ticket", queue.ticket);
    if (command || query !== "tick") change({ busy: command?.action !== "search", error: queue ? state.error : undefined });
    const start = Date.now();
    try {
      const result = await apiRequest<Reply>("/api/league?" + params, {
        signal: ac.signal, ...(command ? { method: "POST", body: JSON.stringify(command) } : {}),
      });
      if (!valid()) return;
      if (result.owner !== owner || result.accepted !== (command?.id ?? null) || result.v !== 1 ||
          !Number.isSafeInteger(result.now)) throw new ProgressRequestError("account-changed", 409);
      const next = mergeMatch(match, result.match);
      const ping = Math.max(0, Math.min(10_000, Date.now() - start));
      const priorMedal = state.profile?.medals[0]?.season;
      pending = undefined;
      failures = blockedUntil = 0;
      change({ profile: result.profile ?? state.profile, match: next, queue: result.queue, busy: false,
        ping, offset: result.now + Math.floor(ping / 2) - Date.now(), error: undefined,
        ...(result.ladder ? { ladder: result.ladder } : {}), ...(result.history ? { history: result.history } : {}) });
      if ((next?.finish && !match?.finish) || next && next.rounds.length > (match?.rounds.length ?? 0)
          || result.profile?.medals[0]?.season && priorMedal !== result.profile.medals[0].season) refresh();
      if (next && !next.finish) later("tick", 1000);
      else if (result.queue) later("tick", 2100);
    } catch (error) {
      if (!valid()) return;
      const code = error instanceof ProgressRequestError ? error.message : "unavailable";
      const wait = progressRetryDelay(error, failures++);
      if (wait !== null) {
        if (error instanceof ProgressRequestError && (error.status === 429 || error.retryAfterMs !== null)) {
          blockedUntil = Date.now() + (error.retryAfterMs ?? wait);
        }
        change({ busy: !!pending && pending.action !== "search", error: code });
        if (match || queue || pending || failures <= 3) later(query, wait);
      } else {
        pending = undefined;
        change({ busy: false, error: code, ...(command?.action === "search" ? { queue: null } : {}) });
        if (["stale-order", "already-playing", "season-closed", "rank-suspended"].includes(code)) later("lobby", 100);
      }
    } finally {
      if (valid()) flight = undefined;
    }
  }

  function send(command: Request) {
    if (closed || background) return false;
    if (command.action === "leave") {
      if (pending && pending.action !== "search") return false;
    } else if (pending || Date.now() < blockedUntil) return false;
    pending = { ...command, owner, v: 1, id: crypto.randomUUID() };
    if (command.action === "search") {
      change({ queue: { ticket: pending.id, deck: command.deck, joined: Date.now() + state.offset } });
    } else if (command.action === "leave") change({ busy: true });
    void get("tick");
    return true;
  }

  return {
    load(page: LeaguePage = "lobby") {
      if (pending) return;
      if (state.match?.finish || state.ladder || state.history) {
        change({ match: state.match?.finish ? null : state.match, ladder: undefined, history: undefined });
      }
      void get(page);
    },
    search(deck: Loadout) {
      if (!state.profile?.linked || !state.profile.active || state.queue || state.match) return false;
      return send({ action: "search", rules: RULESET, season: state.profile.season.id, region: locationGroup(), ping: state.ping, deck });
    },
    leave() { return state.queue && send({ action: "leave", ticket: state.queue.ticket }); },
    play(id: string, step: number, command: Orders) {
      if (!state.match || state.match.finish || state.match.id !== id || state.match.step !== step) return false;
      return send({ action: "play", order: { v: 1, match: id, step, command } });
    },
    retry() { void get(lastPage); },
    suspend(value: boolean) {
      if (value === background || closed) return;
      background = value;
      if (value) cancel();
      else void get(lastPage);
    },
    close() {
      closed = true;
      cancel();
    },
  };
}

export type LeagueClient = ReturnType<typeof leagueClient>;
