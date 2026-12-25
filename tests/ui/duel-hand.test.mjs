import assert from "node:assert/strict";
import test from "node:test";
import * as jsxRuntime from "react/jsx-runtime";
import * as motion from "../../app/components/game/window-motion.ts";
import * as damage from "../../app/components/game/damage-flight.ts";
import { duel, finishTurn, play } from "../../app/game/duel/battle.ts";
import * as builds from "../../app/game/duel/builds.ts";
import * as catalog from "../../app/game/duel/catalog.ts";
import * as cards from "../../app/game/duel/cards.ts";
import * as patterns from "../../app/game/duel/patterns.ts";
import * as progression from "../../app/game/element-progression.ts";
import * as presets from "../../app/game/duel/presets.ts";
import * as puzzles from "../../app/game/duel/puzzles.ts";
import * as targets from "../../app/game/duel/targets.ts";
import { createHookRuntime, loadFrontendModule } from "../helpers/frontend-runtime.mjs";
import { element, elements } from "../helpers/elements.mjs";

function screen(index, send) {
  const hooks = createHookRuntime();
  const { duelText } = loadFrontendModule("app/components/game/duel/text.ts", {
    "../../../game/duel/cards": cards, "../../../game/duel/builds": builds, "../../../game/duel/puzzles": puzzles,
  });
  const common = {
    react: hooks.react, "react/jsx-runtime": jsxRuntime, "../../../game/duel/cards": cards,
    "./presentation": { useDuelUI: () => ({ ...duelText(false), active: true }) },
  };
  const { Hand } = loadFrontendModule("app/components/game/duel/hand.tsx", {
    "../pass-material": { printFor: () => ({}) }, "../../../game/duel/catalog": catalog,
    ...common, "./ink": { Face: "figure" }, "../../../game/duel/builds": builds,
  });
  const { Play } = loadFrontendModule("app/components/game/duel/play.tsx", {
    ...common, "../Primitives": { Figure: "span", BackIcon: "i" },
    "../window-motion": motion, "../damage-flight": damage,
    "../../../game/duel/targets": targets, "../../../game/duel/puzzles": puzzles, "./board": { Board: "article" }, "./hand": { Hand },
    "./use-duel-cues": { useDuelCues: ({ table }) => table.turnNumber === 1 ? "opening" : "turn" },
    "./dialogs": {}, "./use-hand": { useHand: options => ({ cancel: () => {}, bind: card => ({ onClick: () => options.select(card) }) }) },
    "../hooks/useRoundProgression": { useRoundProgression: () => ({}) },
    "./use-round": { useRound: (start) => ({ table: start(), send, passing: false, growing: false, collecting: false, waiting: start().game.turn === 2 }) },
  });
  return (table) => {
    const surface = Play({ start: () => table, index, visible: true, paused: false, previewLooks: [] });
    const tree = hooks.render(surface.type, surface.props);
    const stage = element(tree, (n) => n.props.className === "unity-game-stage");
    const keys = stage.props.children.flatMap((n) => n?.key == null ? [] : [n.key]);
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(elements(stage, n => n.props.className === "unity-turn-banner").length, 0);
    assert.equal(element(stage, n => n.type === "article").props.cue, table.turnNumber === 1 ? "opening" : "turn");
    const hand = element(stage, (n) => n.type === Hand);
    const row = Hand(hand.props);
    if (index !== undefined) return { stage, row, board: element(stage, n => n.type === "article").props };
    return elements(row, (n) => n.type === "button").map((n) => [n.props["aria-label"], n.props.disabled]);
  };
}

test("the equipped ice material stays on the owner's signs and frozen cells and leaves the target and timers readable", () => {
  const hooks = createHookRuntime();
  const passes = progression.initialPasses();
  Object.assign(passes.ice, { xp: 124000, premium: true, style: { v: 1, steps: [20, 80, 100] } });
  const materials = loadFrontendModule("app/components/game/pass-material.ts", { "../../game/element-progression": progression });
  const { Board } = loadFrontendModule("app/components/game/duel/board.tsx", {
    react: { ...hooks.react, useLayoutEffect: hooks.react.useEffect }, "react/jsx-runtime": jsxRuntime, "../damage-flight": damage,
    "../Primitives": { Figure: "mark" }, "../../../game/duel/cards": cards, "./ink": { Sign: "sign" },
    "./presentation": { useDuelUI: () => ({ en: true, league: passes }) },
    "../../../game/duel/patterns": patterns, "./use-round": { address: i => String(i) },
    "../pass-material": materials, "../../../game/duel/catalog": catalog,
  });
  const table = duel({ x: "ice", o: "ice", size: 3, unlock: "split" });
  table.game.board[1] = 1;
  table.game.board[2] = 2;
  table.game.frozen[3] = { owner: 1, turns: 2 };
  table.game.frozen[4] = { owner: 2, turns: 1 };
  const render = viewing => elements(hooks.render(Board, { viewing, table, targets: [0], hover: 0, card: "place",
    collecting: false, growing: false, hits: 0 }), n => n.type === "button");
  for (const viewer of [1, 2]) {
    const buttons = render(viewer);
    assert.equal(buttons.length, 9);
    assert.match(buttons[0].props.className, /targetable/);
    assert.deepEqual(buttons.filter(b => b.props["data-paper"] === "ice").map(b => b.props["data-cell-index"]), [viewer, viewer + 2]);
    assert.equal(buttons[viewer].props["data-shade"], 20);
    assert.equal(buttons[viewer + 2].props["data-finish"], "80 100");
    assert.match(buttons[3].props["aria-label"], /Ice X · 2/);
    assert.match(buttons[4].props["aria-label"], /Ice O · 1/);
  }
  passes.ice.premium = false;
  assert.ok(render(1).every(b => b.props["data-paper"] === undefined));
  hooks.unmount();
});

test("the Echo hint first directs the player to Trace and cannot spend an ordinary placement on its cell", () => {
  const index = puzzles.puzzles.findIndex((p, i) => i >= puzzles.firstCombo && p.deck === "echo");
  const start = puzzles.startPuzzle(index);
  const actions = [];
  const render = screen(index, cmd => actions.push(cmd));
  element(render(start).stage, n => n.props.children === "Подсказка").props.onClick();
  const hint = render(start);
  assert.equal(hint.board.targets.length, 0);
  hint.board.onCell(10);
  assert.equal(actions.length, 0);
  const first = element(hint.row, n => n.props["data-hint"]);
  assert.equal(first.props["aria-label"], cards.CARDS.trace.name);
  first.props.onClick();
  const ready = render(start);
  assert.deepEqual([...ready.board.targets], [10]);
  ready.board.onCell(10);
  assert.equal(actions[0].move.card, "trace");
  const next = render(play(start, actions[0].move));
  assert.equal(element(next.row, n => n.props["data-hint"]).props["aria-label"], cards.CARDS.twins.name);
});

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
  const initial = presets.presetsFor(props.options, "x");
  const [first, second] = initial.choices;
  const changed = builds.replaceCard("stone", first, 1, "anchor", "pillar");
  props.saveDraft(presets.withPresets(props.options, "x", { index: 0, choices: [changed, second] }));
  return changed;
}

test("the simulator keeps a challenge seed without a back button while a recorded rematch gets a new identity", () => {
  for (const session of [undefined, { mode: "bot" }]) {
    const hooks = createHookRuntime();
    const { Duel, splitDefaults } = loadFrontendModule("app/components/game/duel/Duel.tsx", {
      react: hooks.react, "react/jsx-runtime": jsxRuntime, "../../../game/duel/battle": { duel },
      "../../../game/duel/presets": presets, "../../../game/duel/puzzles": puzzles,
      "./presentation": { useDuelUI: () => ({ session }) }, "./play": { Play: "play" },
      "./style.css": {}, "./ink.css": {}, "./mobile.css": {}, "./deck-editor.css": {},
    });
    const render = () => element(hooks.render(Duel, { options: splitDefaults, seed: "51", Lobby: "lobby" }), n => n.type === "play").props;
    const first = render();
    first.rematch();
    const second = render();
    assert.equal(second.start().game.turn, 2);
    if (session) assert.notEqual(second.seed, first.seed);
    else {
      assert.equal(second.seed, first.seed);
      assert.deepEqual(cards.dealt(first.start().kits[1]), cards.dealt(second.start().kits[1]));
    }
    hooks.unmount();
  }
});

test("the simulator holds the chosen cards during practice and reuses the shown hand next round", () => {
  const hooks = createHookRuntime();
  const { Duel, splitDefaults } = loadFrontendModule("app/components/game/duel/Duel.tsx", {
    react: hooks.react, "react/jsx-runtime": jsxRuntime, "../../../game/duel/battle": { duel },
    "../../../game/duel/presets": presets, "../../../game/duel/puzzles": puzzles,
    "./presentation": { useDuelUI: () => ({}) }, "./play": { Play: "play" },
    "./style.css": {}, "./ink.css": {}, "./mobile.css": {}, "./deck-editor.css": {},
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
