import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { createAnimationClock, createHookRuntime, loadFrontendModule } from "../helpers/frontend-runtime.mjs";
import * as collections from "../../app/game/collections.ts";
import * as progression from "../../app/game/element-progression.ts";
import * as paths from "../../app/game/path-rewards.ts";
import * as catalog from "../../app/game/duel/catalog.ts";
import * as cards from "../../app/game/duel/cards.ts";
import * as builds from "../../app/game/duel/builds.ts";
import * as combos from "../../app/game/duel/combos.ts";
import { element } from "../helpers/elements.mjs";
import * as puzzles from "../../app/game/duel/puzzles.ts";
import { progressionCopy } from "../../app/game/progression-copy.ts";

function rewardPreview(battle) {
  const hooks = createHookRuntime();
  const text = loadFrontendModule("app/components/game/duel/text.ts", {
    "../../../game/duel/cards": cards, "../../../game/duel/builds": builds, "../../../game/duel/puzzles": puzzles,
  });
  const { PathChoice } = loadFrontendModule("app/components/game/PathChoice.tsx", {
    react: hooks.react, "react/jsx-runtime": jsxRuntime, "../../game/duel/catalog": catalog, "../../game/duel/combos": combos,
    "./duel/ink": { Sample: "card" }, "./duel/text": text, "./duel/ComboTrial": { ComboTrial: "trial" },
    "./window-motion": { motionWindow: () => ({}) }, "../../game/progression-copy": { progressionCopy },
    "../../game/localization": { useLocalization: () => ({ language: "en" }) },
  });
  const calls = [];
  const preview = (id = "regular") => hooks.render(PathChoice, {
    progression: { battle, take: (...args) => { calls.push([...args.flat()]); return true; } },
    id, level: 0, close: assert.fail, received: card => calls.push(card),
  });
  return { preview, calls };
}

test("reward previews keep the player's selection without choosing, granting or spending anything", () => {
  const battle = catalog.battleCollection([]);
  const after = structuredClone(battle);
  const { preview, calls } = rewardPreview(battle);
  const button = root => element(root, n => n.props.className === "primary-button");
  const offer = preview();
  const second = element(offer, n => n.props["aria-pressed"] === false);
  second.props.onClick();
  element(preview(), n => n.props.children === "Try on the board").props.onClick();
  const scene = preview();
  assert.equal(scene.type, "trial");
  assert.equal(scene.props.en, true);
  assert.equal(scene.props.trial.deck, "basic");
  assert.ok(scene.props.trial.combo.solution.some(({ card }) => card === "pivot"));
  scene.props.close();
  assert.deepEqual(calls, []);
  assert.deepEqual(battle, after);
  assert.notEqual(button(offer).props.children.at(-1), button(preview()).props.children.at(-1));
  button(preview()).props.onClick();
  assert.deepEqual(calls, [["regular", 0, "pivot"], "pivot"]);
});

test("a demonstration that needs a card outside the proposed custom build is labeled before opening", () => {
  const battle = catalog.battleCollection(["burnout"]);
  const presets = catalog.battlePresets(battle, "x", "fire");
  presets.choices[0] = builds.replaceCard("fire", presets.choices[0], 2, "flash", "burnout");
  battle.lineup = { x: "fire", o: "basic", presets: { x: { fire: presets } } };
  const before = structuredClone(battle);
  const { preview, calls } = rewardPreview(battle);
  const demo = element(preview(), n => n.props.className === "path-link");
  assert.equal(demo.props.children, "Try a sample build");
  demo.props.onClick();
  const { trial } = preview().props;
  assert.equal(combos.inBuild(trial.combo, trial.build), false);
  assert.deepEqual(battle, before);
  assert.deepEqual(calls, []);
});

test("a neutral reward uses the equipped element and its saved second build, while an elemental reward uses its own path", () => {
  for (const deck of cards.deckList.filter(key => key !== "basic")) {
    const battle = catalog.battleCollection([]);
    const presets = { ...catalog.battlePresets(battle, "x", deck), index: 1 };
    battle.lineup = { x: deck, o: "basic", presets: { x: { [deck]: presets } } };
    const before = structuredClone(battle);
    for (const id of ["regular", deck === "ice" ? "fire" : "ice"]) {
      const { preview, calls } = rewardPreview(battle);
      element(preview(id), n => n.props.children === "Try on the board").props.onClick();
      const { trial } = preview(id).props;
      const target = id === "regular" ? deck : id;
      assert.equal(trial.deck, target);
      const original = catalog.battlePresets(battle, "x", target);
      const held = original.choices[original.index].flat();
      assert.deepEqual(trial.build.flat().filter(c => !held.includes(c)), [trial.focus]);
      assert.ok(combos.inBuild(trial.combo, trial.build));
      assert.ok(trial.combo.solution.some(move => catalog.cardsInCollection(target).includes(move.card)));
      trial.combo.solution.forEach(move => assert.ok(move.card === "place" || move.card === trial.focus || held.includes(move.card)));
      assert.deepEqual(calls, []);
      assert.deepEqual(battle, before);
    }
  }
});

function screen(language, react = React, globals = {}) {
  const shared = {
    "./Primitives": { Figure: () => React.createElement("span") }, "./duel/ink.css": {},
    react, "react/jsx-runtime": jsxRuntime,
    "../../game/collections": collections,
    "../../game/element-progression": progression,
    "../../game/path-rewards": paths,
    "./Image": { Image: ({ src, alt }) => React.createElement("img", { src, alt }) },
    "../../game/progression-copy": { progressionCopy },
    "../../game/localization": { useLocalization: () => ({ language, t: key => key }) },
  };
  const bars = loadFrontendModule("app/components/game/ElementProgress.tsx", { ...shared, "./Image": { Image: ({ src, alt, width, height, className }) => React.createElement("img", { src, alt, width, height, className }) } }, globals);
  const materials = loadFrontendModule("app/components/game/pass-material.ts", shared);
  const styles = loadFrontendModule("app/components/game/PassStyle.tsx", {
    ...shared, "./pass-material": materials, "./PlayPass": { PlayPass: () => null },
  });
  const text = loadFrontendModule("app/components/game/duel/text.ts", {
    "../../../game/duel/cards": cards, "../../../game/duel/builds": builds, "../../../game/duel/puzzles": puzzles,
  });
  const { PassScreen } = loadFrontendModule("app/components/game/PassScreen.tsx", {
    ...shared, "./ElementProgress": bars, "./PassStyle": styles, "./PathChoice": { PathChoice: () => null },
    "./duel/presentation": { DuelPresentation: { Provider: "presentation" } },
    "./duel/text": text, "./Primitives": { BackIcon: () => React.createElement("span", null, "back") },
  });
  return { PassScreen, ...bars };
}

test("a trial opened from a pass follows active play and sound even without a match", () => {
  const hooks = createHookRuntime();
  const { PassScreen } = screen("en", hooks.react);
  const passes = progression.initialPasses();
  passes.ice.xp = 30;
  const playSfx = () => {};
  const render = active => hooks.render(PassScreen, {
    active, playSfx, initialId: "ice", progression: { battle: catalog.battleCollection([]), passes },
  });
  element(render(true), n => n.props.className === "pass-reward claimable").props.onClick();
  const overlay = createHookRuntime();
  const { ComboTrial } = loadFrontendModule("app/components/game/duel/ComboTrial.tsx", {
    react: overlay.react, "react/jsx-runtime": jsxRuntime, "../../../game/duel/combos": combos,
    "./presentation": { DuelPresentation: { Provider: "trial" }, useDuelUI: () => outer },
    "./style.css": {}, "./ink.css": {}, "./mobile.css": {}, "./deck-editor.css": {}, "./screen.css": {}, "./play": { Play: "play" },
  }, { window: new EventTarget() });
  const trial = { deck: "ice", combo: combos.comboFor("ice", "sleet"), focus: "sleet" };
  let outer;
  for (const active of [true, false, true]) {
    const root = render(active);
    outer = element(root, n => n.type === "presentation").props.value;
    const view = overlay.render(ComboTrial, { trial, en: true, close: assert.fail });
    overlay.commit();
    const { value } = element(view, n => n.type === "trial").props;
    assert.equal(value.active, active);
    assert.equal(value.playSfx, playSfx);
    assert.equal(value.session, undefined);
    assert.equal(value.league, undefined);
  }
  overlay.unmount();
  hooks.unmount();
});

for (const language of ["ru", "en"]) {
  test(`${language} the starter reward shows its own threshold before level one`, () => {
    const { PassScreen } = screen(language);
    const passes = progression.initialPasses();
    const render = xp => {
      passes.ice.xp = xp;
      return renderToStaticMarkup(React.createElement(PassScreen, { initialId: "ice", onBack() {},
        progression: { battle: catalog.battleCollection([]), passes, busy: false, error: false } }));
    };
    const locked = render(29);
    assert.ok(locked.includes("30 " + progressionCopy[language].xp));
    assert.doesNotMatch(locked, /pass-reward claimable/);
    assert.equal((render(30).match(/class="pass-reward claimable"/g) ?? []).length, 1);
  });

  test(`${language} a completed pass has a starter and 100 levels, 4 choices and 12 real previews`, () => {
    const { PassScreen } = screen(language);
    const passes = progression.initialPasses();
    passes.ice.xp = 124000;
    passes.ice.premium = true;
    const html = renderToStaticMarkup(React.createElement(PassScreen, { initialId: "ice", onBack() {},
      progression: { battle: catalog.battleCollection([]), passes, busy: false, error: false } }));
    assert.equal((html.match(/class="pass-reward claimable"/g) ?? []).length, 101);
    assert.equal((html.match(/class="ink-prize"/g) ?? []).length, 12);
    assert.equal(html.split(progressionCopy[language].choose).length - 1, 4);
    for (const level of [40,60,80,100]) assert.ok(html.includes(`data-finish="${level}"`));
    assert.match(html, /pass-shortcut-dot/);
    assert.doesNotMatch(html, /pass-claim-all-button|placeholder/);
    assert.match(html, /aria-valuemax="124000"/);
    assert.match(html, /aria-valuemax="277750"/);
  });
}

test("rendered progress bars use the next collection-specific cost and keep full core XP", () => {
  const { ElementProgress } = screen("en");
  const regular = renderToStaticMarkup(React.createElement(ElementProgress, { collectionId: "regular", xp: 186210 }));
  const ice = renderToStaticMarkup(React.createElement(ElementProgress, { collectionId: "ice", xp: 25610 }));
  assert.match(regular, /10 \/ 4150/);
  assert.match(regular, /Level 80/);
  assert.match(ice, /10 \/ 1050/);
  assert.match(ice, /Level 40/);
});

test("an early elemental award can show the progress towards the first card before the first full level", () => {
  for (const language of ["en", "ru"]) {
    const { ElementProgress } = screen(language);
    const progress = xp => renderToStaticMarkup(React.createElement(ElementProgress, { collectionId: "ice", xp, firstCard: true }));
    assert.ok(progress(12).includes(language === "en" ? "First card" : "Первая карта"));
    assert.match(progress(12), /12 \/ 30/);
    assert.match(progress(12), /aria-valuemax="30"/);
    assert.match(progress(12), /width:40%/);
    assert.match(progress(36), /30 \/ 30/);
  }
});

test("idle progress uses no frames and switching collections cancels the previous count", async () => {
  const clock = createAnimationClock();
  const hooks = createHookRuntime();
  const { ElementProgress } = screen("en", hooks.react, clock.globals);
  const render = (props) => {
    const bar = hooks.render(ElementProgress, props);
    hooks.commit();
    return renderToStaticMarkup(bar);
  };
  assert.match(render({ collectionId: "regular", xp: 30 }), /aria-valuenow="30"/);
  assert.equal(clock.frames.size, 0);
  const award = { collectionId: "regular", from: 30, xp: 60 };
  render(award);
  await clock.tickFrame(475);
  assert.match(render(award), /aria-valuenow="45"/);
  assert.match(render({ collectionId: "ice", xp: 250 }), /aria-valuenow="250"/);
  assert.equal(clock.frames.size, 0);
  hooks.unmount();
  await clock.tickFrame();
  assert.equal(hooks.writesAfterUnmount(), 0);
});

test("historical rewards remain a separate claim-all action, not replacement cosmetic rewards", () => {
  const { PassScreen } = screen("ru");
  const passes = progression.initialPasses();
  passes.ice = progression.normalizePass({ xp: 40000, premium: true, claimed: [] }, "ice");
  const html = renderToStaticMarkup(React.createElement(PassScreen, { initialId: "ice", onBack() {},
    progression: { battle: catalog.battleCollection([]), passes, busy: false, error: false } }));
  assert.match(html, /pass-claim-all-button/);
  assert.ok(html.includes(progressionCopy.ru.legacyRewards));
  assert.equal((html.match(/class="pass-reward claimable"/g) ?? []).length, 41);
  assert.ok(html.includes(progressionCopy.ru.claimCoins));
});

test("a round reward opens above the result and releases its controls on defer, claim or unmount", () => {
  const hooks = createHookRuntime();
  const viewport = {};
  const cover = { parentElement: viewport, getBoundingClientRect: () => ({ top: 10, left: 50, right: 410, bottom: 650 }) };
  const sheet = { parentElement: cover, inert: false };
  const trigger = { closest: selector => selector === ".game-viewport" ? viewport : selector === '[role="dialog"]' ? sheet : null,
    getBoundingClientRect: () => ({ top: 300, left: 140, right: 320, bottom: 340 }) };
  let portal;
  const { RoundExperience } = loadFrontendModule("app/components/game/RoundExperience.tsx", {
    react: { ...hooks.react, useLayoutEffect: hooks.react.useEffect }, "react/jsx-runtime": jsxRuntime,
    "react-dom": { createPortal: (element, host) => { portal = { host, ...element.props }; return null; } },
    "../../game/collections": collections, "../../game/element-progression": progression,
    "../../game/duel/catalog": catalog, "../../game/duel/builds": builds,
    "./duel/BuildSheet": { BuildSheet: () => null },
    "./duel/text": { duelText: () => ({ name: key => cards.CARDS[key].name, deckName: deck => cards.DECKS[deck].name }) },
    "../../game/path-rewards": paths, "../../game/progression-copy": { progressionCopy },
    "../../game/localization": { useLocalization: () => ({ language: "ru" }) },
    "./Image": { Image: () => null }, "./ElementProgress": { ElementProgress: () => null }, "./PathChoice": { PathChoice: () => null },
  });
  const passes = progression.initialPasses();
  passes.regular.xp = 7;
  const battle = catalog.battleCollection([]);
  const rewards = { cards: [], received: card => rewards.cards.push(card) };
  let link, firstCard, earned;
  let accepted = false;
  const render = (automatic = false, collectionId = "regular", lineup) => {
    portal = null;
    const after = passes[collectionId].xp;
    const element = hooks.render(RoundExperience, {
      result: { awards: [{ collectionId, before: 0, after, amount: after }] },
      progression: { passes, battle, take: () => accepted }, stage: "actions", wallet: 220, automatic, rewards, lineup,
    });
    hooks.commit();
    const items = React.Children.toArray(element.props.children);
    const claim = items.find(child => child.type === "button" && child.key.includes("$" + collectionId));
    link = items.find(child => child.type === "button" && child !== claim);
    earned = items.find(child => child.props.gained);
    const award = { collectionId, before: 0, after, amount: after };
    for (const stage of ["show", "fly", "land"]) {
      const row = hooks.render(RoundExperience, { progression: { passes, battle }, stage, result: { awards: [award] }, wallet: 220, coins: 50 });
      hooks.commit();
      const tickets = React.Children.toArray(row.props.children);
      const ticket = tickets.find(child => child.props.className === "outcome-award");
      const coins = tickets.find(child => child.props.gained);
      assert.equal(coins.props.landed, stage === "land");
      assert.equal(coins.props.gained, 50);
      assert.equal(coins.props.total, 220);
      const progress = React.Children.toArray(ticket.props.children).find(child => child.props.className === "outcome-ticket").props.children[1];
      assert.equal(progress.props.xp, stage === "land" ? after : 0);
      firstCard = progress.props.firstCard;
      assert.doesNotMatch(renderToStaticMarkup(row), /<button/);
    }
    return claim;
  };
  passes.ice.xp = 12;
  assert.equal(render(false, "ice"), undefined);
  assert.equal(firstCard, true);
  passes.ice.practiceXp = 12;
  render(false, "ice");
  assert.equal(firstCard, false);
  delete passes.ice.practiceXp;
  const collection = battle.owned;
  const empty = hooks.render(RoundExperience, { stage: "land", progression: { passes, battle }, result: { awards: [] } });
  assert.equal(React.Children.toArray(empty.props.children).length, 0);
  battle.owned = [...new Set([...collection, ...catalog.cardsInCollection("regular")])];
  render().props.onClick({ currentTarget: trigger });
  render();
  assert.equal(earned, undefined);
  accepted = true;
  render().props.onClick({ currentTarget: trigger });
  render();
  assert.equal(earned.props.gained, 50);
  assert.equal(earned.props.total, 220);
  battle.owned = [...new Set([...collection, ...catalog.cardsInCollection("ice")])];
  render(false, "ice");
  assert.equal(firstCard, false);
  battle.owned = collection;
  const lineup = (back, origin) => React.createElement("section", { back, origin });
  render(true, "ice", lineup);
  assert.equal(link, undefined);
  render(false, "ice", lineup);
  assert.match(link.props.children.join(""), /Сменить колоду · Основа/);
  link.props.onClick({ currentTarget: trigger });
  render(false, "ice", lineup);
  assert.equal(portal.host, cover);
  assert.equal(portal.origin, "290px 90px 310px 90px");
  assert.equal(sheet.inert, true);
  portal.back();
  assert.equal(render(true), undefined);
  assert.equal(sheet.inert, false);
  assert.equal(firstCard, false);
  for (const action of ["close", "received", "unmount"]) {
    render().props.onClick({ currentTarget: trigger });
    render();
    assert.equal(portal.host, cover);
    assert.equal(sheet.inert, true);
    assert.equal(portal.id, "regular");
    assert.equal(portal.level, 0);
    if (action === "unmount") hooks.unmount();
    else {
      portal[action]("cut");
      render();
      assert.equal(portal, null);
      if (action === "received") {
        assert.deepEqual(rewards.cards, ["cut"]);
        assert.equal(link, undefined);
        battle.owned.push("cut");
        render(true);
        assert.equal(link, undefined);
        render();
        assert.match(link.props.children.join(""), /В колоду · Косая/);
        link.props.onClick({ currentTarget: trigger });
        render();
        assert.equal(sheet.inert, true);
        assert.equal(portal.focus, "cut");
        assert.equal(portal.deck, "basic");
        assert.equal(portal.seat, "x");
        assert.equal(portal.nextMatch, true);
        portal.close(false);
        render();
        assert.equal(portal, null);
        assert.ok(link);
      }
    }
    assert.equal(sheet.inert, false);
  }
});
