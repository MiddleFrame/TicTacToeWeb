import type { ElementPass } from "./element-progression.ts";

export const PASS_PRODUCTS = {
  regular: "tttp_pass_regular_v1",
  fire: "tttp_pass_fire_v1",
  ice: "tttp_pass_ice_v1",
  air: "tttp_pass_air_v1",
  storm: "tttp_pass_storm_v1",
  stone: "tttp_pass_stone_v1",
  echo: "tttp_pass_echo_v1",
} as const;

export const PURCHASE_OPTION = "permanent";

export function productFor(id: string) {
  return Object.hasOwn(PASS_PRODUCTS, id) ? PASS_PRODUCTS[id as keyof typeof PASS_PRODUCTS] : null;
}

export function collectionForProduct(product: unknown) {
  return Object.keys(PASS_PRODUCTS).find((key) => productFor(key) === product) ?? null;
}

export function applyStoreAccess(pass: ElementPass, active: boolean) {
  if (active && !pass.paidSource) {
    pass.paidSource = pass.premium ? "both" : "play";
  } else if (!active && pass.paidSource) {
    delete pass.paidSource;
  }
}
