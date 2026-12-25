import { useState } from "react";
import { useLocalization } from "../../../game/localization";
import { loadout, type Loadout } from "../../../game/duel/catalog";
import type { Trick } from "../../../game/duel/cards";
import type { Options } from "../../../game/duel/presets";
import type { PlusMode } from "../types";
import { MatchmakingScreen } from "../MatchmakingScreen";
import { RoundExperience } from "../RoundExperience";
import type { PlaySound } from "../hooks/useGameAudio";
import type { useElementProgression } from "../hooks/useElementProgression";
import { usePhotonGame, type PeerLink } from "../hooks/usePhotonGame";
import { Duel, splitDefaults } from "./Duel";
import { ConnectionNotice } from "./dialogs";
import { DuelPresentation, type MatchSession } from "./presentation";
import { Lineup } from "./Lineup";
import { Guide, MatchMenu } from "./Guide";
import "./screen.css";

type Props = {
  entry: "game" | "lineup" | "guide";
  mode: PlusMode;
  focus: Trick | null;
  active: boolean;
  onMenu: () => void;
  onBot: () => void;
  onArchive: () => void;
  progression: ReturnType<typeof useElementProgression>;
  playSfx: PlaySound;
};

function options(x: Loadout, o: Loadout): Options {
  return { ...splitDefaults, x: x.deck, o: o.deck, buildX: x.build, buildO: o.build };
}

function Match({ props, x, o, peer }: { props: Props; x: Loadout; o: Loadout; peer?: PeerLink }) {
  const { language } = useLocalization();
  const { progression, mode, onMenu, active, playSfx } = props;
  const viewer = peer?.match.side ?? 1;
  const session: MatchSession = {
    mode, viewer, deck: viewer === 1 ? x : o, opponent: viewer === 1 ? o : x, peer, record: progression.recordRound, passes: progression.passes,
    experience: (result, draw, automatic) => <RoundExperience result={result} progression={progression} draw={draw} automatic={automatic} />,
  };
  return <DuelPresentation.Provider value={{ en: language === "en", active, playSfx, onMenu, session }}>
    <Duel options={options(x, o)} seed={peer?.match.id} Lobby={MatchMenu} />
  </DuelPresentation.Provider>;
}

function Online({ props, local }: { props: Props; local: Loadout }) {
  const { network, link } = usePhotonGame(local);
  if (!link && network.phase === "opponent-left") return <ConnectionNotice reason={network.phase} />;
  if (!link) return <MatchmakingScreen network={network} onBot={props.onBot} onMenu={props.onMenu} />;
  return <Match props={props} x={link.match.x} o={link.match.o} peer={link} />;
}

export function PlusScreen(props: Props) {
  const { language } = useLocalization();
  const { entry, progression, active, playSfx, onMenu } = props;
  const [seats] = useState(() => ({ x: loadout(progression.battle, "x"), o: loadout(progression.battle, "o") }));
  if (entry === "game" && props.mode !== "online") return <Match props={props} {...seats} />;
  return <DuelPresentation.Provider value={{ en: language === "en", active, playSfx, onMenu }}>
    {entry === "guide" ? <Guide back={onMenu} />
      : entry === "lineup" ? <Lineup progression={progression} focus={props.focus} onArchive={props.onArchive} />
      : <Online props={props} local={seats.x} />}
  </DuelPresentation.Provider>;
}
