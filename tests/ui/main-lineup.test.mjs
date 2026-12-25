import assert from "node:assert/strict";
import test from "node:test";
import * as builds from "../../app/game/duel/builds.ts";
import * as battleRules from "../../app/game/duel/battle.ts";
import * as cards from "../../app/game/duel/cards.ts";
import * as catalog from "../../app/game/duel/catalog.ts";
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

function fixture(focus = null) {
  const page = createHookRuntime(), modal = createHookRuntime(), progress = createHookRuntime();
  const storage = memoryStorage();
  const visits = [];
  let snapshot = local.initialLocalPlayerProgress();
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
    ...deps, "./presentation": { useDuelUI: () => ({ ...duelText(false), onMenu: () => visits.push("menu") }) },
    "./ink": { Sample: "card" }, "../window-motion": { motionWindow: () => ({}) }, "../Primitives": {},
  };
  const dialogs = load("dialogs.tsx", { ...common, react: page.react, "../../../game/duel/presets": presets,
    "../../../game/duel/battle": battleRules,
    "../GameOverlays": {}, "../../../game/round-transition": {}, "./text": { duelText } });
  const editor = load("deck-editor.tsx", { ...common, react: modal.react,
    "../../../game/duel/catalog": catalog, "../../../game/element-progression": passes });
  const { Lineup } = load("Lineup.tsx", { ...common, react: page.react, "../Image": {}, "./dialogs": dialogs,
    "./deck-editor": editor, "../../../game/duel/catalog": catalog, "./Duel": { splitDefaults: { unlock: "split" } } });
  function render() {
    progression = state();
    return page.render(() => Lineup({ progression, onArchive: () => visits.push("archive"), focus }));
  }
  function picker(seat) {
    const props = element(render(), n => n.type === dialogs.DeckChoice && n.props.seat === seat).props;
    return dialogs.DeckChoice(props);
  }
  function edit() {
    const props = element(render(), n => n.type === editor.DeckEditor).props;
    return modal.render(() => editor.DeckEditor(props));
  }
  function back() {
    element(render(), n => n.type === dialogs.Sheet).props.back();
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
  return { render, picker, edit, back, refresh, visits, storage, restored: () => local.readLocalPlayerProgress(storage).battle };
}

function button(root, label) {
  return element(root, n => n.type === "button" && (n.props["aria-label"] ?? n.props.children) === label).props;
}

test("a focused reward survives slot selection and the back button offers a durable save", () => {
  const f = fixture("cut");
  button(f.edit(), "Шаг").onClick();
  assert.equal(button(f.edit(), "Косая")["aria-pressed"], true);
  button(f.edit(), "Взять вместо «Шаг»").onClick();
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
  button(f.edit(), "Взять вместо «След»").onClick();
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
  button(f.edit(), "Центр").onClick();
  button(f.edit(), "Взять вместо «Шаг»").onClick();
  const write = f.storage.setItem;
  f.storage.setItem = () => { throw Error("quota"); };
  button(f.edit(), "Сохранить сборку").onClick();
  assert.equal(element(f.render(), n => n.props.role === "alert").type, "p");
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
  assert.equal(build[1][0], "fuse");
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
  button(f.edit(), "Центр").onClick();
  button(f.edit(), "Взять вместо «Шаг»").onClick();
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
