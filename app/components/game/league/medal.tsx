import type { CSSProperties } from "react";
import { division, LEAGUES, PLACEMENTS, type Season } from "../../../game/league/season";

const titles = ["Бронза", "Серебро", "Золото", "Платина", "Алмаз", "Мастер"];
const pigments = ["#ae693f", "#84949d", "#bf8715", "#488d89", "#5383bd", "#9558ad"];
const rims = [
  "M62 5a43 43 0 1 1 0 86 43 43 0 1 1 0-86Z",
  "M62 4 101 26V70L62 92 23 70V26Z",
  "M42 6H82L104 28V68L82 90H42L20 68V28Z",
  "M62 3 104 17 100 59Q96 77 62 96 28 77 24 59L20 17Z",
  "M62 2 110 48 62 94 14 48Z",
  "M62 2 79 15 104 9 101 33 115 48 97 64 94 83 75 84 62 96 49 84 30 83 27 64 9 48 23 33 20 9 45 15Z",
];

export function tierName(tier: number, en: boolean) {
  const league = LEAGUES[tier];
  return en ? league[0].toUpperCase() + league.slice(1) : titles[tier];
}

export function seasonLabel(season: Season | undefined, en: boolean) {
  if (!season) return en ? "Ranked season" : "Рейтинговый сезон";
  return (en ? "Season " : "Сезон ") + season.number + (en ? " · Week " : " · Неделя ") + season.week;
}

export function leagueName(rating: number, en: boolean) {
  const band = division(rating);
  const number = band.division ? " " + ["I", "II", "III", "IV"][band.division - 1] : "";
  return tierName(band.tier, en) + number;
}

export function stamp(rating: number, games: number, en: boolean, completed?: number) {
  if (games >= PLACEMENTS && completed === 0) return en ? "Finish one full match" : "Завершите матч по счёту";
  return games < PLACEMENTS ? (en ? "Placement " : "Калибровка ") + games + " / " + PLACEMENTS : leagueName(rating, en);
}

export function Medal({ tier, games = PLACEMENTS, place }: { tier: number; games?: number; place?: number | null }) {
  const placed = games >= PLACEMENTS;
  const accent = placed ? pigments[tier] : "currentColor";
  const rim = rims[placed ? tier : 0];
  return <svg className="rank-medal" viewBox="0 0 124 120" aria-hidden="true" focusable="false"
    stroke="currentColor" fill="none" strokeLinecap="round" strokeLinejoin="round">
    <g className="rank-tails" strokeWidth="4">
      <path d="M37 68 23 108 41 102 49 116 62 81M87 68 101 108 83 102 75 116 62 81" fill="var(--paper)" />
      <path d="m45 82-6 14m40-14 6 14" stroke={accent} />
    </g>
    <path d={rim} strokeWidth="4.5" fill="var(--paper)" />
    {placed ? <>
      <path d={rim} fill={accent} fillOpacity=".08" stroke="none" />
      <path d={rim} stroke={accent} transform="translate(62 48) scale(.83) translate(-62 -48)"
        strokeWidth="5" className="rank-loop" pathLength="1" />
    </> : <g strokeWidth="5">
      {Array.from({ length: PLACEMENTS }, (_, i) => <path key={i} transform={"rotate(" + (i*36) + " 62 48)"}
        style={{ "--order": i } as CSSProperties} className="rank-notch" d="M53.3 14.1Q62 12 70.7 14.1"
        stroke={accent} opacity={i < games ? 1 : .16} />)}
    </g>}
    {place && place <= 100
      ? <text x="62" y="58" fontSize={place < 10 ? 32 : place < 100 ? 27 : 21} textAnchor="middle" fill="currentColor"
          stroke="none" fontWeight="bold">{place}</text>
      : <>
        <circle cx="62" cy="48" r={placed ? 19 : 23} strokeWidth="5" className="rank-loop" pathLength="1" />
        <path d="m53 39 18 18m0-18-18 18" strokeWidth="6" className="rank-cross" pathLength="1" />
      </>}
  </svg>;
}

export function delta(before: number, after: number) {
  return (after > before ? "+" : "") + (after - before);
}

export function countdown(ms: number) {
  const n = Math.max(0, Math.ceil(ms / 1000));
  return Math.floor(n / 60) + ":" + String(n % 60).padStart(2, "0");
}

export function date(ms: number, en: boolean) {
  return new Date(ms).toLocaleDateString(en ? "en-GB" : "ru-RU", { day: "numeric", month: "short", timeZone: "UTC" });
}
