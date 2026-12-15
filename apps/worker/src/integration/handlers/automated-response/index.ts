import {
  AI_MESSAGE_HISTORY_LOOKBACK_MS,
  MAX_CONVERSATION_HISTORY,
  systemFunctionNames,
} from "@chatbotx.io/ai"
import { aiContextService } from "@chatbotx.io/ai/server"
import { automatedResponseService } from "@chatbotx.io/automated-response"
import {
  aiAgentService,
  getContactInputAttachments,
  workspaceService,
} from "@chatbotx.io/business"
import { isMessageStorageError } from "@chatbotx.io/database/errors"
import {
  aiAgentProviderModels,
  aiMessageRoles,
  defaultReplyFrequencies,
} from "@chatbotx.io/database/partials"
import {
  createMessageRepository,
  findConversationAIContextState,
  getSafeSinceTime,
} from "@chatbotx.io/database/repositories"
import { emit } from "@chatbotx.io/event-bus"
import {
  DOCX_MIME_TYPES,
  IMAGE_MIME_TYPES,
  PDF_MIME_TYPES,
} from "@chatbotx.io/sdk"
import type { AIJobProcessAutomatedResponse } from "@chatbotx.io/worker-config"
import type { ModelMessage } from "ai"
import { normalizeError } from "universal-error-normalizer"
import { sendTypingToChannel } from "../../../chat/handlers/send-message"
import { env } from "../../../env"
import { detectConversationAndContactInbox } from "../../../lib/db"
import { logger } from "../../../lib/logger"
import { TRIGGER_MESSAGE_LOOKBACK_MS } from "../shared/trigger-message"
import { triggerDefaultReplyFlow } from "./default-reply"
import {
  runGlobalRouter,
  shouldStopAfterAutomatedResponse,
  shouldStopAutomatedResponseAfterGlobalRouter,
} from "./global-router"
import { replyWithMatchingProducts } from "./product-search"
import { runAgentReply } from "./run-agent-reply"
import {
  type ContextMessage,
  classifyContextMessages,
  findBlockingContextMessage,
} from "./supersede-guard"

const SUPPORTED_DOCUMENT_MIME_TYPES = new Set<string>([
  ...PDF_MIME_TYPES,
  ...DOCX_MIME_TYPES,
])
const SUPPORTED_IMAGE_MIME_TYPES = new Set<string>(IMAGE_MIME_TYPES)

function normalizeMimeType(value: string): string {
  return value.toLowerCase().split(";")[0]?.trim() ?? ""
}

function isSupportedDocumentMimeType(mimeType: string): boolean {
  return SUPPORTED_DOCUMENT_MIME_TYPES.has(normalizeMimeType(mimeType))
}

function isSupportedImageMimeType(mimeType: string): boolean {
  return SUPPORTED_IMAGE_MIME_TYPES.has(normalizeMimeType(mimeType))
}

export async function processAutomatedResponse(
  props: AIJobProcessAutomatedResponse["data"],
  /**
   * How the job was scheduled. `attemptsMade > 0` means this is a retry of an
   * attempt that already ran — and possibly already replied.
   */
  opts?: { attemptsMade?: number },
) {
  const { conversationId, contactInboxId, messageId } = props
  const { conversation, contactInbox } =
    await detectConversationAndContactInbox({
      conversationId,
      contactInboxId,
    })

  const workspace = await workspaceService.findById({
    id: conversation.workspaceId,
  })
  if (!workspaceService.isActiveNow(workspace)) {
    return
  }
  // Smart Delay can leave this job waiting while an agent takes over or an
  // admin disables the bot. Re-check the freshly loaded conversation before
  // any automation can create a reply, Flow job, or handoff side effect.
  if (!conversation.botEnabled) {
    return
  }
  // Robustness against a stale/unmigrated row: fall back to `allTime`
  // (today's behavior) rather than throwing on an unexpected column value.
  const defaultReplyFrequency =
    defaultReplyFrequencies.safeParse(workspace.defaultReplyFrequency).data ??
    defaultReplyFrequencies.enum.allTime

  const repo = await createMessageRepository()
  const triggerMessage = await repo.findTriggerMessage({
    id: messageId,
    conversationId: conversation.id,
    workspaceId: conversation.workspaceId,
    sinceTime:
      getSafeSinceTime(
        contactInbox.lastMessageAt ?? contactInbox.createdAt,
        TRIGGER_MESSAGE_LOOKBACK_MS,
      ) ?? new Date(0),
  })
  if (!triggerMessage) {
    logger.warn(
      {
        contactInboxId: contactInbox.id,
        conversationId: conversation.id,
        messageId,
        workspaceId: conversation.workspaceId,
      },
      "Automated response trigger message was not found",
    )
  }
  const triggerAttachments = triggerMessage
    ? getContactInputAttachments(triggerMessage)
    : []
  const isFileOnlyTrigger =
    triggerMessage?.senderType === "contact" &&
    !triggerMessage.text &&
    triggerAttachments.length > 0
  const hasTriggerImage = triggerAttachments.some(
    (attachment) =>
      isSupportedImageMimeType(attachment.mimeType) ||
      attachment.fileType === "image" ||
      attachment.fileType === "gif",
  )
  const hasTriggerDocument = triggerAttachments.some((attachment) =>
    isSupportedDocumentMimeType(attachment.mimeType),
  )

  const automatedResponseResult = await automatedResponseService.process({
    conversation,
    contactInbox,
    triggerMessageId: messageId,
  })
  if (shouldStopAfterAutomatedResponse(automatedResponseResult)) {
    return
  }

  // "Search Products": a message naming products is answered with them,
  // after Keywords and before the global router / AI agent / default reply.
  // Only once Keywords actually read this message and matched nothing — an
  // empty debounce queue means another job took the message, possibly to a
  // Keyword, and a product reply would then be a second answer.
  if (
    automatedResponseResult.status === "noMatch" &&
    triggerMessage?.senderType === "contact" &&
    triggerMessage.text &&
    messageId &&
    (await replyWithMatchingProducts({
      conversation,
      contactInbox,
      messageId,
      text: triggerMessage.text,
    }))
  ) {
    return
  }

  // Keywords did not answer (the early return above). An empty debounce queue
  // is not proof that the worker's trigger is invalid.
  if (triggerMessage) {
    const globalRouterResult = await runGlobalRouter({
      contactId: contactInbox.contactId,
      contactInboxId: contactInbox.id,
      conversationId: conversation.id,
      messageCreatedAt: triggerMessage.createdAt,
      messageId,
      senderType: triggerMessage.senderType,
      text: triggerMessage.text,
      workspaceId: conversation.workspaceId,
      contactInbox,
      conversation,
      defaultReplyFrequency,
      workspace,
    })
    if (shouldStopAutomatedResponseAfterGlobalRouter(globalRouterResult)) {
      return
    }
    if (globalRouterResult === "retryableFailure") {
      const error = new Error("Global Router dispatch failed before completion")
      logger.error(
        {
          err: normalizeError(error),
          conversationId: conversation.id,
          messageId,
          workspaceId: conversation.workspaceId,
        },
        "Global Router dispatch is retryable",
      )
      throw error
    }
  }

  try {
    const aiAgent = await aiAgentService.findDefault(conversation.workspaceId)

    if (!aiAgent) {
      const defaultReplyResult = await triggerDefaultReplyFlow({
        workspaceId: conversation.workspaceId,
        defaultReplyFlowId: workspace.defaultReply,
        defaultReplyFrequency,
        conversation,
        contactInbox,
        triggerMessageId: messageId,
        triggerMessageCreatedAt: triggerMessage?.createdAt,
        trackingContext: messageId
          ? {
              aiProvider: "none",
              conversationId: conversation.id,
              messageId,
              responseType: "flow",
              startTime: Date.now(),
              triggerType: "bot_response_default_reply_flow_no_ai_agent",
              workspaceId: conversation.workspaceId,
            }
          : undefined,
      })
      if (defaultReplyResult !== "triggered" && messageId) {
        await emit("analytics:dashboard", {
          eventType: "message:bot_received",
          workspaceId: conversation.workspaceId,
          conversationId: conversation.id,
          channel: contactInbox.channel,
          inboxId: contactInbox.inboxId,
          messageId,
          occurredAt: new Date(),
          hasResponse: false,
          responseType: "none",
          routeType: "fallback",
          result: "fallback",
          aiProvider: "none",
          metadata: {
            latency: 0,
            fallbackReason: "no_ai_agent",
            triggerContext: {
              triggerSource: "worker",
              triggerHandler: "triggerAutomatedResponse",
              triggerType: "bot_response_fallback_no_ai_agent",
            },
          },
        })
      }
      return
    }

    const aiAgentModels = aiAgentProviderModels.parse(aiAgent.models)
    const aiContext = await aiContextService.getOrInitContext({
      workspaceId: conversation.workspaceId,
      conversationId: conversation.id,
      preferredModels: aiAgentModels,
      // Strict/pinned mode: the inline summarization must use the same pinned
      // model as the background job, with no fallback to another provider.
      strictProvider: env.AI_STRICT_PROVIDER && aiAgentModels.length > 0,
    })
    const markerMessageId =
      aiContext?.markerMessageId ??
      (
        await findConversationAIContextState({
          conversationId: conversation.id,
          workspaceId: conversation.workspaceId,
        })
      )?.aiContextLastMessageId ??
      null

    let messages: ModelMessage[] = []
    let summary = ""
    // Every message of the context this reply is built from, so the guard
    // below can tell whether the context moved past the trigger message.
    const contextMessages: ContextMessage[] = []

    if (aiContext) {
      const contextSinceTime =
        getSafeSinceTime(
          contactInbox.lastMessageAt ?? contactInbox.createdAt,
          AI_MESSAGE_HISTORY_LOOKBACK_MS,
        ) ?? new Date(0)
      const newDbMessages = await repo.findAIContextMessages({
        conversationId: conversation.id,
        limit: MAX_CONVERSATION_HISTORY,
        markerMessageId,
        sinceTime: contextSinceTime,
        workspaceId: conversation.workspaceId,
      })

      const newMessages = newDbMessages.flatMap((msg) => {
        if (!msg.text) {
          return []
        }
        let role: "user" | "assistant" | null = null
        if (msg.senderType === "contact") {
          role = "user"
        } else if (msg.senderType === "user" || msg.senderType === "bot") {
          role = "assistant"
        }
        if (!role) {
          return []
        }
        return [
          {
            message: { role, content: msg.text } as ModelMessage,
            messageId: msg.id,
            createdAt: msg.createdAt.getTime(),
          },
        ]
      })

      const refreshedContext =
        newMessages.length > 0
          ? await aiContextService.appendHistory({
              conversationId: conversation.id,
              newMessages,
            })
          : aiContext

      if (refreshedContext) {
        messages = aiContextService.mapContextToModelMessages(
          refreshedContext.history,
        )
        summary = refreshedContext.summary
      }

      contextMessages.push(
        ...classifyContextMessages({
          dbMessages: newDbMessages,
          history: refreshedContext?.history,
        }),
      )
    }

    if (messages.length === 0) {
      const dbMessages = await repo.findAIContextMessages({
        conversationId: conversation.id,
        limit: 100,
        markerMessageId,
        sinceTime:
          getSafeSinceTime(
            contactInbox.lastMessageAt ?? contactInbox.createdAt,
            AI_MESSAGE_HISTORY_LOOKBACK_MS,
          ) ?? new Date(0),
        workspaceId: conversation.workspaceId,
      })
      const aiHistory = aiContextService.mapDbMessagesToContext(dbMessages)
      messages = aiContextService.mapContextToModelMessages(aiHistory)
      contextMessages.push(
        ...classifyContextMessages({
          dbMessages,
          history: aiHistory,
        }),
      )
    }

    // The AI context is read while the job runs, so it can hold a customer
    // message that arrived after this job was queued. When it does, the answer
    // this job would produce is the answer to that newer message — and the job
    // of the newer message sends it too. Stop here instead: one customer
    // message, one reply.
    //
    // The check reads the same snapshot that is handed to the model, so there
    // is no window in which the model could be given a context older than the
    // one this guard approved. A customer message that arrives *after* this
    // read cannot be answered twice either: the model already has a context
    // without it, so this reply answers the older message and the newer job
    // answers the newer one.
    const blockedReply = findBlockingContextMessage({
      triggerMessage,
      contextMessages,
      // Only a retry can have sent a reply to this very trigger already.
      isRetry: (opts?.attemptsMade ?? 0) > 0,
    })
    if (blockedReply) {
      logger.info(
        {
          conversationId: conversation.id,
          workspaceId: conversation.workspaceId,
          contactInboxId: contactInbox.id,
          channel: contactInbox.channel,
          triggerMessageId: messageId,
          reason: blockedReply.reason,
          contextMessageId: blockedReply.messageId,
          contextMessageCreatedAt: blockedReply.createdAt,
        },
        "[automated-response] reply skipped: the AI context moved past the trigger message",
      )
      return
    }

    if (isFileOnlyTrigger) {
      messages.push({
        role: aiMessageRoles.enum.user,
        content: getFileOnlyPrompt({
          hasDocument: hasTriggerDocument,
          hasImage: hasTriggerImage,
        }),
      })
    }

    const sendTyping = () =>
      sendTypingToChannel({
        conversation,
        contactInbox,
        typing: true,
        seconds: 5,
      }).catch((err) => {
        logger.debug(
          { err, conversationId: conversation.id },
          "[automated-response] typing indicator failed",
        )
      })

    sendTyping()
    const typingIntervalId = setInterval(sendTyping, 4000)

    const startTime = Date.now()
    let aiResult: Awaited<ReturnType<typeof runAgentReply>>
    try {
      aiResult = await runAgentReply({
        conversation,
        contactInbox,
        channel: contactInbox.channel,
        messages,
        aiAgent,
        triggerMessageId: messageId,
        triggerMessageCreatedAt: triggerMessage?.createdAt,
        fileOnlyTrigger: isFileOnlyTrigger,
        allowedSystemFunctionIds: isFileOnlyTrigger
          ? getFileOnlySystemFunctionIds({
              hasDocument: hasTriggerDocument,
              hasImage: hasTriggerImage,
            })
          : undefined,
        summary,
        defaultReplyFlowId: workspace.defaultReply,
        defaultReplyFrequency,
        workspaceTimezone: workspace.timezone ?? undefined,
      })
    } finally {
      clearInterval(typingIntervalId)
    }

    if (aiResult && !aiResult.usedFallbackText) {
      // AI produced its own response; bot_received emit happens inside
      // sendChatMessage via trackingContext (first streamed part only).
      return
    }

    if (aiResult?.usedFallbackText) {
      // The tool-call fallback branch inside runAIReply already resolved
      // this — either by sending the default reply flow or the canned
      // fallback text — so don't trigger the default reply flow again here.
      if (messageId) {
        await emit("analytics:dashboard", {
          eventType: "message:bot_received",
          workspaceId: conversation.workspaceId,
          conversationId: conversation.id,
          channel: contactInbox.channel,
          inboxId: contactInbox.inboxId,
          messageId,
          occurredAt: new Date(),
          hasResponse: true,
          responseType: "ai_agent",
          routeType: "agent",
          result: "fallback",
          aiProvider: aiResult.provider,
          metadata: {
            latency: Date.now() - startTime,
            fallbackReason: "no_intent_match",
            toolStats: aiResult.toolStats,
            triggerContext: {
              triggerSource: "worker",
              triggerHandler: "triggerAutomatedResponse",
              triggerType: "bot_response_ai_agent_fallback_text",
            },
          },
        })
      }
      return
    }

    // AI agent exists but failed to produce any response at all → fallback flow.
    const defaultReplyResult = await triggerDefaultReplyFlow({
      workspaceId: conversation.workspaceId,
      defaultReplyFlowId: workspace.defaultReply,
      defaultReplyFrequency,
      conversation,
      contactInbox,
      triggerMessageId: messageId,
      triggerMessageCreatedAt: triggerMessage?.createdAt,
      trackingContext: messageId
        ? {
            aiProvider: "none",
            conversationId: conversation.id,
            messageId,
            responseType: "flow",
            startTime,
            triggerType: "bot_response_default_reply_flow_ai_failed",
            workspaceId: conversation.workspaceId,
          }
        : undefined,
    })
    if (defaultReplyResult !== "triggered" && messageId) {
      await emit("analytics:dashboard", {
        eventType: "message:bot_received",
        workspaceId: conversation.workspaceId,
        conversationId: conversation.id,
        channel: contactInbox.channel,
        inboxId: contactInbox.inboxId,
        messageId,
        occurredAt: new Date(),
        hasResponse: false,
        responseType: "ai_agent",
        routeType: "agent",
        result: "fallback",
        aiProvider: "none",
        metadata: {
          latency: Date.now() - startTime,
          fallbackReason: "no_intent_match",
          triggerContext: {
            triggerSource: "worker",
            triggerHandler: "triggerAutomatedResponse",
            triggerType: "bot_response_ai_agent_failed",
          },
        },
      })
    }
  } catch (error) {
    const normalizedError = normalizeError(error)
    logger.error(
      {
        err: normalizedError,
        conversationId: conversation.id,
        workspaceId: conversation.workspaceId,
      },
      "[automated-response] triggerAutomatedResponse failed",
    )
    if (isMessageStorageError(error)) {
      throw error
    }
  }
}

function getFileOnlySystemFunctionIds(input: {
  hasDocument: boolean
  hasImage: boolean
}): string[] {
  const systemFunctionIds: string[] = []

  if (input.hasImage) {
    systemFunctionIds.push(systemFunctionNames.imageReader)
  }

  if (input.hasDocument) {
    systemFunctionIds.push(systemFunctionNames.documentReader)
  }

  return systemFunctionIds
}

function getFileOnlyPrompt(input: {
  hasDocument: boolean
  hasImage: boolean
}): string {
  if (input.hasImage && !input.hasDocument) {
    return "I uploaded an image. Please analyze it, provide a short summary, then ask what specific detail I want to know more about."
  }

  if (input.hasDocument && !input.hasImage) {
    return "I uploaded a document. Please read it, provide a short summary, then ask what specific part I want to know more about."
  }

  return "I uploaded one or more files. Please inspect the supported attachment, provide a short summary, then ask what specific detail I want to know more about."
}
