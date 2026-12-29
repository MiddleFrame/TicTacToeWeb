import { lazy, useState } from "react";
import type { Trick } from "../../game/duel/cards";
import { isBattleCard, loadout } from "../../game/duel/catalog";
import { DeferredScreen } from "./DeferredScreen";
import { MenuScreen } from "./MenuScreen";
import { WorldControls, type WorldControlsProps } from "./WorldControls";
import type { GameScreen, PlusMode } from "./types";
import type { useGameAudio } from "./hooks/useGameAudio";
import type { usePlayerCollection } from "./hooks/usePlayerCollection";
import type { RankPreview } from "./hooks/useMenuRank";

const PlusScreen = lazy(() => import("./duel/PlusScreen").then((module) => ({ default: module.PlusScreen })));
const LeagueScreen = lazy(() => import("./league/LeagueScreen").then(module => ({ default: module.LeagueScreen })));
const PassScreen = lazy(() => import("./PassScreen").then((module) => ({ default: module.PassScreen })));
const DeckScreen = lazy(() => import("./DeckScreen").then((module) => ({ default: module.DeckScreen })));
const SettingsScreen = lazy(() => import("./SettingsScreen").then((module) => ({ default: module.SettingsScreen })));
const StoreScreen = lazy(() => import("./StoreScreen").then((module) => ({ default: module.StoreScreen })));

type Collection = ReturnType<typeof usePlayerCollection>;
type Audio = ReturnType<typeof useGameAudio>;

export type GameNavigationProps = {
  worldControls: WorldControlsProps;
  active: boolean;
  mode: PlusMode;
  audio: Pick<Audio, "playRevealDock" | "playSfx" | "muted" | "setMuted" | "setAmbientSuspended" | "startCardRevealAudio">;
  collection: Collection;
  focus: Trick | null;
  onFocus: (kind: Trick | null) => void;
  onMenu: () => void;
  onNavigate: (screen: GameScreen) => void;
  onStart: (mode: PlusMode) => void;
  photonAvailable: boolean;
  screen: GameScreen;
};

export function GameNavigation(props: GameNavigationProps) {
  const [passId, setPassId] = useState<string | undefined>();
  const [leagueEntry, chooseEntry] = useState<"lobby" | "ladder">("lobby");
  const [editingForLeague, editing] = useState(false);
  const [medal, rememberRank] = useState<RankPreview>();
  const { active, audio, collection, mode, onMenu, onNavigate, onStart, photonAvailable, screen } = props;
  const linkedOwner = collection.googleLinked && collection.accountId !== "local" ? collection.accountId : undefined;
  const preview = medal && medal.owner === linkedOwner ? medal : undefined;
  const sync = { conflict: collection.conflict, keepCloud: collection.keepCloud, onRetrySync: () => void collection.synchronize() };

  function league(entry: "lobby" | "ladder") {
    audio.playSfx("click", .38);
    chooseEntry(entry);
    editing(false);
    onNavigate("league");
  }

  if (screen === "league") return <DeferredScreen key={screen} onBack={onMenu}>
    <LeagueScreen active={active} account={collection} initial={leagueEntry} playSfx={audio.playSfx}
      preview={preview} rememberRank={rememberRank}
      casual={photonAvailable ? () => onStart("online") : undefined}
      onMenu={onMenu} edit={() => { editing(true); props.onFocus(null); onNavigate("lineup"); }} />
  </DeferredScreen>;

  if (screen === "game" || screen === "lineup" || screen === "guide") {
    return <DeferredScreen key={screen} onBack={onMenu}>
      <PlusScreen coins={collection.coins} key={mode} entry={screen} mode={mode} active={active} focus={props.focus}
        playSfx={audio.playSfx} progression={collection.progression} onMenu={editingForLeague && screen === "lineup" ? () => league("lobby") : onMenu}
        onArchive={() => { props.onFocus(null); onNavigate("collection"); }} onBot={() => onStart("bot")} />
    </DeferredScreen>;
  }

  if (screen === "passes") return <DeferredScreen key={screen} onBack={onMenu}>
    <PassScreen key={collection.owner} active={active} playSfx={audio.playSfx} progression={collection.progression}
      initialId={passId} account={collection} coins={collection.coins}
      onResolve={collection.conflict ? () => onNavigate("settings") : undefined}
      onBack={() => onNavigate("menu")} onDeck={card => { props.onFocus(card); onNavigate("lineup"); }} />
  </DeferredScreen>;

  if (screen === "collection") {
    return (
      <DeferredScreen key={screen} onBack={onMenu}>
      <DeckScreen
        progression={collection.progression}
        focusKind={null}
        selectedKinds={collection.selectedKinds}
        unlockedKinds={collection.unlockedKinds}
        onBack={() => onNavigate("lineup")}
        onToggle={collection.toggleCard}
        onSave={() => { void collection.saveDeck(); }}
      />
      </DeferredScreen>
    );
  }

  if (screen === "settings") {
    return (
      <DeferredScreen key={screen} onBack={onMenu}>
      <SettingsScreen
        {...sync}
        googleAvailable={collection.googleAvailable}
        googleEmail={collection.googleEmail}
        googleError={collection.googleError}
        googleLinked={collection.googleLinked}
        googlePending={collection.googlePending}
        googlePaused={collection.googlePaused}
        muted={audio.muted}
        playerName={collection.profileName}
        onBack={() => {
          collection.saveProfile();
          onNavigate("menu");
        }}
        onNameChange={collection.changeName}
        onConnectGoogle={() => void collection.connectGoogle()}
        googleRestore={collection.googleRestore}
        onToggleSound={() => {
          audio.playSfx("click", 0.38);
          audio.setMuted(!audio.muted);
        }}
      />
      </DeferredScreen>
    );
  }

  if (screen === "store") {
    return (
      <DeferredScreen key={screen} onBack={onMenu}>
      <StoreScreen
        cloudReady={collection.cloudReady}
        coins={collection.coins}
        drops={collection.drops}
        passes={collection.progression.passes}
        purchaseError={collection.purchaseError}
        onDismissReveal={() => collection.setPurchasedKinds([])}
        purchasedKinds={collection.purchasedKinds}
        selectedKinds={loadout(collection.progression.battle, "x").build.flat()}
        unlockedKinds={collection.progression.battle.owned}
        onAmbientSuspendedChange={audio.setAmbientSuspended}
        onBack={() => {
          collection.setPurchasedKinds([]);
          onNavigate("menu");
        }}
        onBuy={collection.buyCards}
        onStudy={collection.progression.study}
        beginRewardAd={collection.beginRewardAd}
        syncState={collection.syncState}
        {...sync}
        onCompleteReveal={(lastKind) => {
          collection.setPurchasedKinds([]);
          props.onFocus(isBattleCard(lastKind) ? lastKind : null);
          onNavigate("lineup");
        }}
        playDock={audio.playRevealDock}
        startRevealAudio={audio.startCardRevealAudio}
        transactionPending={collection.transactionPending}
      />
      </DeferredScreen>
    );
  }

  return (
    <MenuScreen
      worldControls={<WorldControls {...props.worldControls} />}
      linkedOwner={active && collection.cloudReady ? linkedOwner : undefined}
      preview={preview} rememberRank={rememberRank}
      passes={collection.progression.passes}
      onPass={(id) => { setPassId(id); onNavigate("passes"); }}
      coins={collection.coins}
      onStart={onStart}
      onStartOnline={() => league("lobby")} onRanking={() => league("ladder")}
      onDeck={() => {
        audio.playSfx("click", 0.38);
        editing(false);
        props.onFocus(null);
        onNavigate("lineup");
      }}
      onStore={() => {
        audio.playSfx("click", 0.38);
        onNavigate("store");
      }}
      onSettings={() => {
        audio.playSfx("click", 0.38);
        onNavigate("settings");
      }}
      onOpenRules={() => {
        audio.playSfx("click", 0.38);
        onNavigate("guide");
      }}
    />
  );
}
