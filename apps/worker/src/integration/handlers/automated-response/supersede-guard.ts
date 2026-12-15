import { aiMessageRoles, senderTypes } from "@chatbotx.io/database/partials"
import { isProactiveOutboundMetadata } from "@chatbotx.io/flow-config"

/**
 * Who wrote a message of the AI context.
 *
 * `customer` is the contact (the person the bot answers); `outgoing` is
 * everything the platform or a workspace member already sent back — the bot,
 * a flow or a human agent.
 */
export type ContextMessageOrigin = "customer" | "outgoing"

/** One message of the AI context of the reply a job is about to send. */
export type ContextMessage = {
  /** The stored message id, when the message came from the database. */
  id?: string
  /** When the message was created. */
  createdAt: Date
  origin: ContextMessageOrigin
}

/** A stored message that can contribute to the AI context. */
export type ContextDbMessage = {
  id: string
  senderType: string
  text?: string | null
  createdAt: Date
  /** The stored message attributes, which carry the send metadata. */
  contentAttributes?: unknown
}

/** One entry of the persisted AI context history. */
export type ContextHistoryEntry = {
  role: string
  messageId?: string
  createdAt?: number
}

/** The send metadata of a stored message, when it carries one. */
const sendMetadataOf = (contentAttributes: unknown): unknown => {
  if (typeof contentAttributes !== "object" || contentAttributes === null) {
    return
  }
  return (contentAttributes as { metadata?: unknown }).metadata
}

/**
 * Why a reply must not be sent.
 *
 * - `supersededByNewerCustomerMessage`: the AI context of this reply already
 *   contains a customer message that is newer than the message that triggered
 *   the job. The answer this job would produce addresses that newer message,
 *   and the job of the newer message answers it too — two replies for one
 *   question.
 * - `alreadyAnswered`: the AI context contains a reply that was sent after the
 *   trigger message, so the customer already got an answer for it. Sending
 *   again would duplicate it. A proactive send (broadcast, sequence) is not an
 *   answer and never counts.
 */
export type BlockedReplyReason =
  | "supersededByNewerCustomerMessage"
  | "alreadyAnswered"

export type BlockedReply = {
  reason: BlockedReplyReason
  /** The context message that blocks the reply, when it is known. */
  messageId?: string
  createdAt: Date
}

/**
 * Classifies the messages of an AI context by who wrote them.
 *
 * A stored message only reaches the AI context when it carries text and its
 * sender is one the context maps to a role: a contact becomes the `user` turn,
 * a workspace member or the bot the `assistant` turn. Messages of any other
 * sender (`system`, `api`) are left out — they are never part of the prompt
 * this reply is built from, so they cannot move that prompt forward. A
 * text-less message (a bare photo, a voice note) is left out for the same
 * reason, and a text-less inbound message never gets a job of its own.
 *
 * A proactive send (a broadcast, a sequence step) is left out as well: it is
 * marketing, not an answer to what the customer wrote, so it must not make
 * the bot believe the question was already answered.
 */
export function classifyContextMessages(input: {
  dbMessages?: readonly ContextDbMessage[]
  history?: readonly ContextHistoryEntry[]
}): ContextMessage[] {
  const messages: ContextMessage[] = []
  const proactiveIds = new Set<string>()

  for (const message of input.dbMessages ?? []) {
    if (!message.text) {
      continue
    }
    if (
      isProactiveOutboundMetadata(sendMetadataOf(message.contentAttributes))
    ) {
      proactiveIds.add(message.id)
      continue
    }
    if (message.senderType === senderTypes.enum.contact) {
      messages.push({
        id: message.id,
        createdAt: message.createdAt,
        origin: "customer",
      })
      continue
    }
    if (
      message.senderType === senderTypes.enum.user ||
      message.senderType === senderTypes.enum.bot
    ) {
      messages.push({
        id: message.id,
        createdAt: message.createdAt,
        origin: "outgoing",
      })
    }
  }

  for (const entry of input.history ?? []) {
    // The same proactive message, seen through the persisted history (which
    // does not keep the send metadata).
    if (entry.messageId && proactiveIds.has(entry.messageId)) {
      continue
    }
    if (entry.role === aiMessageRoles.enum.user) {
      messages.push({
        id: entry.messageId,
        createdAt: new Date(entry.createdAt ?? 0),
        origin: "customer",
      })
      continue
    }
    if (entry.role === aiMessageRoles.enum.assistant) {
      messages.push({
        id: entry.messageId,
        createdAt: new Date(entry.createdAt ?? 0),
        origin: "outgoing",
      })
    }
  }

  return messages
}

/**
 * The context message that blocks this reply, or `null` when the reply may be
 * sent.
 *
 * The trigger message is the message this job was queued for. Anything the AI
 * context holds that is newer than it means the world moved on while the job
 * was waiting:
 *
 * - a newer customer message — a newer job owns that question, and this
 *   reply would answer it a second time;
 * - a newer outgoing message — the customer was already answered.
 *
 * A message older than the trigger never blocks: the context of every reply
 * carries the whole conversation history, and the customer asking the same
 * thing twice at different times must get an answer both times.
 *
 * `isRetry` gates the outgoing rule, and it has to. A newer outgoing message
 * does NOT mean "this trigger was answered": with a slow provider, the reply to
 * an *older* message lands while the newer job is still waiting, and that
 * reply says nothing about the newer message — blocking on it would leave the
 * customer unanswered. Only a retry can have sent a reply to *this* trigger
 * already, because a job is keyed by its trigger message id
 * (`automated-response-${messageId}`), so there is never a second job for the
 * same message.
 */
export function findBlockingContextMessage(input: {
  triggerMessage: { id: string; createdAt: Date } | null | undefined
  contextMessages: readonly ContextMessage[]
  /** Whether this job is a retry of an attempt that already replied. */
  isRetry?: boolean
}): BlockedReply | null {
  const trigger = input.triggerMessage
  if (!trigger) {
    return null
  }
  const triggerAt = trigger.createdAt.getTime()

  let newerCustomer: ContextMessage | null = null
  let newerOutgoing: ContextMessage | null = null

  for (const message of input.contextMessages) {
    // The trigger is part of its own context.
    if (message.id && message.id === trigger.id) {
      continue
    }
    const createdAt = message.createdAt.getTime()
    if (!Number.isFinite(createdAt) || createdAt <= triggerAt) {
      continue
    }
    if (message.origin === "customer") {
      if (!newerCustomer || createdAt > newerCustomer.createdAt.getTime()) {
        newerCustomer = message
      }
      continue
    }
    if (!newerOutgoing || createdAt > newerOutgoing.createdAt.getTime()) {
      newerOutgoing = message
    }
  }

  if (newerCustomer) {
    return {
      reason: "supersededByNewerCustomerMessage",
      messageId: newerCustomer.id,
      createdAt: newerCustomer.createdAt,
    }
  }
  if (input.isRetry && newerOutgoing) {
    return {
      reason: "alreadyAnswered",
      messageId: newerOutgoing.id,
      createdAt: newerOutgoing.createdAt,
    }
  }
  return null
}
