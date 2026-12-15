import { aiAgentService } from "@chatbotx.io/business"
import {
  type AIAgentProviderModels,
  aiAgentProviderModels,
} from "@chatbotx.io/database/partials"
import { logger } from "../../lib/logger"

/**
 * The AI models pinned on the workspace's default AI Agent.
 *
 * The background summarization job runs outside any request that already
 * loaded the agent, so it has to resolve the pin itself. The same pin is
 * used by the inline summarization path (the worker handlers pass the agent's
 * own `models`), so both paths talk to the same provider.
 *
 * An empty array means "nothing pinned": the caller then keeps the historical
 * fallback chain.
 */
export async function resolvePinnedModels(
  workspaceId: string,
): Promise<AIAgentProviderModels> {
  try {
    const aiAgent = await aiAgentService.findDefault(workspaceId)
    if (!aiAgent) {
      return []
    }
    return aiAgentProviderModels.parse(aiAgent.models ?? [])
  } catch (err) {
    // A lookup failure must not silently disable strict mode: the caller
    // treats "no pin" as "not pinned", and the summarizer logs the missing
    // pin itself.
    logger.error(
      { err, workspaceId },
      "[summarizer-worker] Failed to resolve the pinned models of the workspace's default AI Agent",
    )
    return []
  }
}
