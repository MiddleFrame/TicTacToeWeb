import { equipped, PREMIUM_MILESTONES, type ElementPasses, type SkinStep } from "../../game/element-progression";

export function material(id: string, steps: SkinStep[]) {
  if (!steps.length) return {};
  return {
    "data-paper": id,
    "data-shade": steps.find(step => !(step in PREMIUM_MILESTONES)),
    "data-finish": steps.filter(step => step in PREMIUM_MILESTONES).join(" ") || undefined,
  };
}

export function printFor(passes: ElementPasses | undefined, id: string) {
  return material(id, equipped(passes?.[id], id));
}
