import assert from "node:assert/strict";
import test from "node:test";
import * as builds from "../../app/game/duel/builds.ts";
import * as battleRules from "../../app/game/duel/battle.ts";
import * as cards from "../../app/game/duel/cards.ts";
import * as catalog from "../../app/game/duel/catalog.ts";
import * as combos from "../../app/game/duel/combos.ts";
import * as opening from "../../app/game/duel/opening.ts";
import * as ideasModule from "../../app/game/duel/starter-ideas.ts";
import * as proofs from "../../app/game/round-progression.ts";
import * as paths from "../../app/game/path-rewards.ts";
import * as presets from "../../app/game/duel/presets.ts";
import * as puzzles from "../../app/game/duel/puzzles.ts";
import * as local from "../../app/game/local-player-progress.ts";
import * as passes from "../../app/game/element-progression.ts";
import * as saved from "../../app/game/saved-decks.ts";
import { commitLocalProgressOperation } from "../../app/game/local-progress-commit.ts";
import { readProgressOperations } from "../../app/game/progress-operation-queue.ts";
import { createHookRuntime, jsxRuntime, loadFrontendModule, memoryStorage } from "../helpers/frontend-runtime.mjs";
import { element, elements } from "../helpers/elements.mjs";

function fixture(focus = null, afterMatch = false, reduce = false, en = false, extras = []) {
  const page = createHookRuntime(), modal = createHookRuntime(), progress = createHookRuntime(), panel = createHookRuntime();
  const storage = memoryStorage();
  const visits = [];
  let snapshot = local.initialLocalPlayerProgress();
  snapshot.battle.owned.push(...extras);
  if (focus) snapshot.battle.owned.push(focus);
  const { useElementProgression } = loadFrontendModule("app/components/game/hooks/useElementProgression.ts", {
    "../../../game/round-progression": proofs, "../../../game/path-rewards": paths,
    react: progress.react, "../../../game/element-progression": passes, "../../../game/saved-decks": saved,
    "../../../game/duel/catalog": catalog, "../../../game/local-player-progress": local,
  }, { crypto });
  function commit(op, next) {
    commitLocalProgressOperation(storage, op, next);
    snapshot = next;
    progression.sync(snapshot);
  }
  const state = () => progress.render(() => useElementProgression(commit, () => snapshot, () => {}, snapshot));
  let progression = state();
  progression.sync(snapshot);
  const load = (file, deps) => loadFrontendModule("app/components/game/duel/" + file, { "react/jsx-runtime": jsxRuntime, ...deps });
  const deps = { "../../../game/duel/cards": cards, "../../../game/duel/puzzles": puzzles, "../../../game/duel/builds": builds };
  const { duelText } = load("text.ts", deps);
  const common = {
    "../../../game/duel/starter-ideas": ideasModule,
    ...deps, "./presentation": { useDuelUI: () => ({ ...duelText(en), onMenu: () => visits.push("menu") }) },
    "./ink": { Sample: "card" }, "../window-motion": { motionWindow: () => ({}) }, "../Primitives": {},
  };
  const dialogDeps = { ...common, "./show-time": {}, react: page.react, "../../../game/duel/presets": presets,
    "../../../game/duel/battle": battleRules,
    "../GameOverlays": {}, "../../../game/round-transition": {}, "./text": { duelText } };
  const dialogs = load("dialogs.tsx", dialogDeps);
  const pickers = {};
  const chooser = createHookRuntime();
  const plan = load("BuildIdeas.tsx", { ...common, react: { ...chooser.react, useId: () => "idea-" },
    "../../../game/duel/opening": opening });
  const editor = load("deck-editor.tsx", { ...common, react: modal.react,
    "./BuildIdeas": plan,
    "./use-build-motion": load("use-build-motion.ts", { react: { ...modal.react, useLayoutEffect: modal.react.useEffect } }),
    "../../../game/duel/combos": combos,
    "../../../game/duel/opening": opening,
    "../../../game/duel/catalog": catalog, "../../../game/element-progression": passes });
  const sheet = load("BuildSheet.tsx", { ...common, react: panel.react, "./dialogs": dialogs,
    "./ComboTrial": { ComboTrial: "trial" },
    "./deck-editor": editor, "../../../game/duel/catalog": catalog });
  const { Lineup } = load("Lineup.tsx", { ...common, react: page.react, "../Image": {}, "./dialogs": dialogs,
    "./BuildSheet": sheet, "./ComboTrial": { ComboTrial: "trial" },
    "../../../game/duel/catalog": catalog, "../../../game/duel/combos": combos, "./Duel": { splitDefaults: { unlock: "split" } } });
  function render() {
    progression = state();
    return page.render(() => Lineup({ progression, focus, ...afterMatch
      ? { back: () => visits.push("result") } : { onArchive: () => visits.push("archive") } }));
  }
  function picker(seat) {
    const props = element(render(), n => n.type === dialogs.DeckChoice && n.props.seat === seat).props;
    if (!pickers[seat]) {
      const hooks = createHookRuntime();
      const { DeckChoice } = loadFrontendModule("app/components/game/duel/dialogs.tsx", {
        ...dialogDeps, "react/jsx-runtime": jsxRuntime, react: hooks.react,
      }, { window: { matchMedia: () => ({ matches: reduce }) } });
      pickers[seat] = input => hooks.render(DeckChoice, input);
    }
    return pickers[seat](props);
  }
  function dialog() {
    const props = element(render(), n => n.type === sheet.BuildSheet).props;
    return panel.render(sheet.BuildSheet, props);
  }
  function edit() {
    const props = element(dialog(), n => n.type === editor.DeckEditor).props;
    return modal.render(() => editor.DeckEditor(props));
  }
  function ideas() {
    const props = element(edit(), n => n.type === plan.BuildIdeas).props;
    return chooser.render(plan.BuildIdeas, props);
  }
  function back() {
    element(dialog(), n => n.type === dialogs.Sheet).props.back();
  }
  function refresh(seat, deck) {
    const presets = catalog.battlePresets(snapshot.battle, seat, deck);
    presets.choices[1][1].reverse();
    presets.choices[0][1].reverse();
    snapshot = local.applyLocalProgressionAction(snapshot, {
      type: "save-build", battleVersion: 1, progressionVersion: 2, change: { seat, deck, presets },
    }).progress;
    progression.sync(snapshot);
    return presets;
  }
  const warning = () => element(dialog(), n => n.type === sheet.BuildWarning).type();
  return { render, picker, dialog, edit, ideas, back, refresh, visits, warning, storage, restored: () => local.readLocalPlayerProgress(storage).battle };
}

test("a deck change carries only the outgoing face of that seat and survives quick changes of direction", () => {
  const f = fixture();
  const outgoing = seat => elements(f.picker(seat), n => n.props["aria-hidden"] && n.props.className?.includes("lab-pack"));
  const next = "Ваша колода · Следующая колода";
  const previous = "Ваша колода · Предыдущая колода";
  assert.equal(outgoing("x").length, 0);
  button(f.picker("x"), next).onClick();
  const [before] = outgoing("x");
  assert.ok(before);
  assert.equal(before.type, "span");
  assert.equal(before.props.children.at(-1), "Основа");
  assert.equal(outgoing("o").length, 0);
  const finish = button(f.picker("x"), "Ваша колода · Эхо").onAnimationEnd;
  button(f.picker("x"), previous).onClick();
  finish({ animationName: "take-deck" });
  assert.equal(outgoing("x").length, 1);
  assert.equal(outgoing("x")[0].props.children.at(-1), "Эхо");
  const shown = button(f.picker("x"), "Ваша колода · Основа");
  shown.onAnimationEnd({ animationName: "ink-line" });
  assert.equal(outgoing("x").length, 1);
  shown.onAnimationEnd({ animationName: "take-deck" });
  assert.equal(outgoing("x").length, 0);
  assert.equal(readProgressOperations(f.storage).length, 0);
  const simple = fixture(null, true, true);
  button(simple.picker("x"), next).onClick();
  assert.ok(button(simple.picker("x"), "Ваша колода · Эхо"));
  assert.equal(elements(simple.picker("x"), n => n.props["aria-hidden"]).length, 0);
});

test("after a match the deck chooser returns to the result and only saves deliberate changes", () => {
  const f = fixture(null, true);
  assert.equal(f.render().props.role, "dialog");
  assert.equal(elements(f.render(), n => n.props.children === "Архив прежних карт").length, 0);
  button(f.picker("x"), "Ваша колода · Следующая колода").onClick();
  button(f.render(), "Назад").onClick();
  assert.deepEqual(f.visits, ["result"]);
  assert.equal(readProgressOperations(f.storage).length, 0);
  const g = fixture(null, true);
  button(g.picker("x"), "Ваша колода · Следующая колода").onClick();
  button(g.render(), "Сохранить").onClick();
  assert.deepEqual(g.visits, ["result"]);
  assert.notEqual(g.restored().lineup.x, "basic");
  assert.equal(g.restored().lineup.o, "echo");
});

test("a player can sample every starting deck from the picker without applying it or leaving the match result", () => {
  const f = fixture(null, true);
  const seen = new Set();
  for (let i = 0; i < cards.deckList.length; i++) {
    const trial = () => element(f.render(), n => n.type === "trial");
    const tryCurrent = () => element(f.render(), n => n.props.className === "duel-try").props;
    const title = tryCurrent().children.join("");
    tryCurrent().onClick();
    const { trial: { build, deck, combo }, close } = trial().props;
    seen.add(deck);
    assert.equal(combo.deck, deck);
    assert.deepEqual(build, catalog.battlePresets(catalog.battleCollection([]), "x", deck).choices[0]);
    assert.ok(combos.inBuild(combo, build));
    assert.equal(element(f.render(), n => n.type === "main").props.inert, true);
    close();
    assert.equal(tryCurrent().children.join(""), title);
    assert.equal(element(f.render(), n => n.type === "main").props.inert, false);
    button(f.picker("x"), "Ваша колода · Следующая колода").onClick();
  }
  assert.deepEqual([...seen].sort(), [...cards.deckList].sort());
  assert.equal(readProgressOperations(f.storage).length, 0);
  assert.deepEqual(f.visits, []);
});

function button(root, label) {
  return element(root, n => n.type === "button" && (n.props["aria-label"] ?? n.props.children) === label).props;
}

test("idea cards describe a pending addition or a lock without renaming cards already in the build", () => {
  for (const en of [false, true]) {
    const f = fixture(null, false, false, en, ["cut"]);
    button(f.picker("x"), en ? "Your deck · Build deck" : "Ваша колода · Собрать колоду").onClick();
    button(f.edit(), en ? "Build ideas" : "Идеи сборок").onClick();
    for (const [index, card, label, text] of [
      [0, "cut", en ? "Slant" : "Косая", en ? "New in this build" : "Добавится в сборку"],
      [1, "pivot", en ? "Pivot" : "Разворот", en ? "Unlock this card first" : "Сначала откройте карту"],
    ]) {
      const tabs = element(f.ideas(), n => n.props.role === "group");
      elements(tabs, n => n.type === "button")[index].props.onClick();
      const root = f.ideas();
      const changed = elements(root, n => n.type === "button" && n.props["aria-describedby"]);
      assert.deepEqual(changed.map(n => n.props["data-trick"]), [card]);
      const id = changed[0].props["aria-describedby"];
      assert.equal(element(root, n => n.props.id === id).props.children, text);
      assert.equal(changed[0].props["aria-label"], label);
    }
  }
});

test("the first two Base ideas can be played before unlocking a reward but cannot replace the deck", () => {
  const f = fixture();
  button(f.picker("x"), "Ваша колода · Собрать колоду").onClick();
  button(f.edit(), "Идеи сборок").onClick();
  for (const [label, reward] of [["Подмога → Косая", "cut"], ["Край → Разворот", "pivot"]]) {
    button(f.ideas(), label).onClick();
    assert.equal(elements(f.ideas(), n => n.props.className === "primary-button").length, 0);
    button(f.ideas(), "Сыграть пример").onClick();
    const { trial, close } = element(f.dialog(), n => n.type === "trial").props;
    assert.deepEqual(trial.build.flat().filter(c => !catalog.isStartingCard(c)), [reward]);
    assert.ok(combos.inBuild(trial.combo, trial.build));
    close();
    assert.equal(button(f.ideas(), label)["aria-pressed"], true);
  }
  f.back();
  assert.ok(button(f.edit(), "Сохранить сборку"));
  f.back();
  assert.equal(readProgressOperations(f.storage).length, 0);
});

test("either first Base reward can be drafted into slot two, inspected and then explicitly saved", () => {
  for (const [reward, label, old] of [["cut", "Косая", "step"], ["pivot", "Разворот", "leap"]]) {
    const f = fixture(null, false, false, false, [reward]);
    button(f.picker("x"), "Ваша колода · Собрать колоду").onClick();
    const tabs = element(f.edit(), n => n.props["aria-label"] === "Сборка");
    elements(tabs, n => n.type === "button")[1].props.onClick();
    button(f.edit(), "Идеи сборок").onClick();
    button(f.ideas(), "Примерить в сборке 2").onClick();
    assert.equal(button(f.edit(), label)["aria-pressed"], true);
    button(f.edit(), "Сыграть").onClick();
    const { trial, close } = element(f.dialog(), n => n.type === "trial").props;
    assert.ok(trial.combo.solution.some(step => step.card === reward));
    close();
    assert.equal(readProgressOperations(f.storage).length, 0);
    button(f.edit(), "Сохранить сборку").onClick();
    const { choices, index } = catalog.battlePresets(f.restored(), "x", "basic");
    assert.equal(index, 1);
    assert.deepEqual(choices[0], builds.starter("basic"));
    assert.ok(choices[1].flat().includes(reward));
    assert.ok(!choices[1].flat().includes(old));
    assert.equal(readProgressOperations(f.storage).length, 1);
  }
});

test("back from ideas keeps manual work and discard after applying an idea leaves storage untouched", () => {
  const f = fixture(null, true);
  for (let i = 0; i < 2; i++) button(f.picker("x"), "Ваша колода · Следующая колода").onClick();
  button(f.picker("x"), "Ваша колода · Собрать колоду").onClick();
  button(f.edit(), "Шаг").onClick();
  button(f.edit(), "Фигура").onClick();
  button(f.edit(), "Заменить «Шаг»").onClick();
  button(f.edit(), "Идеи сборок").onClick();
  button(f.ideas(), "Искра → Вспышка").onClick();
  button(f.ideas(), "Сыграть связку").onClick();
  const { trial, close } = element(f.dialog(), n => n.type === "trial").props;
  assert.equal(trial.deck, "fire");
  assert.deepEqual(trial.build[0], ["spark", "brand", "step", "center", "rim"]);
  close();
  assert.equal(button(f.ideas(), "Искра → Вспышка")["aria-pressed"], true);
  f.back();
  assert.equal(button(f.edit(), "Фигура")["aria-pressed"], true);
  button(f.edit(), "Идеи сборок").onClick();
  button(f.ideas(), "Примерить в сборке 1").onClick();
  f.back();
  button(f.edit(), "Закрыть без сохранения").onClick();
  assert.equal(readProgressOperations(f.storage).length, 0);
  assert.deepEqual(f.restored(), catalog.battleCollection([]));
});

test("one idea saved for O survives a failed write and preserves both X and the other slot", () => {
  const f = fixture(null, false, false, true);
  const before = catalog.battleCollection([]);
  const initial = catalog.battlePresets(before, "o", "echo");
  button(f.picker("o"), "Bot or friend · Build deck").onClick();
  button(f.edit(), "Build ideas").onClick();
  const tabs = element(f.ideas(), n => n.props["aria-label"] === "Build ideas");
  elements(tabs, n => n.type === "button")[1].props.onClick();
  button(f.ideas(), "Try combo").onClick();
  const { trial, close } = element(f.dialog(), n => n.type === "trial").props;
  assert.deepEqual(trial.combo.solution.map(m => m.card), ["ring", "mirror"]);
  close();
  button(f.ideas(), "Try in build 1").onClick();
  const store = f.storage.setItem;
  f.storage.setItem = () => { throw Error("quota"); };
  button(f.edit(), "Save build").onClick();
  assert.equal(f.warning().props.role, "alert");
  assert.deepEqual(f.restored(), before);
  assert.equal(readProgressOperations(f.storage).length, 0);
  f.storage.setItem = store;
  button(f.edit(), "Save build").onClick();
  assert.equal(readProgressOperations(f.storage).length, 1);
  assert.deepEqual(catalog.loadout(f.restored(), "x"), catalog.loadout(before, "x"));
  const saved = catalog.battlePresets(f.restored(), "o", "echo");
  assert.deepEqual(saved.choices[1], initial.choices[1]);
  assert.deepEqual(saved.choices[0], trial.build);
});

function openGuide(battle, en = false) {
  const page = createHookRuntime();
  const { duelText } = loadFrontendModule("app/components/game/duel/text.ts", {
    "../../../game/duel/cards": cards, "../../../game/duel/puzzles": puzzles, "../../../game/duel/builds": builds,
  });
  const { Guide } = loadFrontendModule("app/components/game/duel/Guide.tsx", {
    "../../../game/duel/starter-ideas": ideasModule,
    react: page.react, "react/jsx-runtime": jsxRuntime, "./presentation": { useDuelUI: () => duelText(en) },
    "../../../game/duel/cards": cards, "../../../game/duel/puzzles": puzzles, "../../../game/duel/catalog": catalog,
    "../../../game/duel/combos": combos, "./ComboTrial": { ComboTrial: "trial" },
    "./dialogs": { Sheet: "sheet" }, "./Duel": { Duel: "game" }, "./ink": { Sample: "card" },
  });
  const render = () => page.render(() => {
    let v = Guide({ back: assert.fail, battle });
    while (typeof v.type === "function") v = v.type(v.props);
    return v;
  });
  button(render(), en ? "Practice combos" : "Попробовать связки").onClick();
  const lessons = () => elements(render(), n => n.props.className === "lab-pack");
  assert.equal(lessons().length, 7);
  button(render(), (en ? "All combos · " : "Все связки · ") + combos.combos.length).onClick();
  const catalogPage = () => element(render(), n => n.type === "sheet");
  const pairButtons = () => elements(catalogPage(), n => n.props.className === "combo-pair");
  return { render, lessons, catalogPage, pairButtons };
}

test("the saved Storm pair stays on the deck chooser and at the top of the guide", () => {
  const f = fixture();
  for (let i = 0; i < 3; i++) button(f.picker("x"), "Ваша колода · Предыдущая колода").onClick();
  button(f.picker("x"), "Ваша колода · Ток").onClick();
  const tabs = element(f.edit(), n => n.props["aria-label"] === "Сборка");
  elements(tabs, n => n.type === "button")[1].props.onClick();
  button(f.edit(), "Идеи сборок").onClick();
  button(f.ideas(), "Дуга → Цепь").onClick();
  const report = () => element(f.ideas(), n => n.props.className === "lab-label" && n.props["aria-live"]).props.children.filter(Boolean).join("");
  assert.match(report(), /9 → 10 \/ 10/);
  button(f.ideas(), "Пробой → Провод").onClick();
  assert.match(report(), /· 9 \/ 10/);
  button(f.ideas(), "Дуга → Цепь").onClick();
  button(f.ideas(), "Примерить в сборке 2").onClick();
  button(f.edit(), "Сохранить сборку").onClick();
  const sample = element(f.render(), n => n.props.className === "duel-try").props;
  assert.equal(sample.children.join(""), "Попробовать · Дуга → Цепь");
  sample.onClick();
  const saved = element(f.render(), n => n.type === "trial").props.trial;
  const { render, pairButtons } = openGuide(f.restored());
  pairButtons()[0].props.onClick();
  const { trial } = element(render(), n => n.type === "trial").props;
  assert.equal(trial.combo, saved.combo);
  assert.equal(trial.deck, "storm");
  assert.ok(builds.sameBuild(trial.build, saved.build));
  assert.equal(readProgressOperations(f.storage).length, 1);
});

test("the guide offers a Base pair in the active build when every elemental example would borrow a card", () => {
  for (const [deck, index, out, add, en] of [["ice", 0, "fall", "leap", false], ["air", 1, "wind", "swap", true]]) {
    const battle = catalog.battleCollection([]);
    const presets = catalog.battlePresets(battle, "x", deck);
    presets.index = index;
    const build = builds.replaceCard(deck, presets.choices[index], 2, out, add);
    assert.ok(catalog.validLoadout({ deck, build }, battle.owned));
    presets.choices[index] = build;
    battle.lineup = { x: deck, o: "echo", presets: { x: { [deck]: presets } } };
    const saved = structuredClone(battle);
    const own = combos.combos.filter(c => c.deck === deck);
    assert.equal(own.some(c => combos.inBuild(c, build)), false);
    const { render, pairButtons, catalogPage } = openGuide(battle, en);
    const [first, ...others] = pairButtons();
    const subtitle = JSON.stringify(element(first, n => n.type === "small").props.children);
    assert.ok(subtitle.includes(en ? "In build 2" : "В сборке 1"), subtitle);
    assert.ok(subtitle.includes(en ? "Base" : "Основа"), subtitle);
    assert.equal(others.length, own.length);
    first.props.onClick();
    const { trial, close } = element(render(), n => n.type === "trial").props;
    assert.equal(trial.deck, deck);
    assert.deepEqual(trial.build, build);
    assert.equal(trial.combo.deck, "basic");
    const start = combos.startCombo(trial.combo, trial.deck, trial.build);
    assert.deepEqual(start.kits[1].pile, build.flat());
    assert.ok(combos.comboSolved(trial.combo, trial.combo.solution.reduce(battleRules.play, start)));
    close();
    assert.deepEqual(pairButtons()[0].props.children, first.props.children);
    button(catalogPage(), en ? "Next deck" : "Следующая колода").onClick();
    button(catalogPage(), en ? "Previous deck" : "Предыдущая колода").onClick();
    assert.deepEqual(pairButtons()[0].props.children, first.props.children);
    assert.deepEqual(battle, saved);
  }
});

test("the guide rehearses every pair, identifies compatible saved builds and returns to the same collection", () => {
  const battle = catalog.battleCollection(["short", "cut"]);
  const presets = catalog.battlePresets(battle, "x", "storm");
  presets.index = 1;
  presets.choices[1] = builds.replaceCard("storm", presets.choices[1], 2, "bridge", "short");
  presets.choices[1] = builds.replaceCard("storm", presets.choices[1], 1, "flank", "cut");
  battle.lineup = { x: "storm", o: "echo", presets: { x: { storm: presets } } };
  const saved = structuredClone(battle);
  const { render, lessons, catalogPage, pairButtons } = openGuide(battle);
  const seen = new Set();
  for (let d = 0; d < cards.deckList.length; d++) {
    const current = cards.deckList[(cards.deckList.indexOf("storm") + d) % cards.deckList.length];
    const list = pairButtons();
    const expected = combos.combos.filter(c => c.deck === current);
    assert.equal(list.length, expected.length);
    let sample = false;
    for (const [i, pair] of list.entries()) {
      pair.props.onClick();
      const { trial, close } = element(render(), n => n.type === "trial").props;
      assert.equal(catalogPage().props.covered, true);
      assert.equal(trial.deck, current);
      assert.ok(expected.includes(trial.combo));
      seen.add(trial.combo);
      const ready = combos.inBuild(trial.combo, trial.build);
      assert.equal(JSON.stringify(pair.props.children).includes("В сборке"), ready);
      if (ready) assert.equal(sample, false);
      else sample = true;
      if (d === 0) assert.deepEqual(trial.build, presets.choices[1]);
      const start = combos.startCombo(trial.combo, trial.deck, trial.build);
      assert.ok(combos.comboSolved(trial.combo, trial.combo.solution.reduce(battleRules.play, start)));
      close();
      assert.equal(catalogPage().props.covered, false);
      assert.deepEqual(pairButtons()[i].props.children, pair.props.children);
    }
    button(catalogPage(), "Следующая колода").onClick();
  }
  assert.equal(seen.size, combos.combos.length);
  assert.deepEqual(battle, saved);
  catalogPage().props.back();
  assert.equal(lessons().length, 7);
  lessons()[0].props.onClick();
  assert.equal(render().type, "game");
});

test("the builder carries shared cards into a new page and only deals new arrivals", () => {
  const hooks = createHookRuntime();
  const { useBuildMotion } = loadFrontendModule("app/components/game/duel/use-build-motion.ts", {
    react: { ...hooks.react, useLayoutEffect: hooks.react.useEffect },
  }, { document: { hidden: false }, window: { matchMedia: () => ({ matches: false }) } });
  const entered = [], moved = [], stopped = [];
  const card = (trick, left) => ({
    dataset: { trick },
    getAnimations: () => [{ animationName: "lab-deal", cancel: () => entered.push(trick) }],
    getBoundingClientRect: () => ({ top: 100, bottom: 160, left, right: left + 50, width: 50, height: 60 }),
    animate(frames) {
      moved.push([trick, frames[0].translate]);
      return { cancel() { stopped.push(trick); this.oncancel(); } };
    },
  });
  const changes = {};
  function show(page, cards) {
    const motion = hooks.render(() => useBuildMotion(page, changes));
    motion.tray({ querySelectorAll: () => cards });
    hooks.commit();
    return () => motion.tray(null);
  }
  const leave = show("0-1", [card("corner", 80), card("flank", 20)]);
  assert.equal(moved.length, 0);
  leave();
  const dismiss = show("ideas-0", [card("corner", 20), card("aid", 80)]);
  assert.deepEqual(entered, ["corner"]);
  assert.deepEqual(moved, [["corner", "60px 0px"]]);
  dismiss();
  show("ideas-1", [card("flank", 20), card("aid", 80)]);
  assert.deepEqual(entered, ["corner", "aid"]);
  assert.deepEqual(stopped, ["corner"]);
  assert.equal(moved.length, 1);
  hooks.unmount();
});

test("the two cards take different paths between their previous slots and animations leave on teardown", () => {
  const hooks = createHookRuntime();
  const animations = [];
  let reduced = false;
  const { useBuildMotion } = loadFrontendModule("app/components/game/duel/use-build-motion.ts", {
    react: { ...hooks.react, useLayoutEffect: hooks.react.useEffect },
  }, { document: { hidden: false }, window: { matchMedia: () => ({ matches: reduced }) } });
  const card = (trick, top, left = 80) => ({
    dataset: { trick }, getAnimations: () => [],
    getBoundingClientRect: () => ({ top, bottom: top + 60, left, right: left + 50, width: 50, height: 60 }),
    animate(frames) {
      const animation = { trick, frames, stopped: 0, cancel() { this.stopped++; this.oncancel(); } };
      animations.push(animation);
      return animation;
    },
  });
  const fixed = [card("corner", 30, 20), card("rim", 30, 140)];
  let row = [card("step", 30), card("cut", 120), ...fixed];
  const mount = changes => {
    const motion = hooks.render(() => useBuildMotion("0-1", changes));
    motion.tray({ querySelectorAll: () => row });
    hooks.commit();
    return motion;
  };
  mount({}).capture();
  row = [card("step", 120), card("cut", 30), ...fixed];
  const current = mount({ change: 1 });
  assert.equal(animations.length, 2);
  assert.equal(animations[0].frames[0].translate, "0px -90px");
  assert.equal(animations[1].frames[0].translate, "0px 90px");
  const [a, b] = animations.map(anim => parseFloat(anim.frames[1].translate));
  assert.ok(a < 0 && b > 0 && b - a > 50);
  animations[1].onfinish();
  reduced = true;
  current.capture();
  row = [card("step", 30), card("cut", 120)];
  mount({ change: 2 });
  assert.deepEqual(animations.map(a => a.stopped), [1, 0]);
  reduced = false;
  mount({ change: 3 }).capture();
  row = [card("step", 110), card("cut", 30)];
  mount({ change: 4 });
  hooks.unmount();
  assert.deepEqual(animations.map(a => a.stopped), [1, 0, 1, 1]);
});

test("the first Core reward leaves room for a different build and previews the lost opening before a swap", () => {
  const f = fixture("cut");
  const report = () => element(f.edit(), n => n.props.className === "lab-label" && n.props["aria-live"]).props.children.join("");
  const duplicate = () => elements(f.edit(), n => n.type === "button" && n.props.children?.includes?.(" · копия"));
  assert.equal(duplicate().length, 1);
  assert.equal(button(f.edit(), "Шаг")["aria-pressed"], true);
  assert.match(report(), /10 \/ 10/);
  button(f.edit(), "Углы").onClick();
  assert.match(report(), /10 → 9 \/ 10/);
  duplicate()[0].props.onClick();
  assert.equal(button(f.edit(), "Косая")["aria-pressed"], true);
  button(f.edit(), "Заменить «Шаг»").onClick();
  assert.equal(duplicate().length, 0);
  button(f.edit(), "Сохранить сборку").onClick();
  const chosen = catalog.battlePresets(f.restored(), "x", "basic");
  assert.equal(chosen.index, 1);
  assert.ok(chosen.choices[0][0].includes("step"));
  assert.ok(chosen.choices[1][0].includes("cut"));
  assert.ok(!chosen.choices[1][0].includes("step"));
});

test("trying a locked card keeps an unsaved replacement and cannot select or save the locked card", () => {
  const f = fixture("cut");
  button(f.edit(), "Шаг").onClick();
  button(f.edit(), "Заменить «Шаг»").onClick();
  element(f.edit(), n => n.type === "button" && n.props.children[0] === "II").props.onClick();
  button(f.edit(), "Разворот").onClick();
  button(f.edit(), "Сыграть пример").onClick();
  const demo = element(f.dialog(), n => n.type === "trial").props;
  assert.ok(element(f.dialog(), n => n.props.covered));
  const { build, deck, combo } = demo.trial;
  assert.ok(build[0].includes("cut"));
  assert.ok(!build.flat().includes("pivot"));
  assert.ok(cards.dealt(combos.startCombo(combo, deck, build).kits[1]).includes("pivot"));
  demo.close();
  assert.equal(button(f.edit(), "Разворот")["aria-pressed"], true);
  assert.equal(readProgressOperations(f.storage).length, 0);
  f.back();
  button(f.edit(), "Сохранить").onClick();
  const saved = catalog.loadout(f.restored(), "x");
  assert.ok(saved.build[0].includes("cut"));
  assert.ok(!saved.build.flat().includes("pivot"));
});

test("the editor action distinguishes a borrowed example from a combo in the draft in both languages", () => {
  for (const en of [false, true]) {
    const f = fixture("cut", false, false, en);
    const action = () => element(f.edit(), n => n.props.className === "lab-try").props;
    assert.equal(action().children, en ? "Try" : "Сыграть");
    element(f.edit(), n => n.type === "button" && n.props.children[0] === "II").props.onClick();
    element(f.edit(), n => n.props["data-trick"] === "pivot").props.onClick();
    assert.equal(action().children, en ? "Try example" : "Сыграть пример");
    action().onClick();
    const demo = element(f.dialog(), n => n.type === "trial").props;
    assert.ok(!combos.inBuild(demo.trial.combo, demo.trial.build));
    demo.close();
    element(f.edit(), n => n.props["data-trick"] === "aid").props.onClick();
    element(f.edit(), n => n.props["data-trick"] === "pivot").props.onClick();
    assert.equal(action().children, en ? "Try" : "Сыграть");
    assert.equal(readProgressOperations(f.storage).length, 0);
  }
});

test("a focused reward survives slot selection and the back button offers a durable save", () => {
  const f = fixture("cut");
  button(f.edit(), "Шаг").onClick();
  assert.equal(button(f.edit(), "Косая")["aria-pressed"], true);
  button(f.edit(), "Заменить «Шаг»").onClick();
  f.back();
  button(f.edit(), "Продолжить сборку").onClick();
  assert.equal(button(f.edit(), "Косая")["aria-pressed"], true);
  f.back();
  button(f.edit(), "Сохранить").onClick();
  const saved = catalog.loadout(f.restored(), "x");
  assert.ok(saved.build[0].includes("cut"));
  assert.ok(!saved.build[0].includes("step"));
  assert.equal(readProgressOperations(f.storage).length, 1);
});

test("tapping the deck opens its build and a combo can jump directly to the second tier", () => {
  const f = fixture();
  button(f.picker("x"), "Ваша колода · Основа").onClick();
  button(f.edit(), "Найти Обмен").onClick();
  assert.equal(button(f.edit(), "Обмен")["aria-pressed"], true);
  assert.equal(readProgressOperations(f.storage).length, 0);
});

test("the builder previews both XP outcomes of a legal replacement, with no change until saved", () => {
  const f = fixture();
  assert.ok(button(f.render(), "Готово"));
  button(f.picker("x"), "Ваша колода · Следующая колода").onClick();
  button(f.picker("x"), "Ваша колода · Собрать колоду").onClick();
  const earned = () => element(f.edit(), n => n.type === "small").props.children.filter(v => typeof v === "string").join("");
  assert.match(earned(), /Основа \+18 \/ \+6 · Эхо \+12 \/ \+4/);
  button(f.edit(), "След").onClick();
  button(f.edit(), "Край").onClick();
  assert.match(earned(), /Основа \+21 \/ \+7 · Эхо \+9 \/ \+3/);
  assert.equal(readProgressOperations(f.storage).length, 0);
  button(f.edit(), "Заменить «След»").onClick();
  assert.match(earned(), /Основа \+21 \/ \+7 · Эхо \+9 \/ \+3/);
  button(f.edit(), "Сохранить сборку").onClick();
  assert.ok(button(f.render(), "Готово"));
  assert.ok(!catalog.loadout(f.restored(), "x").build[0].includes("trace"));
});

test("changing both seats saves one operation and restores the chosen collections after restart", () => {
  const f = fixture();
  button(f.picker("x"), "Ваша колода · Следующая колода").onClick();
  button(f.picker("o"), "Бот или друг · Следующая колода").onClick();
  assert.equal(readProgressOperations(f.storage).length, 0);
  button(f.render(), "Сохранить").onClick();
  const saved = f.restored();
  assert.equal(catalog.loadout(saved, "x").deck, "echo");
  assert.equal(catalog.loadout(saved, "o").deck, "fire");
  const [op] = readProgressOperations(f.storage);
  assert.deepEqual(op.input.change, [{ seat: "x", deck: "echo" }, { seat: "o", deck: "fire" }]);
  assert.deepEqual(f.visits, ["menu"]);
});

test("inspecting a locked card cannot equip it, and an interrupted save keeps the edit for retry", () => {
  const f = fixture();
  button(f.picker("x"), "Ваша колода · Следующая колода").onClick();
  button(f.picker("x"), "Ваша колода · Следующая колода").onClick();
  button(f.picker("x"), "Ваша колода · Собрать колоду").onClick();
  button(f.edit(), "Шаг").onClick();
  const locked = button(f.edit(), "Костёр");
  assert.ok(locked["data-locked"]);
  locked.onClick();
  assert.equal(elements(f.edit(), n => n.props.className === "primary-button").length, 0);
  button(f.edit(), "Фигура").onClick();
  button(f.edit(), "Заменить «Шаг»").onClick();
  const write = f.storage.setItem;
  f.storage.setItem = () => { throw Error("quota"); };
  button(f.edit(), "Сохранить сборку").onClick();
  assert.equal(f.warning().props.role, "alert");
  assert.equal(readProgressOperations(f.storage).length, 0);
  assert.equal(catalog.loadout(f.restored(), "x").deck, "basic");
  f.storage.setItem = write;
  button(f.edit(), "Сохранить сборку").onClick();
  const restored = catalog.loadout(f.restored(), "x");
  assert.equal(restored.deck, "fire");
  assert.deepEqual(restored.build[0], ["spark", "brand", "corner", "center", "flank"]);
  button(f.render(), "Архив прежних карт").onClick();
  assert.deepEqual(f.visits, ["archive"]);
});

test("from a newly opened tier II card the editor previews its own element, requiring explicit replacement", () => {
  const f = fixture("fuse");
  const preview = element(f.edit(), n => n.props.className === "lab-card-text");
  assert.equal(element(preview, n => n.type === "strong").props.children[0], "Запал");
  assert.equal(readProgressOperations(f.storage).length, 0);
  element(f.edit(), n => n.props.className === "primary-button").props.onClick();
  button(f.edit(), "Сохранить сборку").onClick();
  const { deck, build } = catalog.loadout(f.restored(), "x");
  assert.equal(deck, "fire");
  assert.ok(build[1].includes("fuse"));
  assert.ok(build[1].includes("ember"));
  assert.equal(build[0].includes("fuse"), false);
});

test("a profile refresh while choosing one side preserves the other side on screen and on save", () => {
  const f = fixture();
  for (let n = 0; n < 2; n++) button(f.picker("x"), "Ваша колода · Следующая колода").onClick();
  f.refresh("o", "stone");
  assert.ok(button(f.picker("o"), "Бот или друг · Камень"));
  button(f.render(), "Сохранить").onClick();
  const saved = f.restored();
  assert.equal(saved.lineup.x, "fire");
  assert.equal(saved.lineup.o, "stone");
  const [op] = readProgressOperations(f.storage);
  assert.equal(op.input.change.seat, "x");
});

test("refreshing the other build while editing keeps the local card and the newly received build", () => {
  const f = fixture();
  for (let n = 0; n < 2; n++) button(f.picker("x"), "Ваша колода · Следующая колода").onClick();
  button(f.picker("x"), "Ваша колода · Собрать колоду").onClick();
  button(f.edit(), "Шаг").onClick();
  button(f.edit(), "Фигура").onClick();
  button(f.edit(), "Заменить «Шаг»").onClick();
  const other = f.refresh("x", "fire");
  button(f.edit(), "Сохранить сборку").onClick();
  const { choices } = catalog.battlePresets(f.restored(), "x", "fire");
  assert.equal(choices[0][0][3], "center");
  assert.deepEqual(choices[1], other.choices[1]);
  assert.deepEqual(choices[0][1], other.choices[0][1]);
});

test("a newly selected cloud deck cannot retarget an open local editor", () => {
  const f = fixture();
  button(f.picker("x"), "Ваша колода · Собрать колоду").onClick();
  f.edit();
  f.refresh("x", "ice");
  assert.equal(elements(f.edit(), n => n.type === "button" && n.props.children?.includes?.("Постановка")).length, 1);
  button(f.edit(), "Сохранить сборку").onClick();
  assert.equal(f.restored().lineup.x, "basic");
});
