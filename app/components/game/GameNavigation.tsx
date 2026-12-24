import { lazy, useState } from "react";
import type { Trick } from "../../game/duel/cards";
import { isBattleCard, loadout } from "../../game/duel/catalog";
import { DeferredScreen } from "./DeferredScreen";
import { MenuScreen } from "./MenuScreen";
import { WorldControls, type WorldControlsProps } from "./WorldControls";
import type { GameScreen, PlusMode } from "./types";
import type { useGameAudio } from "./hooks/useGameAudio";
import type { usePlayerCollection } from "./hooks/usePlayerCollection";

const PlusScreen = lazy(() => import("./duel/PlusScreen").then((module) => ({ default: module.PlusScreen })));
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
  const { active, audio, collection, mode, onMenu, onNavigate, onStart, photonAvailable, screen } = props;

  if (screen === "game" || screen === "lineup" || screen === "guide") {
    return <DeferredScreen key={screen} onBack={onMenu}>
      <PlusScreen key={mode} entry={screen} mode={mode} active={active} focus={props.focus}
        playSfx={audio.playSfx} progression={collection.progression} onMenu={onMenu}
        onArchive={() => { props.onFocus(null); onNavigate("collection"); }} onBot={() => onStart("bot")} />
    </DeferredScreen>;
  }

  if (screen === "passes") return <DeferredScreen key={screen} onBack={onMenu}><PassScreen progression={collection.progression} initialId={passId} onBack={() => onNavigate("menu")} /></DeferredScreen>;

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
        beginRewardAd={collection.beginRewardAd}
        syncState={collection.syncState}
        onRetrySync={() => void collection.synchronize()}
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
      passes={collection.progression.passes}
      onPass={(id) => { setPassId(id); onNavigate("passes"); }}
      coins={collection.coins}
      photonAvailable={photonAvailable}
      onStart={onStart}
      onStartOnline={() => onStart("online")}
      onDeck={() => {
        audio.playSfx("click", 0.38);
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
