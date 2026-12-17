import { beforeEach, describe, expect, test, vi } from "vitest"

// ---------------------------------------------------------------------------
// Regression coverage for the duplicate-reply guard of the automated response.
//
// The incident this covers (Instagram, conversation 11825173874565394): the
// customer wrote "Min" at 14:28:55 and a question at 14:29:14. The job of the
// first message started at 14:30:00 — after the question was already in the
// history — and Bluepack took 53 s to answer it, so the job answered the
// QUESTION. The job of the question then ran and answered it a second time.
// Two replies for one question.
//
// The guard: a job may only reply when the AI context it is about to use
// holds nothing newer than the message that triggered it.
// ---------------------------------------------------------------------------

const {
  mockAppendHistory,
  mockCreateMessageRepository,
  mockDetectConversationAndContactInbox,
  mockEmit,
  mockFindConversationAIContextState,
  mockGetOrInitContext,
  mockMapContextToModelMessages,
  mockMapDbMessagesToContext,
  mockReplyWithMatchingProducts,
  mockRunAgentReply,
  mockRunGlobalRouter,
  mockTriggerDefaultReplyFlow,
  mockWorkspaceFindById,
} = vi.hoisted(() => ({
  mockAppendHistory: vi.fn(),
  mockCreateMessageRepository: vi.fn(),
  mockDetectConversationAndContactInbox: vi.fn(),
  mockEmit: vi.fn(),
  mockFindConversationAIContextState: vi.fn(),
  mockGetOrInitContext: vi.fn(),
  mockMapContextToModelMessages: vi.fn(),
  mockMapDbMessagesToContext: vi.fn(),
  mockReplyWithMatchingProducts: vi.fn(),
  mockRunAgentReply: vi.fn(),
  mockRunGlobalRouter: vi.fn(),
  mockTriggerDefaultReplyFlow: vi.fn(),
  mockWorkspaceFindById: vi.fn(),
}))

vi.mock("@chatbotx.io/ai", () => ({
  AI_MESSAGE_HISTORY_LOOKBACK_MS: 7 * 24 * 60 * 60 * 1000,
  MAX_CONVERSATION_HISTORY: 50,
  systemFunctionNames: {
    documentReader: "documentReader",
    imageReader: "imageReader",
  },
}))

vi.mock("@chatbotx.io/ai/server", () => ({
  aiContextService: {
    appendHistory: mockAppendHistory,
    getOrInitContext: mockGetOrInitContext,
    mapContextToModelMessages: mockMapContextToModelMessages,
    mapDbMessagesToContext: mockMapDbMessagesToContext,
  },
}))

vi.mock("@chatbotx.io/automated-response", () => ({
  automatedResponseService: {
    process: vi.fn(async () => ({ status: "noMatch" })),
  },
}))

vi.mock("@chatbotx.io/business", () => ({
  aiAgentService: {
    findDefault: vi.fn(async () => ({
      id: "agent-1",
      workspaceId: "workspace-1",
      models: [
        {
          kind: "openaiCompatible",
          integrationId: "integration-1",
          model: "gpt-4o-mini",
        },
      ],
      prompt: "",
      tools: [],
    })),
  },
  getContactInputAttachments: vi.fn(() => []),
  workspaceService: {
    findById: mockWorkspaceFindById,
    isActiveNow: vi.fn(() => true),
  },
}))

vi.mock("@chatbotx.io/database/errors", () => ({
  isMessageStorageError: vi.fn(() => false),
}))

vi.mock("@chatbotx.io/database/repositories", () => ({
  createMessageRepository: mockCreateMessageRepository,
  findConversationAIContextState: mockFindConversationAIContextState,
  getSafeSinceTime: vi.fn((date: Date | null) => date ?? new Date(0)),
}))

vi.mock("@chatbotx.io/event-bus", () => ({ emit: mockEmit }))

vi.mock("@chatbotx.io/sdk", () => ({
  DOCX_MIME_TYPES: [],
  IMAGE_MIME_TYPES: [],
  PDF_MIME_TYPES: [],
}))

vi.mock("../src/chat/handlers/send-message", () => ({
  sendTypingToChannel: vi.fn(async () => undefined),
}))

vi.mock("../src/env", () => ({
  env: { AI_STRICT_PROVIDER: false },
}))

vi.mock("../src/lib/db", () => ({
  detectConversationAndContactInbox: mockDetectConversationAndContactInbox,
}))

vi.mock("../src/lib/logger", () => ({
  logger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}))

vi.mock("../src/integration/handlers/automated-response/default-reply", () => ({
  triggerDefaultReplyFlow: mockTriggerDefaultReplyFlow,
}))

vi.mock("../src/integration/handlers/automated-response/global-router", () => ({
  runGlobalRouter: mockRunGlobalRouter,
  shouldStopAfterAutomatedResponse: vi.fn(() => false),
  shouldStopAutomatedResponseAfterGlobalRouter: vi.fn(() => false),
}))

vi.mock(
  "../src/integration/handlers/automated-response/product-search",
  () => ({
    replyWithMatchingProducts: mockReplyWithMatchingProducts,
  }),
)

vi.mock(
  "../src/integration/handlers/automated-response/run-agent-reply",
  () => ({
    runAgentReply: mockRunAgentReply,
  }),
)

import { processAutomatedResponse } from "../src/integration/handlers/automated-response/index"
import {
  classifyContextMessages,
  findBlockingContextMessage,
} from "../src/integration/handlers/automated-response/supersede-guard"

const TRIGGER_AT = new Date("2026-12-15T14:28:55.157Z")
const NEWER_AT = new Date("2026-12-15T14:29:14.856Z")

type DbMessage = {
  id: string
  senderType: string
  text: string | null
  createdAt: Date
}

const contactMessage = (
  id: string,
  text: string,
  createdAt: Date,
): DbMessage => ({
  id,
  senderType: "contact",
  text,
  createdAt,
})

const botMessage = (id: string, text: string, createdAt: Date): DbMessage => ({
  id,
  senderType: "bot",
  text,
  createdAt,
})

describe("supersede guard — context classification", () => {
  test("classifies a contact message as the customer and a bot message as outgoing", () => {
    const classified = classifyContextMessages({
      dbMessages: [
        contactMessage("m1", "Min", TRIGGER_AT),
        botMessage("m2", "Halo, terima kasih", TRIGGER_AT),
      ],
    })

    expect(classified).toEqual([
      { id: "m1", createdAt: TRIGGER_AT, origin: "customer" },
      { id: "m2", createdAt: TRIGGER_AT, origin: "outgoing" },
    ])
  })

  test("leaves out messages that never reach the AI context", () => {
    const classified = classifyContextMessages({
      dbMessages: [
        // A bare photo: no text, so it is not part of the prompt.
        { id: "m1", senderType: "contact", text: null, createdAt: TRIGGER_AT },
        // A sender the context maps to no role at all.
        {
          id: "m2",
          senderType: "api",
          text: "webhook noise",
          createdAt: TRIGGER_AT,
        },
      ],
    })

    expect(classified).toEqual([])
  })

  test("reads the customer and the assistant turns of the persisted history", () => {
    const classified = classifyContextMessages({
      history: [
        { role: "user", messageId: "m1", createdAt: TRIGGER_AT.getTime() },
        {
          role: "assistant",
          messageId: "m2",
          createdAt: NEWER_AT.getTime(),
        },
        { role: "system", createdAt: NEWER_AT.getTime() },
      ],
    })

    expect(classified).toEqual([
      { id: "m1", createdAt: TRIGGER_AT, origin: "customer" },
      { id: "m2", createdAt: NEWER_AT, origin: "outgoing" },
    ])
  })

  test("a proactive send is not an answer to what the customer wrote", () => {
    const classified = classifyContextMessages({
      dbMessages: [
        {
          id: "m2",
          senderType: "bot",
          text: "Promo special",
          createdAt: NEWER_AT,
          contentAttributes: {
            metadata: { type: "broadcast", broadcastId: "broadcast-1" },
          },
        },
      ],
      history: [
        {
          role: "assistant",
          messageId: "m2",
          createdAt: NEWER_AT.getTime(),
        },
      ],
    })

    expect(classified).toEqual([])
  })
})

describe("supersede guard — blocking decision", () => {
  const triggerMessage = { id: "m1", createdAt: TRIGGER_AT }

  test("does not block without a trigger message", () => {
    expect(
      findBlockingContextMessage({
        triggerMessage: null,
        contextMessages: [
          { id: "m2", createdAt: NEWER_AT, origin: "customer" },
        ],
      }),
    ).toBeNull()
  })

  test("does not block when the context holds nothing newer", () => {
    expect(
      findBlockingContextMessage({
        triggerMessage,
        contextMessages: [
          { id: "m1", createdAt: TRIGGER_AT, origin: "customer" },
          {
            id: "m0",
            createdAt: new Date(TRIGGER_AT.getTime() - 60_000),
            origin: "customer",
          },
        ],
      }),
    ).toBeNull()
  })

  test("blocks on a customer message newer than the trigger", () => {
    expect(
      findBlockingContextMessage({
        triggerMessage,
        contextMessages: [
          { id: "m1", createdAt: TRIGGER_AT, origin: "customer" },
          { id: "m2", createdAt: NEWER_AT, origin: "customer" },
        ],
      }),
    ).toEqual({
      reason: "supersededByNewerCustomerMessage",
      messageId: "m2",
      createdAt: NEWER_AT,
    })
  })

  test("a reply to an older message does not block a first attempt", () => {
    // With a slow provider the reply to an OLDER message lands while this
    // job is still waiting — and it says nothing about this trigger. Blocking
    // on it would leave the customer unanswered, so a first attempt must not
    // be silenced by an outgoing message.
    expect(
      findBlockingContextMessage({
        triggerMessage,
        contextMessages: [
          { id: "m1", createdAt: TRIGGER_AT, origin: "customer" },
          { id: "m3", createdAt: NEWER_AT, origin: "outgoing" },
        ],
      }),
    ).toBeNull()
  })

  test("blocks on a reply that was already sent after the trigger, on a retry", () => {
    expect(
      findBlockingContextMessage({
        triggerMessage,
        contextMessages: [
          { id: "m1", createdAt: TRIGGER_AT, origin: "customer" },
          { id: "m2", createdAt: NEWER_AT, origin: "outgoing" },
        ],
        isRetry: true,
      }),
    ).toEqual({
      reason: "alreadyAnswered",
      messageId: "m2",
      createdAt: NEWER_AT,
    })
  })

  test("a customer message newer than the trigger blocks a retry too", () => {
    expect(
      findBlockingContextMessage({
        triggerMessage,
        contextMessages: [
          { id: "m1", createdAt: TRIGGER_AT, origin: "customer" },
          { id: "m2", createdAt: NEWER_AT, origin: "customer" },
        ],
        isRetry: true,
      }),
    ).toEqual({
      reason: "supersededByNewerCustomerMessage",
      messageId: "m2",
      createdAt: NEWER_AT,
    })
  })

  test("the customer asking the same thing again later is not blocked", () => {
    // Same text, half an hour later: the older message is not newer than the
    // trigger, so it must never block that reply.
    expect(
      findBlockingContextMessage({
        triggerMessage,
        contextMessages: [
          {
            id: "m0",
            createdAt: new Date(TRIGGER_AT.getTime() - 1_800_000),
            origin: "customer",
          },
          { id: "m1", createdAt: TRIGGER_AT, origin: "customer" },
        ],
      }),
    ).toBeNull()
  })
})

describe("automated response — one inbound message, one reply", () => {
  const triggerMessage = {
    id: "m1",
    senderType: "contact",
    text: "Min",
    createdAt: TRIGGER_AT,
  }

  /**
   * Wires the handler with the given stored messages and the AI context they
   * produce, and returns whether the AI reply ran.
   */
  const runWithContext = async (input: {
    dbMessages: DbMessage[]
    history: { role: string; messageId?: string; createdAt?: number }[]
    attemptsMade?: number
    /** The message this job was queued for. Defaults to "Min". */
    trigger?: { id: string; senderType: string; text: string; createdAt: Date }
  }) => {
    const trigger = input.trigger ?? triggerMessage
    mockCreateMessageRepository.mockResolvedValue({
      findAIContextMessages: vi.fn(async () => input.dbMessages),
      findTriggerMessage: vi.fn(async () => trigger),
    })
    mockGetOrInitContext.mockResolvedValue({
      markerMessageId: null,
      history: [],
      summary: "",
    })
    mockAppendHistory.mockImplementation(
      async (props: { newMessages: [] }) => ({
        markerMessageId: null,
        history: [
          ...input.history,
          ...props.newMessages.map((entry) => ({
            role: entry.message.role,
            messageId: entry.messageId,
            createdAt: entry.createdAt,
          })),
        ],
        summary: "",
      }),
    )
    mockMapContextToModelMessages.mockImplementation(
      (history: { role: string }[]) =>
        history.map((entry) => ({
          role: entry.role,
          content: "text",
        })) as never,
    )
    mockMapDbMessagesToContext.mockReturnValue([])

    await processAutomatedResponse(
      {
        conversationId: "conversation-1",
        contactInboxId: "contact-inbox-1",
        messageId: trigger.id,
      },
      { attemptsMade: input.attemptsMade ?? 0 },
    )

    return mockRunAgentReply.mock.calls.length > 0
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockDetectConversationAndContactInbox.mockResolvedValue({
      conversation: {
        id: "conversation-1",
        workspaceId: "workspace-1",
        contactId: "contact-1",
        botEnabled: true,
      },
      contactInbox: {
        id: "contact-inbox-1",
        inboxId: "inbox-1",
        contactId: "contact-1",
        channel: "instagram",
        createdAt: TRIGGER_AT,
        lastMessageAt: NEWER_AT,
      },
    })
    mockWorkspaceFindById.mockResolvedValue({
      id: "workspace-1",
      defaultReplyFrequency: "allTime",
    })
    mockFindConversationAIContextState.mockResolvedValue({
      aiContextLastMessageId: null,
    })
    mockRunGlobalRouter.mockResolvedValue("absent")
    mockReplyWithMatchingProducts.mockResolvedValue(false)
    mockTriggerDefaultReplyFlow.mockResolvedValue("skipped")
    mockRunAgentReply.mockResolvedValue({
      responded: true,
      provider: "openaiCompatible",
      modelId: "gpt-4o-mini",
      usedFallbackText: false,
      toolStats: {},
    })
  })

  test("a lone customer message still gets exactly one reply", async () => {
    const replied = await runWithContext({
      dbMessages: [contactMessage("m1", "Min", TRIGGER_AT)],
      history: [
        { role: "user", messageId: "m1", createdAt: TRIGGER_AT.getTime() },
      ],
    })

    expect(replied).toBe(true)
    expect(mockRunAgentReply).toHaveBeenCalledTimes(1)
    // No fallback reply on top of the AI reply.
    expect(mockTriggerDefaultReplyFlow).not.toHaveBeenCalled()
  })

  test("a question that arrived while the job waited silences the older job", async () => {
    // The incident: the job of "Min" starts after the question is already in
    // the history, so its answer would be the answer to the question.
    const replied = await runWithContext({
      dbMessages: [
        contactMessage("m1", "Min", TRIGGER_AT),
        contactMessage(
          "m2",
          "Klo cek pake shaking machine brp biayanya?",
          NEWER_AT,
        ),
      ],
      history: [
        { role: "user", messageId: "m1", createdAt: TRIGGER_AT.getTime() },
        { role: "user", messageId: "m2", createdAt: NEWER_AT.getTime() },
      ],
    })

    expect(replied).toBe(false)
    expect(mockRunAgentReply).not.toHaveBeenCalled()
    // The older job must not fall back to the default reply either — that
    // would be the second message of the pair.
    expect(mockTriggerDefaultReplyFlow).not.toHaveBeenCalled()
  })

  test("a retried job does not answer a message that was already answered", async () => {
    const replied = await runWithContext({
      dbMessages: [contactMessage("m1", "Min", TRIGGER_AT)],
      history: [
        { role: "user", messageId: "m1", createdAt: TRIGGER_AT.getTime() },
        {
          role: "assistant",
          messageId: "m3",
          createdAt: NEWER_AT.getTime(),
        },
      ],
      attemptsMade: 1,
    })

    expect(replied).toBe(false)
    expect(mockRunAgentReply).not.toHaveBeenCalled()
  })

  test("a first attempt is not silenced by the reply to an older message", async () => {
    // The reply to an older message lands while this job waits (slow
    // provider). It says nothing about this trigger, so this job must still
    // answer — otherwise the customer is left unanswered.
    const replied = await runWithContext({
      dbMessages: [contactMessage("m1", "Min", TRIGGER_AT)],
      history: [
        { role: "user", messageId: "m1", createdAt: TRIGGER_AT.getTime() },
        {
          role: "assistant",
          messageId: "m3",
          createdAt: NEWER_AT.getTime(),
        },
      ],
    })

    expect(replied).toBe(true)
    expect(mockRunAgentReply).toHaveBeenCalledTimes(1)
  })

  test("the same question asked earlier does not silence the reply", async () => {
    const replied = await runWithContext({
      dbMessages: [
        contactMessage("m0", "Min", new Date(TRIGGER_AT.getTime() - 1_800_000)),
        contactMessage("m1", "Min", TRIGGER_AT),
      ],
      history: [
        {
          role: "user",
          messageId: "m0",
          createdAt: TRIGGER_AT.getTime() - 1_800_000,
        },
        { role: "user", messageId: "m1", createdAt: TRIGGER_AT.getTime() },
      ],
    })

    expect(replied).toBe(true)
    expect(mockRunAgentReply).toHaveBeenCalledTimes(1)
  })

  test("the newer job still answers the question (incident replay)", async () => {
    // The production incident, replayed: the job of "Min" is silenced (its
    // context holds the question), and the job of the question must still
    // answer — even though the context holds the reply the silenced job
    // never sent, and the greeting that came before it.
    const replied = await runWithContext({
      trigger: {
        id: "m2",
        senderType: "contact",
        text: "Klo cek pake shaking machine brp biayanya?",
        createdAt: NEWER_AT,
      },
      dbMessages: [
        contactMessage("m1", "Min", TRIGGER_AT),
        contactMessage(
          "m2",
          "Klo cek pake shaking machine brp biayanya?",
          NEWER_AT,
        ),
      ],
      history: [
        { role: "user", messageId: "m1", createdAt: TRIGGER_AT.getTime() },
        { role: "user", messageId: "m2", createdAt: NEWER_AT.getTime() },
        {
          role: "assistant",
          messageId: "m3",
          createdAt: NEWER_AT.getTime(),
        },
      ],
    })

    expect(replied).toBe(true)
    expect(mockRunAgentReply).toHaveBeenCalledTimes(1)
  })
})
