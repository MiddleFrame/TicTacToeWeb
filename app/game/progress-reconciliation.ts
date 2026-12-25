const conflicts = {
  "take-path": ["reward-unavailable"],
  study: ["study-unavailable", "insufficient-coins"],
  "save-build": ["invalid-build"],
  "record-round": ["invalid-round-deck"],
  "save-decks": ["invalid-deck-library"],
  claim: ["reward-unavailable"],
  "claim-all": ["reward-unavailable"],
  purchase: ["insufficient-coins"],
} as const;

export type ReconciledAction = keyof typeof conflicts;
export type Reconciliation = { v: 1; owner: string; id: string; keep?: string };
export type Resolution = { v: 1; action: ReconciledAction; reason: string };

export function isResolution(value: unknown): value is Resolution {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { v, action, reason } = value as Resolution;
  return v === 1 && canReconcile(action) && canKeepCloud(action, reason);
}

export function canReconcile(action: unknown): action is ReconciledAction {
  return typeof action === "string" && Object.hasOwn(conflicts, action);
}

export function canKeepCloud(action: ReconciledAction, reason: string) {
  return conflicts[action].some(code => code === reason);
}

export function reconciliation(value: unknown, owner: string, id: string, action: unknown): Reconciliation | undefined {
  if (value === undefined) return;
  if (!value || typeof value !== "object" || Array.isArray(value) || !canReconcile(action)) throw new Error("invalid-operation");
  const input = value as Reconciliation;
  if (input.owner !== owner || input.id !== id) throw new Error("account-changed");
  if (input.v !== 1 || input.keep !== undefined && !canKeepCloud(action, input.keep)) throw new Error("invalid-operation");
  return input;
}
