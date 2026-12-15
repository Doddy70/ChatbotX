import { beforeEach, describe, expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  createAIModelInstance: vi.fn(),
  getOpenaiCompatibleIntegrationInDB: vi.fn(),
  createOpenaiCompatibleModelInstance: vi.fn(),
  generateText: vi.fn(),
  getCachedAIIntegration: vi.fn(),
  getOpenaiCompatibleAutoReplyIntegrationInDB: vi.fn(),
}))

vi.mock("ai", () => ({
  generateText: mocks.generateText,
}))

vi.mock("../src/server/cache", () => ({
  getCachedAIIntegration: mocks.getCachedAIIntegration,
}))

vi.mock("../src/server/factory", () => ({
  createAIModelInstance: mocks.createAIModelInstance,
  getOpenaiCompatibleAutoReplyIntegrationInDB:
    mocks.getOpenaiCompatibleAutoReplyIntegrationInDB,
  getOpenaiCompatibleIntegrationInDB: mocks.getOpenaiCompatibleIntegrationInDB,
}))

vi.mock("../src/server/openai-compatible", () => ({
  createOpenaiCompatibleModelInstance:
    mocks.createOpenaiCompatibleModelInstance,
}))

const { summarizeConversation } = await import(
  "../src/server/services/summarizer"
)

const BLUEPACK_INTEGRATION = {
  id: "integration-bluepack-1",
  autoReply: true,
  baseURL: "https://ai.bluepack.my.id/v1",
  defaultModel: "MODEL_ID",
  enabled: true,
  preset: "custom",
  workspaceId: "workspace-1",
}

describe("summarizeConversation strict provider mode", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getCachedAIIntegration.mockResolvedValue(null)
    mocks.getOpenaiCompatibleAutoReplyIntegrationInDB.mockResolvedValue(null)
  })

  test("uses only the pinned model and never queries the other providers", async () => {
    mocks.getOpenaiCompatibleIntegrationInDB.mockResolvedValue(
      BLUEPACK_INTEGRATION,
    )
    mocks.createOpenaiCompatibleModelInstance.mockReturnValue("bluepack-model")
    mocks.generateText.mockResolvedValue({ text: " Pinned summary " })

    const result = await summarizeConversation({
      workspaceId: "workspace-1",
      messages: [{ role: "user", content: "Hello" }],
      preferredModels: [
        {
          kind: "openaiCompatible",
          integrationId: BLUEPACK_INTEGRATION.id,
          model: "bluepack-large",
        },
      ],
      strictProvider: true,
    })

    expect(result).toBe("Pinned summary")
    expect(mocks.createOpenaiCompatibleModelInstance).toHaveBeenCalledWith({
      integration: BLUEPACK_INTEGRATION,
      modelId: "bluepack-large",
    })
    // The legacy provider race and the OpenAI-compatible auto-reply fallback
    // are both skipped: a strict workspace must never answer with a provider
    // it did not pin.
    expect(mocks.getCachedAIIntegration).not.toHaveBeenCalled()
    expect(
      mocks.getOpenaiCompatibleAutoReplyIntegrationInDB,
    ).not.toHaveBeenCalled()
    expect(mocks.createAIModelInstance).not.toHaveBeenCalled()
  })

  test("keeps the previous summary and logs an error when the pinned provider is unavailable", async () => {
    mocks.getOpenaiCompatibleIntegrationInDB.mockResolvedValue(null)

    const result = await summarizeConversation({
      workspaceId: "workspace-1",
      messages: [{ role: "user", content: "Hello" }],
      existingSummary: "old summary",
      preferredModels: [
        {
          kind: "openaiCompatible",
          integrationId: BLUEPACK_INTEGRATION.id,
          model: "bluepack-large",
        },
      ],
      strictProvider: true,
    })

    expect(result).toBe("old summary")
    expect(mocks.generateText).not.toHaveBeenCalled()
    expect(mocks.getCachedAIIntegration).not.toHaveBeenCalled()
    expect(
      mocks.getOpenaiCompatibleAutoReplyIntegrationInDB,
    ).not.toHaveBeenCalled()
  })

  test("refuses to fall back when no model is pinned at all", async () => {
    mocks.getCachedAIIntegration.mockResolvedValue({
      provider: "claude",
      apiKey: "key",
      enabled: true,
      workspaceId: "workspace-1",
    })

    const result = await summarizeConversation({
      workspaceId: "workspace-1",
      messages: [{ role: "user", content: "Hello" }],
      existingSummary: "old summary",
      strictProvider: true,
    })

    expect(result).toBe("old summary")
    expect(mocks.getCachedAIIntegration).not.toHaveBeenCalled()
    expect(mocks.generateText).not.toHaveBeenCalled()
  })

  test("keeps the historical fallback chain when strict mode is off", async () => {
    mocks.getCachedAIIntegration.mockResolvedValue({
      provider: "claude",
      apiKey: "key",
      enabled: true,
      workspaceId: "workspace-1",
    })
    mocks.createAIModelInstance.mockReturnValue("claude-model")
    mocks.generateText.mockResolvedValue({ text: "Fallback summary" })

    const result = await summarizeConversation({
      workspaceId: "workspace-1",
      messages: [{ role: "user", content: "Hello" }],
    })

    expect(result).toBe("Fallback summary")
    expect(mocks.getCachedAIIntegration).toHaveBeenCalled()
    expect(mocks.createAIModelInstance).toHaveBeenCalled()
  })
})
