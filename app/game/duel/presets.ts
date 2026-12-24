import type { Setup } from "./battle.ts";
import type { Strategy } from "./bot.ts";
import type { Deck } from "./cards.ts";
import { starter, type Build } from "./builds.ts";

export type Seat = "x" | "o";
export type Presets = { index: 0 | 1; choices: [Build, Build] };
export type Options = Setup & {
  strategy: Strategy;
  presets?: Partial<Record<Seat, Partial<Record<Deck, Presets>>>>;
};

const alternatives: Record<Deck, Build> = {
  fire: [["brand", "wisp", "center", "cut", "rim"], ["ember", "flash", "fuse", "swap", "exchange"]],
  ice: [["sleet", "hail", "corner", "step", "rim"], ["slide", "ram", "fall", "pivot", "follow"]],
  storm: [["bolt", "skip", "center", "cut", "rim"], ["bridge", "short", "exchange", "follow", "pivot"]],
  air: [["sail", "draft", "step", "cut", "center"], ["wind", "gale", "swap", "exchange", "pivot"]],
  stone: [["wall", "pillar", "step", "anchor", "rim"], ["slab", "brace", "swap", "pivot", "exchange"]],
  basic: [["flank", "cut", "center", "corner", "step"], ["swap", "exchange", "pivot", "leap", "follow"]],
  echo: [["ring", "note", "step", "flank", "rim"], ["mirror", "axis", "swap", "leap", "aid"]],
};

export function presetsFor(options: Options, side: Seat): Presets {
  const deck = options[side];
  const saved = options.presets?.[side]?.[deck];
  return saved ?? defaultsFor(deck);
}

export function defaultsFor(deck: Deck): Presets {
  return { index: 0, choices: [starter(deck), alternatives[deck]] };
}

export function withPresets(options: Options, side: Seat, value: Presets): Options {
  const deck = options[side];
  const presets = { ...options.presets, [side]: { ...options.presets?.[side], [deck]: value } };
  return { ...options, presets };
}

export function matchSetup(options: Options): Setup {
  const { presets, ...setup } = options;
  if (setup.unlock !== "split" || !presets) return setup;
  const x = presetsFor(options, "x");
  const o = presetsFor(options, "o");
  return { ...setup, buildX: x.choices[x.index], buildO: o.choices[o.index] };
}
