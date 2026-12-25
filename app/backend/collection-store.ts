import type { D1Database } from "@cloudflare/workers-types";
import { cardPackCost, drawCollectionPack, operationRandom } from "../game/card-purchase.ts";
import { awardExperience, PROGRESSION_VERSION } from "../game/element-progression.ts";
import type { ProgressionVersion } from "../game/progression-curve.ts";
import { reconciliation } from "../game/progress-reconciliation.ts";
import { changeCoins, grantCard, mutateElementProgress } from "./element-progress.ts";

export async function purchaseCollectionPack(db: D1Database, userId: string, operationId: string, count: number, collectionId: string,
  version: ProgressionVersion = PROGRESSION_VERSION, reconcile?: unknown) {
  const policy = reconciliation(reconcile, userId, operationId, "purchase");
  return mutateElementProgress(db, userId, operationId, (context) => {
    const drops = drawCollectionPack(collectionId, count, [...context.unlockedKinds, ...context.battle.owned], operationRandom(operationId), version);
    const cost = cardPackCost(count);
    if (context.coins < cost && policy?.keep === "insufficient-coins") {
      return { resolution: { v: 1, action: "purchase", reason: policy.keep },
        drops: [], awards: [], purchasedKinds: [], progressionVersion: PROGRESSION_VERSION };
    }
    changeCoins(context, -cost, "collection-pack");
    const awards = drops.filter((drop) => drop.duplicate).map((drop) => {
      const award = awardExperience(context.state.passes, { [drop.collectionId]: drop.xp }, version)[0];
      drop.xp = award.amount;
      drop.xpBefore = award.before;
      drop.xpAfter = award.after;
      return award;
    });
    for (const drop of drops) if (!drop.duplicate) grantCard(context, drop.kind);
    context.statements.push(db.prepare("INSERT INTO store_purchases (operation_id, user_id, purchased_kinds, cost, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(operationId, userId, JSON.stringify(drops.map((drop) => drop.kind)), cost, context.now));
    return { drops, awards, purchasedKinds: drops.map((drop) => drop.kind), progressionVersion: PROGRESSION_VERSION };
  });
}
