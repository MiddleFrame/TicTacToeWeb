import { motionWindow } from "./window-motion";
import type { PointerEvent, RefObject, ReactNode } from "react";
import type { CardKind } from "../../game/cards";
import type { GameState, Player } from "../../game/engine";
import type { RoguelikeRun } from "../../game/roguelike";
import { PauseModal, ResultModal, TurnBanner } from "./GameOverlays";
import { GameBoard, GameControls, GameHand, HealthBar, PauseButton } from "./GameHud";
import { RoguelikeOverlay } from "./RoguelikeOverlays";
import type { DamageFlight, DragState } from "./types";

type GameSceneProps = {
  experience: ReactNode;
  game: GameState;
  isHumanTurn: boolean;
  topPlayer: Player;
  bottomPlayer: Player;
  displayedPlayer: Player;
  visibleMana: number;
  drag: DragState | null;
  damageFlights: DamageFlight[];
  turnBanner: Player | null;
  pauseOpen: boolean;
  roguelike: RoguelikeRun | null;
  boardRef: RefObject<HTMLDivElement | null>;
  setCellRef: (index: number, node: HTMLButtonElement | null) => void;
  setHealthRef: (player: Player, node: HTMLDivElement | null) => void;
  remainingHealth: (player: Player) => number;
  canTarget: (cardId: string, index: number) => boolean;
  onCardDown: (event: PointerEvent<HTMLButtonElement>, cardId: string) => void;
  onCardMove: (event: PointerEvent<HTMLButtonElement>, cardId: string) => void;
  onCardUp: (event: PointerEvent<HTMLButtonElement>, cardId: string) => void;
  onCardCancel: (cardId: string) => void;
  onPause: () => void;
  onResume: () => void;
  onMenu: () => void;
  onEndTurn: () => void;
  onContinue: () => void;
  onChooseMana: () => void;
  onOpenCards: () => void;
  onChooseReward: (kind: CardKind) => void;
  onReplace: (index: number) => void;
  onRestartDraw: () => void;
};

export function GameScene(props: GameSceneProps) {
  const { game } = props;
  const showsRoundResult = props.roguelike?.status === "playing";
  return (
    <main {...motionWindow("battle")} className={`unity-game-shell turn-${game.turn} ${props.isHumanTurn ? "" : "opponent-turn"} ${props.drag ? "card-is-dragging" : ""}`}>
      <section className="unity-game-stage">
        <PauseButton onClick={props.onPause} />
        <HealthBar game={game} player={props.topPlayer} placement="enemy" remaining={props.remainingHealth(props.topPlayer)} trackRef={(node) => props.setHealthRef(props.topPlayer, node)} />
        <GameBoard game={game} drag={props.drag} boardRef={props.boardRef} setCellRef={props.setCellRef} canTarget={props.canTarget} flights={props.damageFlights} />
        <HealthBar game={game} player={props.bottomPlayer} placement="player" remaining={props.remainingHealth(props.bottomPlayer)} trackRef={(node) => props.setHealthRef(props.bottomPlayer, node)} />
        <GameControls game={game} visibleMana={props.visibleMana} disabled={!props.isHumanTurn} onEndTurn={props.onEndTurn} />
        <GameHand game={game} player={props.displayedPlayer} disabled={!props.isHumanTurn} drag={props.drag} onPointerDown={props.onCardDown} onPointerMove={props.onCardMove} onPointerUp={props.onCardUp} onPointerCancel={props.onCardCancel} />
        <TurnBanner player={props.turnBanner} turn={game.turn} />
      </section>

      {showsRoundResult && <ResultModal experience={props.experience} game={game} viewer={props.displayedPlayer} onContinue={props.onContinue} onMenu={props.onMenu} />}
      {props.roguelike && (
        <RoguelikeOverlay
          run={props.roguelike}
          onChooseMana={props.onChooseMana}
          onOpenCards={props.onOpenCards}
          onChooseReward={props.onChooseReward}
          onReplace={props.onReplace}
          onRestartDraw={props.onRestartDraw}
          onMenu={props.onMenu}
        />
      )}
      <PauseModal open={props.pauseOpen} onResume={props.onResume} onMenu={props.onMenu} />
    </main>
  );
}
