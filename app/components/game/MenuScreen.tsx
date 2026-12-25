import type { ElementPasses } from "../../game/element-progression";
import type { ReactNode } from "react";
import { PassShortcuts } from "./ElementProgress";
import { useLocalization } from "../../game/localization";
import { Image } from "./Image";
import type { PlusMode } from "./types";
import { MenuFrame, PlusLogo } from "./MenuFrame";
import { useMenuRank, type RankPreview } from "./hooks/useMenuRank";

type MenuScreenProps = {
  worldControls: ReactNode;
  passes: ElementPasses;
  onPass: (id: string) => void;
  coins: number;
  onStart: (mode: PlusMode) => void;
  onStartOnline: () => void;
  onRanking: () => void;
  linkedOwner?: string;
  preview?: RankPreview;
  rememberRank: (rank: RankPreview) => void;
  onDeck: () => void;
  onStore: () => void;
  onSettings: () => void;
  onOpenRules: () => void;
};

export function MenuScreen(props: MenuScreenProps) {
  const { language, t } = useLocalization();
  const rank = useMenuRank(props.linkedOwner, props.rememberRank);
  const resume = rank?.playing;
  return (
    <MenuFrame coins={props.coins} worldControls={props.worldControls} brand={<PlusLogo />} league={props.onRanking} rank={rank ?? props.preview}>
        <div className="unity-menu-actions">
          <button className={"unity-menu-button" + (resume ? "" : " unity-menu-button-main")} onClick={() => props.onStart("bot")}>{t("bot")}</button>
          <button className={"unity-menu-button" + (resume ? " unity-menu-button-main" : "")} onClick={props.onStartOnline}>
            {resume ? language === "ru" ? "Вернуться в матч" : "Resume match" : t("multiplayer")}
          </button>
          <button className="unity-menu-button" onClick={() => props.onStart("local")}>{t("local")}</button>
          <button className="unity-menu-button" onClick={props.onOpenRules}>{t("guide")}</button>
        </div>

        <PassShortcuts passes={props.passes} onOpen={props.onPass} />
        <nav className="unity-menu-nav" aria-label={language === "ru" ? "Разделы" : "Sections"}>
          <button onClick={props.onDeck}>
            <Image data-motion-anchor="deck-art" src="/game/menu/deck.png" alt="" width="88" height="76" unoptimized />
            <span>{t("deck")}</span>
          </button>
          <button onClick={props.onStore}>
            <Image src="/game/menu/store.png" alt="" width="88" height="76" unoptimized />
            <span>{t("store")}</span>
          </button>
          <button onClick={props.onSettings}>
            <Image src="/game/menu/settings.png" alt="" width="88" height="76" unoptimized />
            <span>{t("settings")}</span>
          </button>
        </nav>
    </MenuFrame>
  );
}
