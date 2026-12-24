import assert from "node:assert/strict";
import test from "node:test";
import * as jsxRuntime from "react/jsx-runtime";
import * as motion from "../../app/components/game/window-motion.ts";
import { duel, finishTurn, play } from "../../app/game/duel/battle.ts";
import * as builds from "../../app/game/duel/builds.ts";
import * as cards from "../../app/game/duel/cards.ts";
import * as presets from "../../app/game/duel/presets.ts";
import * as puzzles from "../../app/game/duel/puzzles.ts";
import * as targets from "../../app/game/duel/targets.ts";
import { createHookRuntime, loadFrontendModule } from "../helpers/frontend-runtime.mjs";
import { element, elements } from "../helpers/elements.mjs";

function screen() {
  const hooks = createHookRuntime();
  const { duelText } = loadFrontendModule("app/components/game/duel/text.ts", {
    "../../../game/duel/cards": cards, "../../../game/duel/builds": builds, "../../../game/duel/puzzles": puzzles,
  });
  const common = {
    react: hooks.react, "react/jsx-runtime": jsxRuntime, "../../../game/duel/cards": cards,
    "./presentation": { useDuelUI: () => ({ ...duelText(false), active: true }) },
  };
  const { Hand } = loadFrontendModule("app/components/game/duel/hand.tsx", {
    ...common, "./ink": { Face: "figure" }, "../../../game/duel/builds": builds,
  });
  const { Play } = loadFrontendModule("app/components/game/duel/play.tsx", {
    ...common, "../Primitives": { Figure: "span", BackIcon: "i" },
    "../window-motion": motion,
    "../../../game/duel/targets": targets, "../../../game/duel/puzzles": puzzles, "./board": { Board: "article" }, "./hand": { Hand },
    "./use-duel-cues": { useDuelCues: ({ table }) => table.game.turn },
    "./dialogs": {}, "./use-hand": { useHand: () => ({ bind: () => ({}) }) },
    "./use-round": { useRound: (start) => ({ table: start(), passing: false, growing: false, collecting: false, waiting: start().game.turn === 2 }) },
  });
  return (table) => {
    const tree = hooks.render(Play, { start: () => table, visible: true, paused: false, previewLooks: [] });
    const stage = element(tree, (n) => n.props.className === "unity-game-stage");
    const keys = stage.props.children.flatMap((n) => n?.key == null ? [] : [n.key]);
    assert.equal(new Set(keys).size, keys.length, "A hand and a turn banner must never share a React key");
    const hand = element(stage, (n) => n.type === Hand);
    const row = Hand(hand.props);
    return elements(row, (n) => n.type === "button").map((n) => [n.props["aria-label"], n.props.disabled]);
  };
}

test("playing Corner then Truss replaces one row on every deal even when hand and turn numbers coincide", () => {
  const render = screen();
  let table = duel({ x: "stone", o: "echo", unlock: "split", deal: { seed: "3" } });
  for (const move of [{ card: "corner", at: 0 }, { card: "place", at: 6 },
    { card: "truss", at: 0, to: 1 }, { card: "place", at: 2 }]) {
    const names = cards.dealt(table.kits[1]).map((id) => cards.CARDS[id].name);
    assert.deepEqual(render(table).map(([name]) => name), names);
    const next = play(table, move);
    assert.notEqual(next, table);
    assert.deepEqual(render(next).map(([name]) => name), names);
    table = finishTurn(next);
  }
  assert.deepEqual(render(table).map(([name]) => name), ["Угол", "Кладка", "Балка"]);
});

test("in round three a spent card stays in its slot, cannot be played again and is not refilled mid-turn", () => {
  const render = screen();
  const table = duel({ x: "echo", o: "ice", size: 5, unlock: "split", deal: { seed: "two" } });
  const move = targets.legalMoves(table).find(({ card }) => card !== "place");
  assert.ok(move);
  const next = play(table, move);
  assert.equal(cards.remaining(next), 1);
  assert.deepEqual(render(next), render(table).map(([name]) => [name, name === cards.CARDS[move.card].name]));
  assert.equal(targets.legalMoves(next, move.card).length, 0);
  assert.deepEqual(render(finishTurn(next)).map(([, disabled]) => disabled), [true, true, true]);
});

function editDuringPlay(props) {
  const hooks = createHookRuntime();
  const { DuelScreen } = loadFrontendModule("app/components/game/duel/DuelScreen.tsx", {
    react: hooks.react, "react/jsx-runtime": jsxRuntime, "../../../game/localization": { useLocalization: () => ({ language: "ru" }) },
    "../../../game/duel/presets": presets, "../../../game/duel/puzzles": puzzles,
    "../window-motion": motion, "../Primitives": { BackIcon: "i" }, "./Duel": { Duel: "duel" },
    "./deck-editor": { DeckEditor: "editor" }, "./dialogs": { DeckChoice: "picker", Sheet: "sheet" }, "./ink": {},
    "./presentation": { DuelPresentation: { Provider: "section" }, useDuelUI: () => ({ deckName: String }) },
    "./screen.css": {},
  });
  const { Lobby } = element(DuelScreen({}), (n) => n.type === "duel").props;
  const render = () => hooks.render(Lobby, props);
  element(render(), (n) => n.type === "picker" && n.props.seat === "x").props.edit();
  const editor = element(render(), (n) => n.type === "editor");
  const [first, second] = editor.props.initial.choices;
  const changed = builds.replaceCard("stone", first, 1, "anchor", "pillar");
  editor.props.save({ index: 0, choices: [changed, second] });
  hooks.unmount();
  return changed;
}

test("Plus starts from the chosen cards, holds the duel during a combo and reuses the shown hand next round", () => {
  const hooks = createHookRuntime();
  const { Duel, splitDefaults } = loadFrontendModule("app/components/game/duel/Duel.tsx", {
    react: hooks.react, "react/jsx-runtime": jsxRuntime, "../../../game/duel/battle": { duel },
    "../../../game/duel/presets": presets, "../../../game/duel/puzzles": puzzles,
    "./play": { Play: "play" }, "./style.css": {}, "./ink.css": {}, "./mobile.css": {}, "./deck-editor.css": {},
  });
  const selected = presets.presetsFor(splitDefaults, "x");
  const options = presets.withPresets(splitDefaults, "x", { ...selected, index: 1 });
  let saved;
  const render = () => hooks.render(Duel, {
    options: saved ?? splitDefaults, configure: true, Lobby: "lobby", onBack() {}, onChange: (value) => { saved = value; },
  });
  const lobby = () => element(render(), (n) => n.type === "lobby").props;
  const match = () => element(render(), (n) => n.type === "play" && n.props.index === undefined);
  assert.equal(lobby().home, true);
  assert.equal(elements(render(), (n) => n.type === "play").length, 0);
  lobby().start(options);
  assert.equal(saved, options);
  const started = match();
  const first = started.props.start();
  assert.equal(first.game.turn, 1);
  assert.deepEqual(first.kits[1].pile, selected.choices[1][0]);
  started.props.open("options");
  assert.equal(match().props.paused, true);
  const changed = editDuringPlay(lobby());
  lobby().choose(puzzles.firstCombo);
  const hidden = match();
  assert.equal(hidden.key, started.key);
  assert.equal(hidden.props.visible, false);
  element(render(), (n) => n.type === "play" && n.props.index === puzzles.firstCombo).props.swapMode();
  assert.equal(match().props.visible, true);
  assert.equal(match().props.start(), first);
  match().props.open("options");
  const restored = presets.presetsFor(lobby().options, "x");
  assert.deepEqual(restored.choices[restored.index], changed, "confirmed deck survives a combo");
  lobby().close();
  const result = { ...first, game: { ...first.game, phase: "round-over", roundWinner: 1, completedRounds: 1, roundWins: { 1: 1, 2: 0 } } };
  const preview = match().props.prepare(result);
  match().props.advance(preview);
  assert.equal(match().props.start(), preview);
  assert.deepEqual(preview.kits[1].pile, selected.choices[1][1]);
  assert.equal(preview.game.turn, 2);
  match().props.rematch();
  const replay = match().props.start();
  assert.equal(replay.game.turn, 2);
  assert.equal(replay.round, 1);
  assert.deepEqual(cards.dealt(replay.kits[1]), cards.dealt(first.kits[1]));
  assert.deepEqual(replay.kits[1].pile, selected.choices[1][0]);
  match().props.advance();
  assert.deepEqual(match().props.start().kits[1].pile, changed[0]);
  hooks.unmount();
});
