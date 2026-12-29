import assert from "node:assert/strict";
import test from "node:test";
import * as jsxRuntime from "react/jsx-runtime";
import * as motion from "../../app/components/game/window-motion.ts";
import * as damage from "../../app/components/game/damage-flight.ts";
import * as interaction from "../../app/game/card-interaction.ts";
import * as battle from "../../app/game/duel/battle.ts";
import { seededDecision } from "../../app/game/duel/bot.ts";
import * as builds from "../../app/game/duel/builds.ts";
import * as catalog from "../../app/game/duel/catalog.ts";
import * as cards from "../../app/game/duel/cards.ts";
import * as combos from "../../app/game/duel/combos.ts";
import * as patterns from "../../app/game/duel/patterns.ts";
import * as progression from "../../app/game/element-progression.ts";
import * as presets from "../../app/game/duel/presets.ts";
import * as puzzles from "../../app/game/duel/puzzles.ts";
import * as targets from "../../app/game/duel/targets.ts";
import { createAnimationClock, createHookRuntime, loadFrontendModule } from "../helpers/frontend-runtime.mjs";
import { element, elements } from "../helpers/elements.mjs";

const { duel, finishTurn, play } = battle;

function screen(index, send, session, en = false, pointer) {
  const hooks = pointer?.hooks ?? createHookRuntime();
  const { duelText } = loadFrontendModule("app/components/game/duel/text.ts", {
    "../../../game/duel/cards": cards, "../../../game/duel/builds": builds, "../../../game/duel/puzzles": puzzles,
  });
  const common = {
    react: { ...hooks.react, useId: () => "hand-" }, "react/jsx-runtime": jsxRuntime, "../../../game/duel/cards": cards,
    "./presentation": { useDuelUI: rules => ({ ...duelText(en, undefined, rules), active: true, session }) },
  };
  const { Hand } = loadFrontendModule("app/components/game/duel/hand.tsx", {
    "../pass-material": { printFor: () => ({}) }, "../../../game/duel/catalog": catalog,
    ...common, "./ink": { Face: "figure" }, "../../../game/duel/builds": builds,
  });
  const { Play } = loadFrontendModule("app/components/game/duel/play.tsx", {
    ...common, "../Primitives": { Figure: "span", BackIcon: "i" }, "../../../game/duel/battle": battle,
    "../../../game/duel/combos": combos,
    "../window-motion": motion, "../damage-flight": damage,
    "../../../game/duel/targets": targets, "../../../game/duel/puzzles": puzzles, "./board": { Board: "article" }, "./hand": { Hand },
    "./use-duel-cues": { useDuelCues: ({ table }) => table.turnNumber === 1 ? "opening" : "turn" },
    "./dialogs": { Sheet: "overlay", damageText: table => String(table.game.lastGain) },
    "./use-hand": pointer?.hand ?? { useHand: options => ({ cancel: () => {}, bind: card => ({ onClick: () => options.select(card) }) }) },
    "../hooks/useRoundProgression": { useRoundProgression: () => ({}) },
    "./use-round": { useRound: (start) => ({ table: start(), send, reset: () => send("reset"), undo: () => send("undo"),
      passing: false, growing: false, collecting: false, waiting: start().game.turn === 2 }) },
  });
  return (table, example, move) => {
    const surface = Play({ start: () => table, index, visible: true, paused: false, previewLooks: [], example });
    const tree = hooks.render(surface.type, { ...surface.props, round: { ...surface.props.round, move } });
    hooks.commit();
    const stage = element(tree, (n) => n.props.className === "unity-game-stage");
    const keys = stage.props.children.flatMap((n) => n?.key == null ? [] : [n.key]);
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(elements(stage, n => n.props.className === "unity-turn-banner").length, 0);
    assert.equal(element(stage, n => n.type === "article").props.cue, table.turnNumber === 1 ? "opening" : "turn");
    const hand = element(stage, (n) => n.type === Hand);
    const row = Hand(hand.props);
    if (index !== undefined || session || example) return { stage, tree, row, board: element(stage, n => n.type === "article").props };
    return elements(row, (n) => n.type === "button").map((n) => [n.props["aria-label"], n.props.disabled]);
  };
}

test("the playable previews guide real taps on source and destination, including Fuse and its capture, and allow retry", () => {
  const actions = [];
  const render = screen(undefined, command => actions.push(command));
  for (const example of combos.combos) {
    let table = combos.startCombo(example);
    const draw = () => render(table, example);
    for (const move of example.solution) {
      if (move.card !== "place") {
        const prompt = draw();
        const hint = element(prompt.row, n => n.props["data-hint"]);
        assert.equal(hint.props["aria-label"], cards.CARDS[move.card].name);
        prompt.board.onCell(0);
        assert.equal(actions.length, 0);
        hint.props.onClick();
      } else {
        const prompt = draw();
        prompt.board.onCell(move.at);
        assert.equal(actions.length, 0);
        element(prompt.stage, n => n.props.children === "Захват").props.onClick();
      }
      for (const at of [move.at, move.to].filter(value => value >= 0)) {
        const { board } = draw();
        assert.deepEqual([...board.targets], [at], move.card);
        board.onCell(at);
      }
      assert.equal(actions.length, 1, move.card);
      const { move: actual } = actions.shift();
      assert.deepEqual(actual, move);
      table = play(table, actual);
    }
    const outcome = element(draw().tree, n => n.props.example && n.props.retry);
    const result = outcome.type(outcome.props);
    assert.equal(result.props.title, "Получилось!");
    element(result, n => n.props.children === "Ещё раз").props.onClick();
    assert.equal(actions.shift(), "reset");
  }
});

test("dragging an alternative in a trial follows that card and hides any previous source until cancelled", async () => {
  const hooks = createHookRuntime();
  const clock = createAnimationClock();
  const document = new EventTarget();
  document.elementFromPoint = () => ({
    closest: selector => selector === ".unity-board" ? document : selector === "[data-cell-index]" ? { dataset: { cellIndex: "4" } } : null,
  });
  const hand = loadFrontendModule("app/components/game/duel/use-hand.ts", {
    react: hooks.react, "../../../game/card-interaction": interaction,
  }, { ...clock.globals, document, window: Object.assign(new EventTarget(), clock.globals.window) });
  const actions = [];
  const render = screen(undefined, command => actions.push(command), undefined, false, { hooks, hand });
  const example = combos.comboFor("basic", "cut");
  const table = combos.startCombo(example);
  const draw = () => render(table, example);
  const card = key => element(draw().row, n => n.props["data-lab-card"] === key).props;
  const down = { isPrimary: true, button: 0, pointerId: 7, clientX: 0, clientY: 0, currentTarget: { setPointerCapture() {} } };
  const over = { ...down, clientX: 60 };
  async function drag() {
    card("corner").onPointerDown(down);
    card("corner").onPointerMove(over);
    await clock.tickFrame();
    const { board } = draw();
    assert.deepEqual([...board.targets], [0, 4, 20]);
    assert.equal(board.hover, 4);
    assert.equal(board.source, null);
    assert.match(board.text, /свободный угол/);
  }
  await drag();
  card("corner").onPointerCancel(over);
  assert.equal(card("aid")["data-hint"], true);
  card("cut").onClick({ detail: 0 });
  draw().board.onCell(6);
  assert.equal(draw().board.source, 6);
  await drag();
  card("corner").onPointerCancel(over);
  assert.equal(draw().board.source, 6);
  await drag();
  card("corner").onPointerUp(over);
  assert.deepEqual(actions.map(action => action.move), [{ card: "corner", at: 4 }]);
  hooks.unmount();
  assert.equal(clock.timers.size, 0);
  assert.equal(clock.frames.size, 0);
});

test("the trial recognizes another winning line and does not ask to undo it", () => {
  const example = combos.combos.find(c => c.solution[0].card === "sleet" && c.solution[1].card === "fall");
  const table = combos.startCombo(example);
  const first = play(table, { card: "frost", at: 22 });
  assert.notEqual(first, table);
  const next = combos.comboClue(example, first);
  assert.ok(next);
  const finish = play(first, next);
  assert.equal(finish.game.gameWinner, 1);
  const render = screen();
  const result = element(render(finish, example).tree, n => n.props.example && n.props.retry);
  assert.equal(result.type(result.props).props.title, "Другое решение!");
});

test("tapping an unavailable opening card explains the missing setup without consuming an action", () => {
  const missing = new Set();
  for (const en of [false, true]) {
    const render = screen(undefined, assert.fail, { mode: "bot", tips: { enabled: true } }, en);
    for (const deck of cards.deckList) {
      for (const tier of [1, 2]) {
        for (const kind of builds.ROUNDS[deck][tier - 1].cards) {
          const build = builds.starter(deck);
          if (!build[tier - 1].includes(kind)) build[tier - 1][0] = kind;
          const options = { x: deck, buildX: build, o: "basic", unlock: "split", size: tier + 2 };
          let opening;
          for (let offsetX = 0; offsetX < 10; offsetX++) {
            const table = duel({ ...options, offsetX });
            if (cards.dealt(table.kits[1]).includes(kind)) { opening = table; break; }
          }
          assert.ok(opening);
          if (targets.legalMoves(opening, kind).length) continue;
          missing.add(kind);
          const snapshot = structuredClone(opening);
          const view = render(opening);
          const card = elements(view.row, n => n.type === "button")[cards.dealt(opening.kits[1]).indexOf(kind)];
          card.props.onClick({ detail: 0 });
          const { board, row } = render(opening);
          assert.doesNotMatch(board.text, /нет цели|No target/i, kind);
          assert.match(board.text, en ? /[a-z]/ : /[а-я]/, kind);
          if (kind === "flank") assert.match(board.text, en ? /X.*corner/ : /X.*угол/);
          if (kind === "bolt") assert.match(board.text, en ? /diagonal/ : /диагонал/);
          if (kind === "swap") assert.match(board.text, en ? /side|next to|neighbo/ : /сторон|сосед/);
          assert.equal(elements(row, n => n.props["aria-pressed"] === true).length, 0);
          assert.deepEqual(opening, snapshot);
        }
      }
    }
  }
  assert.ok(missing.size >= 36);
});

test("the guide explains an anchor only if removing its protection would give the card a target", () => {
  const collection = catalog.battleCollection([]);
  for (const [x, o, first, seed, kind] of [["air", "stone", 2, "4", "sail"], ["stone", "echo", 1, "1", "flank"]]) {
    let table = duel({ x, o, first, match: true, unlock: "split", deal: { seed },
      buildX: catalog.battlePresets(collection, "x", x).choices[0],
      buildO: catalog.battlePresets(collection, "o", o).choices[0] });
    if (first === 1) table = finishTurn(play(table, { card: "anchor", at: 0 }));
    table = finishTurn(play(table, seededDecision(table, "defend", seed, false).move));
    assert.equal(table.kits[first].anchor, 0);
    const snapshot = structuredClone(table);
    const free = structuredClone(table);
    free.kits[first].anchor = null;
    assert.equal(targets.legalMoves(table, kind).length, 0);
    assert.equal(targets.legalMoves(free, kind).length, 2);
    for (const en of [false, true]) {
      const render = screen(undefined, assert.fail, { mode: "bot", tips: { enabled: true } }, en);
      const hint = position => {
        const view = render(position);
        elements(view.row, n => n.type === "button")[cards.dealt(position.kits[1]).indexOf(kind)].props.onClick({ detail: 0 });
        return render(position).board.text;
      };
      assert.match(hint(table), en ? /anchor/i : /опор/i);
      const blocked = structuredClone(table);
      blocked.game.board[2] = 1;
      blocked.game.board[6] = 1;
      assert.doesNotMatch(hint(blocked), en ? /anchor/i : /опор/i);
      assert.deepEqual(table, snapshot);
    }
  }
});

test("in a bot match a new player sees the objective, the new hand and a real scoring alternative without spending a card", () => {
  const sent = [];
  const ui = { mode: "bot", tips: { enabled: true } };
  const render = screen(undefined, command => sent.push(command), ui);
  const opening = duel({ x: "basic", o: "echo", unlock: "split" });
  assert.match(render(opening).board.text, /3 X/);
  assert.match(render({ ...opening, turnNumber: 3 }).board.text, /тройк/);
  const table = structuredClone(opening);
  table.game.board[0] = 1;
  table.game.board[4] = 1;
  table.turnNumber = 5;
  const start = structuredClone(table);
  const ready = render(table);
  assert.match(ready.board.text, /Углы/);
  const click = (row, label) => element(row, n => n.props["aria-label"] === label).props.onClick();
  click(ready.row, "Углы");
  const selected = render(table);
  assert.equal(selected.board.gains.get(8), 4);
  assert.equal(selected.board.gains.get(2), 4);
  assert.equal(selected.board.gains.has(4), false);
  assert.deepEqual(table, start);
  assert.equal(sent.length, 0);
  ui.tips.enabled = false;
  assert.equal(render(table).board.gains, undefined);
  ui.tips.enabled = true;
  render(table).board.onCell(8);
  assert.deepEqual(sent[0].move, { card: "corner", at: 8 });
  assert.equal(play(table, sent[0].move).game.lastGain, 4);
});

test("after a real first move the second-action hint points to a scoring card without locking the other plays", () => {
  const example = combos.combos.find(c => c.solution[0].card === "aid" && c.solution[1].card === "cut");
  const table = play(combos.startCombo(example), example.solution[0]);
  const sent = [];
  const ui = { mode: "bot", tips: { enabled: true } };
  const render = screen(undefined, command => sent.push(command), ui);
  const step = render(table);
  assert.match(step.board.text, /Подмога.*Косая.*6/);
  assert.equal(element(step.row, n => n.props["data-hint"]).props["aria-label"], "Косая");
  element(step.row, n => n.props["aria-label"] === "Косая").props.onClick();
  render(table).board.onCell(22);
  assert.equal(render(table).board.gains.get(18), 6);
  const fresh = screen(undefined, cmd => sent.push(cmd), ui);
  fresh(table).board.onCell(0);
  fresh(table).board.onCell(0);
  assert.equal(sent.length, 0);
  element(fresh(table).row, n => n.props["aria-label"] === "Углы").props.onClick();
  fresh(table).board.onCell(0);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].move, { card: "corner", at: 0 });
  for (const mode of ["online", "local", "bot"]) {
    const off = screen(undefined, assert.fail, { mode, tips: { enabled: mode !== "bot" } })(table);
    assert.doesNotMatch(off.board.text, /Косая/);
    assert.equal(elements(off.row, n => n.props["data-hint"]).length, 0);
  }
});

test("the first round flags open lines only while the player is choosing how to respond", () => {
  const table = duel({ x: "basic", o: "echo", unlock: "split" });
  table.turnNumber = 5;
  table.kits[1].draw.cards = ["corner", "center", "step"];
  table.game.board = [2, null, 2, null, 1, null, null, null, null];
  const ui = { mode: "bot", tips: { enabled: true } };
  const render = screen(undefined, assert.fail, ui);
  const decision = render(table);
  assert.match(decision.board.text, /перекрыть/);
  assert.deepEqual(decision.board.threats, [1]);
  element(decision.row, n => n.props["aria-label"] === "Углы").props.onClick();
  assert.equal(render(table).board.threats, undefined);
  const reset = screen(undefined, assert.fail, ui);
  assert.equal(reset({ ...table, burning: [0] }).board.threats, undefined);
  const own = structuredClone(table);
  own.game.board[3] = 1;
  assert.equal(reset(own).board.threats, undefined);
  const ice = structuredClone(table);
  ice.game.frozen[1] = { owner: 2, turns: 2 };
  assert.equal(reset(ice).board.threats, undefined);
  ui.tips.enabled = false;
  assert.equal(reset(table).board.threats, undefined);
  for (const mode of ["online", "local"]) {
    const view = screen(undefined, assert.fail, { mode, tips: { enabled: true } });
    assert.equal(view(table).board.threats, undefined);
  }
});

test("the guide only promises a win from a scoring card in hand and waits for selection to reveal targets", () => {
  const table = duel({ x: "basic", o: "echo", unlock: "split" });
  table.turnNumber = 9;
  table.game.board[0] = table.game.board[4] = 1;
  table.game.scores[1] = 6;
  const render = screen(undefined, assert.fail, { mode: "bot", tips: { enabled: true } });
  const bonus = render(table).board;
  assert.match(bonus.text, /Углы/);
  assert.match(bonus.text, /раунд/);
  const win = structuredClone(table);
  win.kits[1].draw.cards = ["center", "step", "rim"];
  assert.doesNotMatch(render(win).board.text, /раунд/);
  win.game.scores[1] = 7;
  const ready = render(win);
  assert.match(ready.board.text, /Фигура.*раунд/);
  assert.deepEqual([...ready.board.targets], []);
  element(ready.row, n => n.props["aria-label"] === "Фигура").props.onClick();
  const closing = render(win).board;
  assert.equal(closing.gains.get(8), play(win, { card: "center", at: 8 }).game.lastGain);
  assert.equal(closing.gains.get(8), 3);
});

test("tips stay out of local and network games and respect the language and a frozen card", () => {
  const table = duel({ x: "basic", o: "ice", unlock: "split" });
  for (const mode of ["online", "local"]) {
    const render = screen(undefined, assert.fail, { mode, tips: { enabled: true } });
    assert.doesNotMatch(render(table).board.text, /3 X/);
    element(render(table).row, n => n.props["aria-label"] === "Углы").props.onClick();
    assert.equal(render(table).board.gains, undefined);
  }
  const render = screen(undefined, assert.fail, { mode: "bot", tips: { enabled: true } }, true);
  assert.match(render(table).board.text, /3 X/);
  table.turnNumber = 5;
  table.kits[1].chilled = true;
  table.game.board[0] = table.game.board[4] = 1;
  assert.match(render(table).board.text, /frozen/);
  assert.doesNotMatch(render(table).board.text, /damage/);
});

test("the equipped ice material stays on the owner's signs and frozen cells and leaves the target and timers readable", () => {
  const hooks = createHookRuntime();
  const passes = progression.initialPasses();
  Object.assign(passes.ice, { xp: 124000, premium: true, style: { v: 1, steps: [20, 80, 100] } });
  const materials = loadFrontendModule("app/components/game/pass-material.ts", { "../../game/element-progression": progression });
  const { Board } = loadFrontendModule("app/components/game/duel/board.tsx", {
    react: { ...hooks.react, useLayoutEffect: hooks.react.useEffect }, "react/jsx-runtime": jsxRuntime, "../damage-flight": damage,
    "../Primitives": { Figure: "mark" }, "../../../game/duel/cards": cards, "./ink": { Sign: "sign" },
    "./use-hand": { useCellHold: () => ({ bind: () => ({}) }) },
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
  for (const move of [{ card: "corner", at: 0 }, { card: "center", at: 6 },
    { card: "truss", at: 0, to: 1 }, { card: "center", at: 2 }]) {
    const names = cards.dealt(table.kits[1]).map((id) => cards.CARDS[id].name);
    assert.deepEqual(render(table).map(([name]) => name), names);
    const next = play(table, move);
    assert.notEqual(next, table);
    assert.deepEqual(render(next).map(([name]) => name), names);
    table = finishTurn(next);
  }
  assert.deepEqual(render(table).map(([name]) => name), ["Углы", "Кладка", "Балка"]);
});

test("in round three a spent card stays in its slot, cannot be played again and is not refilled mid-turn", () => {
  const render = screen();
  const table = duel({ x: "echo", o: "ice", size: 5, unlock: "split", deal: { seed: "two" } });
  const move = targets.legalMoves(table).find(({ card }) => card !== "place");
  assert.ok(move);
  const next = play(table, move);
  assert.equal(cards.remaining(next), 1);
  assert.deepEqual(render(next), [...render(table).map(([name]) => [name, name === cards.CARDS[move.card].name]), ["Наугад", false]]);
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

test("inspection describes both traces, ice ownership and the actual mark independently of whose turn it is", () => {
  const hooks = createHookRuntime();
  const table = duel({ x: "echo", o: "stone", size: 3, unlock: "split" });
  table.kits[1].echo = { at: 1, left: 3 };
  table.kits[2].echo = { at: 1, left: 1 };
  table.game.board[1] = 2;
  table.burning = [1];
  table.game.board[2] = 1;
  table.kits[1].anchor = 2;
  table.game.frozen[4] = { owner: 2, turns: 2 };
  let at;
  let en;
  const { Board } = loadFrontendModule("app/components/game/duel/board.tsx", {
    react: { ...hooks.react, useLayoutEffect: hooks.react.useEffect }, "react/jsx-runtime": jsxRuntime, "../damage-flight": damage,
    "../Primitives": { Figure: "mark" }, "../../../game/duel/cards": cards, "./ink": { Sign: "sign" },
    "./presentation": { useDuelUI: () => ({ en }) },
    "../../../game/duel/patterns": patterns, "./use-round": { address: i => "C" + i },
    "../pass-material": { printFor: () => ({}) }, "../../../game/duel/catalog": catalog,
    "./use-hand": { useCellHold: (state, enabled) => ({ bind: () => ({}), reading: enabled ? { table: state, at } : null }) },
  });
  const read = (index, english = false) => {
    at = index;
    en = english;
    const board = hooks.render(Board, { viewing: 2, table, targets: [], readable: true, disabled: true });
    const panel = element(board, child => child.props.at === index && child.props.table === table);
    return JSON.stringify(panel.type(panel.props)).replaceAll(/[,"{}:\[\]]/g, " ").replaceAll(/\s+/g, " ");
  };
  assert.match(read(1), /След Эха · X × 3 .*След Эха · O × 1 .*Фигура O .*Огонь .*В конце хода O станет X/);
  assert.match(read(2), /Фигура X .*Опора .*Переживёт один сбор/);
  assert.match(read(4), /Лёд · O .*второго хода O/);
  assert.doesNotMatch(read(4), /Фигура O/);
  assert.match(read(4, true), /Ice · O .*second turn for O/);
  assert.match(read(5), /Свободна/);
  table.game.board[5] = 1;
  assert.match(read(5), /Фигура X/);
  assert.equal(read(5).match(/Без эффектов/g).length, 1);
  assert.equal(read(5, true).match(/No effects/g).length, 1);
  table.burning = [];
  assert.doesNotMatch(read(1), /Огонь/);
  hooks.unmount();
});

test("a double tap never places a free mark, even in a charged fire hand, and the reserve accepts no coordinates", () => {
  for (const mode of ["local", "bot", "online"]) {
    const sent = [];
    const screenFor = screen(undefined, command => sent.push(structuredClone(command)), { mode });
    const table = duel({ x: "basic", o: "basic", unlock: "split" });
    for (const at of [0,0,4]) screenFor(table).board.onCell(at);
    const buttons = t => elements(screenFor(t).row, n => n.type === "button");
    assert.equal(buttons(table).length, 3);
    const dead = structuredClone(table);
    dead.kits[1].chilled = true;
    const reserve = buttons(dead);
    assert.equal(reserve.length, 4);
    assert.equal(reserve[3].props["aria-label"], "Наугад");
    assert.ok(reserve[3].props["data-hint"]);
    screenFor(dead).board.onCell(1);
    assert.deepEqual(sent, []);
    reserve[3].props.onClick();
    assert.deepEqual(sent.splice(0), [{ move: { card: "place", at: -1 } }]);
    const used = play(dead, { card: "place", at: -1 });
    const discarded = elements(screenFor(used, undefined, { card: "place", at: -1 }).row, n => n.type === "button");
    assert.equal(discarded.length, 4);
    assert.equal(discarded[3].props.disabled, true);
    assert.match(discarded[3].props.className, /lab-spent/);
    assert.equal(buttons(battle.finishTurn(used)).length, 3);
    const hot = structuredClone(table);
    hot.kits[1].hot = true;
    hot.game.board[0] = 1;
    hot.game.board[1] = 2;
    screenFor(hot).board.onCell(1);
    screenFor(hot).board.onCell(1);
    assert.deepEqual(sent, []);
    element(screenFor(hot).stage, n => n.props.children === "Захват").props.onClick();
    const armed = screenFor(hot).board;
    assert.deepEqual([...armed.targets], [1]);
    armed.onCell(1);
    assert.deepEqual(sent, [{ move: { card: "place", at: 1 } }]);
  }
});

test("rejoining an old match keeps the old card names, targets and instructions until it ends", () => {
  for (const en of [false, true]) {
    const { duelText } = loadFrontendModule("app/components/game/duel/text.ts", {
      "../../../game/duel/cards": cards, "../../../game/duel/builds": builds, "../../../game/duel/puzzles": puzzles,
    });
    const text = duelText(en, undefined, 1);
    const modern = duelText(en);
    const t = duel({ x: "basic", o: "basic", unlock: "split", rules: 1 });
    delete t.rules;
    t.kits[1].draw.cards = ["corner", "center", "step"];
    const rendered = screen(undefined, () => {}, { mode: "online" }, en)(t);
    const labels = elements(rendered.row, n => n.type === "button").map(n => n.props["aria-label"]);
    assert.deepEqual(labels, en ? ["Corner","Center","Step"] : ["Угол","Центр","Шаг"]);
    for (const card of ["fuse","ember","corner","center","follow","step","leap","swap","exchange","pivot"]) {
      assert.notEqual(text.info(card, true), modern.info(card, true));
    }
    assert.doesNotMatch(text.info("ember", true), /Capture|Захват/);
    assert.match(modern.info("ember", true), /Capture|Захват/);
    assert.doesNotMatch(text.direct("step"), /copy|копия/);
  }
});

test("a change of viewport during a hit keeps the marks aimed at the health bar and releases the listener", () => {
  const hooks = createHookRuntime();
  const events = new Map();
  const window = {
    addEventListener(name, callback) { events.set(name, callback); },
    removeEventListener(name, callback) { if (events.get(name) === callback) events.delete(name); },
  };
  const { Board } = loadFrontendModule("app/components/game/duel/board.tsx", {
    react: { ...hooks.react, useLayoutEffect: hooks.react.useEffect }, "react/jsx-runtime": jsxRuntime, "../damage-flight": damage,
    "../Primitives": { Figure: "mark" }, "../../../game/duel/cards": cards, "./ink": { Sign: "sign" },
    "./presentation": { useDuelUI: () => ({ en: false }) },
    "../../../game/duel/patterns": patterns, "./use-round": { address: i => "C" + i },
    "../pass-material": { printFor: () => ({}) }, "../../../game/duel/catalog": catalog,
    "./use-hand": { useCellHold: () => ({ bind: () => ({}) }) },
  }, { window });
  const start = duel({ x: "basic", o: "basic", unlock: "split" });
  start.game.board[0] = start.game.board[1] = 1;
  start.kits[1].draw.cards = ["center", "flank", "step"];
  const table = play(start, { card: "center", at: 2 });
  const bar = { top: 20, left: 10, width: 100, height: 6 };
  const cells = table.game.board.map((_, i) => ({
    getBoundingClientRect: () => ({ left: i * 40, top: 100, width: 40, height: 40 }),
    style: { setProperty(name, value) { this[name] = value; } },
  }));
  function render(collecting) {
    const tree = hooks.render(Board, { table, collecting, hits: 0, viewing: 1, targets: [] });
    const field = element(tree, child => child.props.role === "group");
    field.props.ref.current = {
      closest: () => ({ querySelector: () => ({ getBoundingClientRect: () => bar }) }),
      querySelectorAll: () => cells,
    };
    hooks.commit();
  }
  render(true);
  assert.equal(cells[0].style["--flight-dy"], "-97px");
  const x = parseFloat(cells[0].style["--flight-dx"]);
  bar.top = 60;
  bar.left += 77;
  events.get("resize")?.();
  assert.equal(cells[0].style["--flight-dy"], "-57px");
  assert.equal(parseFloat(cells[0].style["--flight-dx"]), x + 77);
  render(false);
  assert.equal(events.size, 0);
  render(true);
  hooks.unmount();
  assert.equal(events.size, 0);
});

test("a hand after a charged capture offers a fresh, clickable reserve and marks only its own use", () => {
  const sent = [];
  const screenFor = screen(undefined, command => sent.push(structuredClone(command)), { mode: "bot" });
  const table = duel({ x: "fire", o: "basic", size: 5, unlock: "split" });
  table.kits[1].draw.cards = ["brand", "flash", "follow"];
  table.kits[1].hot = true;
  table.game.board[12] = 1;
  table.game.board[13] = 2;
  const capture = { card: "place", at: 13 };
  const after = play(table, capture);
  const fourth = (state, last) => element(screenFor(state, undefined, last).row, n => n.props["aria-label"] === "Наугад").props;
  const button = fourth(after, capture);
  assert.doesNotMatch(button.className, /lab-spent/);
  assert.ok(!button.disabled);
  button.onClick();
  const reserve = { card: "place", at: -1 };
  assert.deepEqual(sent, [{ move: reserve }]);
  assert.match(fourth(play(after, reserve), reserve).className, /lab-spent/);
});
