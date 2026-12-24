import { grantRewardedAdCoins } from "../../../backend/progress";
import { RewardedAdRateLimitError, TransferredRewardDelay } from "../../../backend/rewarded-rewards";
import { authenticateRequest } from "../../../backend/request-session";
import { apiJson, apiOptions } from "../../../backend/responses";
import { isOperationId } from "../../../game/player-progress";

export async function POST(request: Request): Promise<Response> {
  const authenticated = await authenticateRequest(request);
  if (!authenticated) return apiJson(request, { error: "unauthorized" }, { status: 401 });
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return apiJson(request, { error: "invalid-json" }, { status: 400 });
  }
  if (!input || typeof input !== "object" || !("operationId" in input) || !isOperationId(input.operationId)) {
    return apiJson(request, { error: "invalid-reward" }, { status: 400 });
  }
  try {
    const progress = await grantRewardedAdCoins(authenticated.account.id, input.operationId);
    return apiJson(request, { progress });
  } catch (error) {
    if (error instanceof TransferredRewardDelay) {
      return apiJson(request, { error: error.message }, { status: 503, headers: { "Retry-After": String(error.retryAfter) } });
    }
    const code = error instanceof Error ? error.message : "reward-failed";
    return apiJson(request, { error: code }, {
      status: code === "reward-rate-limited" ? 429 : 400,
      headers: error instanceof RewardedAdRateLimitError ? { "Retry-After": String(error.retryAfter) } : {},
    });
  }
}

export const OPTIONS = apiOptions;
