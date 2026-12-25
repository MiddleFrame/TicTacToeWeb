import assert from "node:assert/strict";
import test from "node:test";
import { jsxRuntime, loadFrontendModule } from "../helpers/frontend-runtime.mjs";

function buttons(node) {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!node?.props) return [];
  return node.type === "button" ? [node] : buttons(node.props.children);
}

test("Plus starts standard matches with no separate mode or extra primary button", () => {
  const { MenuScreen } = loadFrontendModule("app/components/game/MenuScreen.tsx", {
    "react/jsx-runtime": jsxRuntime,
    "../../game/localization": { useLocalization: () => ({ t: (key) => key }) },
    "./MenuFrame": { MenuFrame: "menu", PlusLogo: "logo" },
    "./hooks/useMenuRank": { useMenuRank: () => undefined },
    "./ElementProgress": { PassShortcuts: "passes" },
    "./Image": { Image: "image" },
  });
  const starts = [];
  const menu = MenuScreen({
    photonAvailable: true,
    onStart: (mode) => starts.push(mode),
    onStartOnline: () => starts.push("online"),
    onOpenRules: () => starts.push("guide"),
  });
  const actions = buttons(menu).filter(({ props }) => props.className?.includes("unity-menu-button"));
  assert.deepEqual(Array.from(actions, ({ props }) => typeof props.children === "string" ? props.children : props.children.props.children),
    ["bot", "multiplayer", "local", "guide"]);
  assert.match(actions[0].props.className, /unity-menu-button-main/);
  actions.forEach(({ props }) => props.onClick());
  assert.deepEqual(starts, ["bot", "online", "local", "guide"]);
});
