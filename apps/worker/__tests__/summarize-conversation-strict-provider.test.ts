import { beforeEach, describe, expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  aiAgentQueueAdd: vi.fn(),
  findFirstConversation: vi.fn(),
  findFirstAiAgent: vi.fn(),
  get: vi.fn(),
  loggerError: vi.fn(),
  loggerWarn: vi.fn(),
  runExclusive: vi.fn(),
  summarizeConversation: vi.fn(),
  update: vi.fn(),
}))

vi.mock("@chatbotx.io/ai/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@chatbotx.io/ai/server")>()
  return {
    ...actual,
    aiContextStore: {
      get: mocks.get,
      runExclusive: mocks.runExclusive,
      update: mocks.update,
    },
    summarizeConversation: mocks.summarizeConversation,
  }
})
vi.mock("@chatbotx.io/database/client", () => ({
  db: {
    query: {
      conversationModel: {
        findFirst: mocks.findFirstConversation,
      },
      aiAgentModel: {
        findFirst: mocks.findFirstAiAgent,
      },
    },
  },
}))
vi.mock("@chatbotx.io/worker-config", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@chatbotx.io/worker-config")>()
  return {
    ...actual,
    AIJobAction: { summarizeConversation: "summarizeConversation" },
    aiAgentQueue: { add: mocks.aiAgentQueueAdd },
  }
})
vi.mock("../src/lib/logger", () => ({
  logger: { error: mocks.loggerError, warn: mocks.loggerWarn },
}))
// The strict/pinned mode is opt-in per deployment (see apps/worker/src/env.ts).
vi.mock("../src/env", () => ({
  env: { AI_STRICT_PROVIDER: true },
}))

const { handleSummarizeConversation } = await import(
  "../src/ai-agent/handlers/summarize-conversation"
)

const BLUEPACK_MODEL = {
  kind: "openaiCompatible" as const,
  integrationId: "integration-bluepack-1",
  model: "bluepack-large",
}

function primeConversation() {
  mocks.get.mockResolvedValueOnce({
    summarizing: false,
    needsResummarize: false,
    summary: "old",
    history: Array.from({ length: 25 }, (_, i) => ({
      role: "user",
      content: `msg-${i}`,
      messageId: `msg-${i}`,
    })),
  })
  mocks.findFirstConversation.mockResolvedValue({
    id: "conv-1",
    workspaceId: "ws-1",
  })
}

describe("handleSummarizeConversation — pinned provider", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.runExclusive.mockImplementation(
      (_conversationId: string, fn: () => Promise<unknown>) => fn(),
    )
    mocks.update.mockResolvedValue(undefined)
    mocks.summarizeConversation.mockResolvedValue("new summary")
  })

  test("pins the default AI Agent's models and turns strict mode on", async () => {
    primeConversation()
    mocks.findFirstAiAgent.mockResolvedValue({
      id: "agent-1",
      workspaceId: "ws-1",
      isDefault: true,
      models: [BLUEPACK_MODEL],
    })

    await handleSummarizeConversation({ conversationId: "conv-1" })

    expect(mocks.summarizeConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        preferredModels: [BLUEPACK_MODEL],
        strictProvider: true,
      }),
    )
  })

  test("keeps the historical behaviour when the workspace has no pinned model", async () => {
    primeConversation()
    mocks.findFirstAiAgent.mockResolvedValue({
      id: "agent-1",
      workspaceId: "ws-1",
      isDefault: true,
      models: [],
    })

    await handleSummarizeConversation({ conversationId: "conv-1" })

    expect(mocks.summarizeConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        preferredModels: [],
        strictProvider: false,
      }),
    )
  })

  test("does not fail the job when the pinned models cannot be resolved", async () => {
    primeConversation()
    mocks.findFirstAiAgent.mockRejectedValue(new Error("redis down"))

    await handleSummarizeConversation({ conversationId: "conv-1" })

    expect(mocks.loggerError).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: "ws-1" }),
      expect.stringContaining("pinned models"),
    )
    expect(mocks.summarizeConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        preferredModels: [],
        strictProvider: false,
      }),
    )
  })
})
