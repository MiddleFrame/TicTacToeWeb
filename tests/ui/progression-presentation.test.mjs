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
import * as puzzles from "../../app/game/duel/puzzles.ts";
import { progressionCopy } from "../../app/game/progression-copy.ts";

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
    "./duel/text": text, "./Primitives": { BackIcon: () => React.createElement("span", null, "back") },
  });
  return { PassScreen, ...bars };
}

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
