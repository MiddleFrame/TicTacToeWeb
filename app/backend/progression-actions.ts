import type { D1Database } from "@cloudflare/workers-types";
import { applyBuild, type Loadout } from "../game/duel/catalog.ts";
import { roundCards } from "../game/round-progression.ts";
import { replayRound } from "../game/duel/record.ts";
import { applyPath } from "../game/path-rewards.ts";
import { reconciliation } from "../game/progress-reconciliation.ts";
import { collectionById } from "../game/collections.ts";
import { awardExperience, canClaim, claimableRewards, claimKey, PROGRESSION_VERSION, rewardsFor, roundExperience, type RewardTrack } from "../game/element-progression.ts";
import { progressionVersion } from "../game/progression-curve.ts";
import { validateLibrary } from "../game/saved-decks.ts";
import { changeCoins, grantCard, mutateElementProgress, type ProgressionContext } from "./element-progress.ts";

type ActionInput = Record<string, unknown>;
type ActionHandler = (context: ProgressionContext, input: ActionInput) => object;

const rewardHandlers = {
  currency: (context: ProgressionContext, amount: number) => changeCoins(context, amount, "element-pass-reward"),
};

const claim: ActionHandler = (context, input) => {
  const id = collectionById(String(input.collectionId)).id;
  const pass = context.state.passes[id];
  const level = Number(input.level);
  const track = input.track as RewardTrack;
  if (!canClaim(pass, level, track)) throw new Error("reward-unavailable");
  const rewards = rewardsFor(pass, level, track);
  for (const reward of rewards) rewardHandlers[reward.type](context, reward.amount);
  pass.claimed.push(claimKey(level, track));
  return { claimed: claimKey(level, track) };
};

const claimAll: ActionHandler = (context, input) => {
  const id = collectionById(String(input.collectionId)).id;
  const pass = context.state.passes[id];
  const rewards = claimableRewards(pass);
  if (rewards.keys.length === 0) throw new Error("reward-unavailable");
  if (rewards.coins > 0) changeCoins(context, rewards.coins, "element-pass-reward");
  pass.claimed.push(...rewards.keys);
  return { claimed: rewards.keys };
};

const saveDecks: ActionHandler = (context, input) => {
  if (!validateLibrary(input.library, context.unlockedKinds)) throw new Error("invalid-deck-library");
  const library = input.library;
  context.state.deckLibrary = library;
  const active = library.decks.find((deck) => deck.id === library.activeId)!;
  context.statements.push(context.db.prepare("UPDATE player_progress SET selected_kinds = ?, updated_at = ? WHERE user_id = ?")
    .bind(JSON.stringify(active.kinds), context.now, context.userId));
  return { saved: active.id };
};

const saveBuild: ActionHandler = (context, input) => {
  const lineup = applyBuild(context.battle, input);
  context.state.battle = { version: 1, lineup };
  return { saved: true };
};

const recordRound: ActionHandler = (context, input) => {
  const { cards, outcome } = roundCards(input, context.unlockedKinds, context.battle);
  const practice = input.proof === undefined;
  if (!practice && replayRound(input.proof, input.loadout as Loadout, input.mode === "online", context.operationId) !== outcome) {
    throw new Error("invalid-round-record");
  }
  return { awards: awardExperience(context.state.passes, roundExperience(cards, outcome), progressionVersion(input.progressionVersion), practice) };
};

const pathAction: ActionHandler = (context, input) => {
  const result = applyPath(context.state.passes, context.battle.owned, input, input.reconcile !== undefined);
  if (result.coins) changeCoins(context, result.coins, input.type === "study" ? "collection-study" : "path-reward");
  for (const entry of result.earned) if (entry.card) grantCard(context, entry.card);
  return { ...result, pathId: input.pathId, table: input.table };
};

const actions: Record<string, ActionHandler> = {
  "take-path": pathAction,
  study: pathAction,
  equip: pathAction,
  claim,
  "claim-all": claimAll,
  "save-decks": saveDecks,
  "save-build": saveBuild,
  "record-round": recordRound,
};

export async function applyProgressionAction(db: D1Database, userId: string, operationId: string, input: ActionInput) {
  progressionVersion(input.progressionVersion);
  const reconcile = reconciliation(input.reconcile, userId, operationId, input.type);
  if (input.type === "activate-test-premium") {
    return mutateElementProgress(db, userId, operationId, () => { throw new Error("unknown-progression-action"); });
  }
  const handler = actions[String(input.type)];
  if (!Object.hasOwn(actions, String(input.type))) throw new Error("unknown-progression-action");
  return mutateElementProgress(db, userId, operationId, context => {
    const result = reconcile?.keep ? tryReconcile(context, handler, input, reconcile.keep) : handler(context, input);
    return { ...result, progressionVersion: PROGRESSION_VERSION };
  });
}

function tryReconcile(context: ProgressionContext, handler: ActionHandler, input: ActionInput, reason: string) {
  const trial = { ...context, state: structuredClone(context.state), statements: [] };
  try {
    const result = handler(trial, input);
    Object.assign(context.state, trial.state);
    context.statements.push(...trial.statements);
    return result;
  } catch (error) {
    if (!(error instanceof Error) || error.message !== reason) throw error;
    return { resolution: { v: 1, action: input.type, reason } };
  }
}
