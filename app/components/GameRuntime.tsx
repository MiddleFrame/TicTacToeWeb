"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  createGame,
  endTurn,
  playCard,
  type Player,
} from "../game/engine";
import {
  canTargetCard,
  getGamePlayers,
  remainingHealth,
} from "../game/game-presentation";
import {
  chooseCardReward,
  chooseManaReward,
  createRoguelikeGame,
  createRoguelikeRun,
  getRoguelikeStage,
  openCardReward,
  replaceRoguelikeCard,
  resolveRoguelikeResult,
  restartDrawnStage,
  type RoguelikeRun,
} from "../game/roguelike";
import { GameScene } from "./game/GameScene";
import type { GameMode, GameScreen } from "./game/types";
import { useDamageSequence } from "./game/hooks/useDamageSequence";
import { useCardDrag } from "./game/hooks/useCardDrag";
import type { useGameAudio } from "./game/hooks/useGameAudio";
import { useScenePattern } from "./game/hooks/useScenePattern";
import { useGamePhaseEffects } from "./game/hooks/useGamePhaseEffects";
import { useOpponentTurns } from "./game/hooks/useOpponentTurns";
import { useTurnBanner } from "./game/hooks/useTurnBanner";

type Navigation = { screen: "menu"; onStart: (mode: GameMode) => void };
type RuntimeProps = {
  onRogueliteStart?: (runId: string) => boolean;
  onRogueliteResult?: (runId: string, before: RoguelikeRun, after: RoguelikeRun) => boolean;
  audio: ReturnType<typeof useGameAudio>;
  active: boolean;
  renderExperience: () => ReactNode;
  renderNavigation: (navigation: Navigation) => ReactNode;
};

function RuntimeNavigation({ render, ...navigation }: Navigation & { render: RuntimeProps["renderNavigation"] }) {
  return render(navigation);
}

export function GameRuntime(props: RuntimeProps) {
  const appActive = props.active;
  const mode = "roguelike";
  const { playSfx } = props.audio;
  const [screen, setScreen] = useState<GameScreen>("menu");
  useScenePattern(screen);
  const [game, setGame] = useState(createGame);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [roguelike, setRoguelike] = useState<RoguelikeRun | null>(null);
  const runId = useRef("");
  const placementSound = useRef<number | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const previousTurnRef = useRef<Player>(game.turn);
  const {
    hide: hideTurnBanner,
    player: turnBanner,
    show: showTurnBanner,
  } = useTurnBanner();
  const damage = useDamageSequence(appActive, game, setGame, playSfx);

  useGamePhaseEffects({
    active: appActive,
    game,
    playSfx,
    setGame,
  });

  useOpponentTurns({
    active: appActive,
    game,
    pauseOpen,
    playSfx,
    roguelike,
    screen,
    setGame,
    setRoguelike,
  });

  const isHumanTurn = game.turn === 1;
  const { bottomPlayer, displayedPlayer, topPlayer } = getGamePlayers(mode, game.turn, null);
  const visibleMana = game.manaByPlayer[displayedPlayer];

  useEffect(() => () => {
    if (placementSound.current !== null) window.clearTimeout(placementSound.current);
  }, []);

  const canCardTargetCell = (cardId: string, index: number) => {
    return canTargetCard(game, cardId, index, isHumanTurn);
  };

  const playCardFromHand = (cardId: string, targetIndex?: number) => {
    const card = game.hands[game.turn].find((item) => item.id === cardId);
    if (card && (card.kind === "place" || card.kind === "place-draw")) {
      playSfx("placeFill", 0.32);
      if (placementSound.current !== null) window.clearTimeout(placementSound.current);
      placementSound.current = window.setTimeout(() => {
        placementSound.current = null;
        playSfx("placeScale", 0.52);
      }, 70);
    } else {
      playSfx("click", 0.38);
    }
    setGame((current) => playCard(current, cardId, targetIndex));
    if (roguelike) {
      setRoguelike({
        ...roguelike,
        cardsPlayed: roguelike.cardsPlayed + 1,
        playerFiguresPlaced:
          roguelike.playerFiguresPlaced +
          (card?.kind === "place" || card?.kind === "place-draw" ? 1 : 0),
      });
    }
  };

  const cardDrag = useCardDrag(
    game,
    isHumanTurn,
    boardRef,
    canCardTargetCell,
    playCardFromHand,
    playSfx,
  );
  const clearDrag = cardDrag.clearDrag;

  useEffect(() => {
    if (!appActive) clearDrag();
  }, [appActive, clearDrag]);

  useEffect(() => {
    if (screen !== "game" || previousTurnRef.current === game.turn) return;
    previousTurnRef.current = game.turn;
    clearDrag();
    showTurnBanner(game.turn);
  }, [clearDrag, game.turn, screen, showTurnBanner]);

  const startGame = (nextMode: GameMode) => {
    if (nextMode !== "roguelike") return;
    const nextRunId = crypto.randomUUID();
    if (!props.onRogueliteStart?.(nextRunId)) return;
    runId.current = nextRunId;
    playSfx("click", 0.38);
    const nextRun = createRoguelikeRun();
    const next = createRoguelikeGame(nextRun);
    setRoguelike(nextRun);
    setGame(next);
    previousTurnRef.current = next.turn;
    showTurnBanner(next.turn, "opening");
    setPauseOpen(false);
    setScreen("game");
  };

  const leaveToMenu = () => {
    if (roguelike?.status === "playing" && ["round-over", "game-over"].includes(game.phase)) {
      const next = resolveRoguelikeResult(roguelike, game.gameWinner);
      if (!props.onRogueliteResult?.(runId.current, roguelike, next)) return;
    }
    playSfx("click", 0.38);
    clearDrag();
    damage.clearFlights();
    hideTurnBanner();
    setPauseOpen(false);
    setRoguelike(null);
    setScreen("menu");
  };

  const continueAfterResult = () => {
    playSfx("click", 0.38);
    if (roguelike) {
      const next = resolveRoguelikeResult(roguelike, game.gameWinner);
      if (!props.onRogueliteResult?.(runId.current, roguelike, next)) return;
      setRoguelike(next);
    }
  };

  const finishTurn = () => {
    playSfx("click", 0.38);
    setGame((current) => endTurn(current));
    if (roguelike) {
      const stage = getRoguelikeStage(roguelike.stageIndex);
      setRoguelike({
        ...roguelike,
        enemyMovesRemaining: stage.smartFigures + stage.randomFigures,
      });
    }
  };

  const startRoguelikeStage = (nextRun: RoguelikeRun) => {
    setRoguelike(nextRun);
    const next = createRoguelikeGame(nextRun);
    previousTurnRef.current = next.turn;
    showTurnBanner(next.turn, "opening");
    setGame(next);
  };

  if (screen !== "game") {
    return <RuntimeNavigation render={props.renderNavigation} onStart={startGame} screen="menu" />;
  }

  return (
    <GameScene
      experience={props.renderExperience()}
      game={game}
      isHumanTurn={isHumanTurn}
      topPlayer={topPlayer}
      bottomPlayer={bottomPlayer}
      displayedPlayer={displayedPlayer}
      visibleMana={visibleMana}
      drag={cardDrag.drag}
      damageFlights={damage.flights}
      turnBanner={turnBanner}
      pauseOpen={pauseOpen}
      roguelike={roguelike}
      boardRef={boardRef}
      setCellRef={damage.setCellRef}
      setHealthRef={damage.setHealthRef}
      remainingHealth={(player) => remainingHealth(game, player, damage.previewDamage)}
      canTarget={canCardTargetCell}
      onCardDown={cardDrag.begin}
      onCardMove={cardDrag.move}
      onCardUp={cardDrag.finish}
      onCardCancel={cardDrag.cancel}
      onPause={() => setPauseOpen(true)}
      onResume={() => setPauseOpen(false)}
      onMenu={leaveToMenu}
      onEndTurn={finishTurn}
      onContinue={continueAfterResult}
      onChooseMana={() => roguelike && startRoguelikeStage(chooseManaReward(roguelike))}
      onOpenCards={() => roguelike && setRoguelike(openCardReward(roguelike))}
      onChooseReward={(kind) => {
        if (!roguelike) return;
        const next = chooseCardReward(roguelike, kind);
        if (next.status === "playing") startRoguelikeStage(next);
        else setRoguelike(next);
      }}
      onReplace={(index) => roguelike && startRoguelikeStage(replaceRoguelikeCard(roguelike, index))}
      onRestartDraw={() => roguelike && startRoguelikeStage(restartDrawnStage(roguelike))}
    />
  );
}
