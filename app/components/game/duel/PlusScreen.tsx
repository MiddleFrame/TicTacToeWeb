import { useState } from "react";
import { useLocalization } from "../../../game/localization";
import { loadout, type Loadout } from "../../../game/duel/catalog";
import type { Trick } from "../../../game/duel/cards";
import type { Options } from "../../../game/duel/presets";
import type { PlusMode } from "../types";
import { MatchmakingScreen } from "../MatchmakingScreen";
import { RoundExperience, type MatchRewards } from "../RoundExperience";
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
  coins: number;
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

function seatsFor({ battle }: Props["progression"]) {
  return { x: loadout(battle, "x"), o: loadout(battle, "o") };
}

type MatchProps = {
  props: Props;
  x: Loadout;
  o: Loadout;
  peer?: PeerLink;
  tips?: MatchSession["tips"];
  rewards: MatchRewards;
  next?: { options: Options; start: () => void };
};

function Match({ props, x, o, peer, tips, next, rewards }: MatchProps) {
  const { language } = useLocalization();
  const { progression, mode, onMenu, active, playSfx } = props;
  const viewer = peer?.match.side ?? 1;
  const session: MatchSession = {
    mode, viewer, deck: viewer === 1 ? x : o, opponent: viewer === 1 ? o : x, peer, tips, record: progression.recordRound, passes: progression.passes,
    experience: (result, draw, automatic, final, stage) => <RoundExperience stage={stage} wallet={props.coins} result={result} progression={progression}
      draw={draw} automatic={automatic} rewards={rewards}
      lineup={final && next ? (back, origin) => <Lineup progression={progression} focus={null} back={back} origin={origin} /> : undefined} />,
  };
  return <DuelPresentation.Provider value={{ en: language === "en", active, playSfx, onMenu, session }}>
    <Duel options={next?.options ?? options(x, o)} onChange={next?.start} seed={peer?.match.id} Lobby={MatchMenu} />
  </DuelPresentation.Provider>;
}

function Online({ props, local, rewards }: { props: Props; local: Loadout; rewards: MatchRewards }) {
  const { network, link } = usePhotonGame(local);
  if (!link && network.phase === "opponent-left") return <ConnectionNotice reason={network.phase} />;
  if (!link) return <MatchmakingScreen network={network} onBot={props.onBot} onMenu={props.onMenu} />;
  return <Match props={props} x={link.match.x} o={link.match.o} peer={link} rewards={rewards} />;
}

export function PlusScreen(props: Props) {
  const { language } = useLocalization();
  const { entry, progression, active, playSfx, onMenu } = props;
  const [seats, setSeats] = useState(() => seatsFor(progression));
  const [cards, remember] = useState<Trick[]>([]);
  const rewards: MatchRewards = { cards, received: card => remember(earned => [...earned, card]) };
  const [enabled, enable] = useState(() => !Object.values(progression.passes).some(pass => pass.xp));
  const tips = props.mode === "bot" ? { enabled, toggle: () => enable(current => !current) } : undefined;
  if (entry === "game" && props.mode !== "online") {
    const saved = seatsFor(progression);
    const next = { options: options(saved.x, saved.o), start: () => { setSeats(saved); remember([]); } };
    return <Match props={props} {...seats} tips={tips} next={next} rewards={rewards} />;
  }
  return <DuelPresentation.Provider value={{ en: language === "en", active, playSfx, onMenu }}>
    {entry === "guide" ? <Guide back={onMenu} battle={progression.battle} />
      : entry === "lineup" ? <Lineup progression={progression} focus={props.focus} onArchive={props.onArchive} />
      : <Online props={props} local={seats.x} rewards={rewards} />}
  </DuelPresentation.Provider>;
}
