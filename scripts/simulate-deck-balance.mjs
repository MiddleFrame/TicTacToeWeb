import { STARTER_SELECTED_KINDS, createConfiguredDeck } from "../app/game/cards.ts";
import { collectionCards } from "../app/game/collections.ts";
import { createGame, endTurn, playCard, settleClear, settleThaw, startNextRound } from "../app/game/engine.ts";
import { chooseBotCard, chooseBotCardTarget, chooseBotTarget } from "../app/game/bot-player.ts";
import { operationRandom } from "../app/game/card-purchase.ts";

const decks = [
  ["core", collectionCards("regular")],
  ["starter", STARTER_SELECTED_KINDS],
  ["ice", [...collectionCards("regular"), ...collectionCards("ice")]],
];

function botMove(game) {
  if (game.cardsPlayedThisTurn >= 2) return endTurn(game);
  const view = game.turn === 2 ? game : {
    ...game,
    board: game.board.map((cell) => cell === null ? null : 3 - cell),
    hands: { ...game.hands, 2: game.hands[1] },
  };
  const target = chooseBotTarget(view);
  const card = chooseBotCard(view, target);
  if (!card) return endTurn(game);
  const next = playCard(game, card.id, chooseBotCardTarget(view, card, target));
  return next === game ? endTurn(game) : next;
}

function match(first, second) {
  let game = createGame(first);
  game.decks[2] = createConfiguredDeck(2, second);
  for (let step = 0; step < 3000; step++) {
    switch (game.phase) {
      case "playing": game = botMove(game); break;
      case "clearing": game = settleClear(game); break;
      case "thawing": game = settleThaw(game); break;
      case "round-over":
        game = startNextRound(game);
        game.decks[2] = createConfiguredDeck(2, second);
        break;
      case "game-over": return game.gameWinner;
      default: throw new Error("unknown phase");
    }
  }
  throw new Error("simulation step limit");
}

const originalRandom = Math.random;
try {
  for (const [index, [name, first]] of decks.entries()) {
    for (const [other, second] of decks.slice(index + 1)) {
      const seats = [];
      for (const reverse of [false, true]) {
        const results = { wins: 0, losses: 0, draws: 0 };
        for (let seed = 0; seed < 500; seed++) {
          Math.random = operationRandom(`balance-v1-${seed}`);
          const winner = reverse ? match(second, first) : match(first, second);
          if (!winner) results.draws++;
          else if (winner === (reverse ? 2 : 1)) results.wins++;
          else results.losses++;
        }
        seats.push(results);
      }
      console.log(JSON.stringify({ deck: name, opponent: other, seats }));
    }
  }
} finally {
  Math.random = originalRandom;
}
