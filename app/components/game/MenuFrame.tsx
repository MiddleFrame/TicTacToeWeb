import { motionWindow } from "./window-motion";
import type { ReactNode } from "react";
import { useLocalization } from "../../game/localization";
import { Image } from "./Image";
import { Figure } from "./Primitives";
import { Medal } from "./league/medal";
import { division } from "../../game/league/season";

export function PlusLogo() {
  return <Image data-motion-anchor="plus-logo" className="unity-logo" src="/game/logo.png" alt="Tic Tac Toe Plus Card Game" width="420" height="160" priority unoptimized />;
}

export function RogueMarks() {
  return <div className="rogue-marks" aria-hidden="true">
    <Figure player={1} motionAnchor="rogue-x" /><Figure player={2} motionAnchor="rogue-o" />
  </div>;
}

export function MenuFrame({ brand, children, worldControls, coins, league, rank }: {
  brand: ReactNode;
  children: ReactNode;
  worldControls: ReactNode;
  coins?: number;
  league?: () => void;
  rank?: { games: number; rating: number };
}) {
  const { language, t } = useLocalization();
  return <main {...motionWindow(coins === undefined ? "rogue-menu" : "menu")} className="unity-menu-shell">
    <header className="unity-menu-top">
      {league ? <button className="unity-top-action rank-shortcut" onClick={league}>
        <span data-motion-anchor="rank-medal"><Medal tier={division(rank?.rating ?? 1500).tier} games={rank?.games ?? 0} /></span>
        <span>{language === "ru" ? "Рейтинг" : "Ranked"}</span>
      </button> : <button className="unity-top-action" disabled>
        <Image src="/game/menu/friends.png" alt="" width="64" height="64" unoptimized />
        <span>{t("friends")}</span>
        <small>{t("inDevelopment")}</small>
      </button>}
      <a className="unity-discord-link" href="https://discord.gg/4PJbjRZtkU" target="_blank" rel="noreferrer"
        aria-label={language === "ru" ? "Открыть Discord проекта" : "Open the project Discord"}>
        <Image className="unity-discord" src="/game/menu/discord-white.svg" alt="Discord" width="58" height="58" priority unoptimized />
      </a>
      {coins !== undefined && <span data-motion-anchor="coins" className="unity-coins">{coins}<Image src="/game/menu/coin.png" alt="" width="32" height="32" unoptimized /></span>}
    </header>
    <section className="unity-menu-content">{brand}{children}</section>
    <footer className="menu-world-footer">{worldControls}</footer>
  </main>;
}
