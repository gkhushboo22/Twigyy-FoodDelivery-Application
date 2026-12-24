import type { PendingConfirmation } from "@/agent/gate";
import type {
  ConversationDoc,
  StoredChatMessage,
  StoredToolTrace,
} from "@/db/models/conversation";
import {
  createConversationDoc,
  deleteConversationByIdAndUserId,
  findConversationByIdAndUserId,
  findLatestConversationByUserId,
  listConversationsByUserId,
  updateConversationDoc,
} from "@/db/queries/conversations";
import { AppError } from "@/domain/errors";
import type { Diet } from "@/domain/types";

export const MAX_HISTORY_MESSAGES = 12;

export interface ConversationSummary {
  id: string;
  title: string;
  messageCount: number;
  updatedAt: string;
  hasOrder: boolean;
}

function deriveConversationTitle(messages: readonly StoredChatMessage[]): string {
  const firstUser = messages.find((m) => m.role === "user");
  const raw = firstUser?.content.replaceAll(/\s+/g, " ").trim() ?? "";
  if (!raw) return "New chat";
  return raw.length > 48 ? `${raw.slice(0, 45).trimEnd()}...` : raw;
}

export interface ConversationState {
  id: string;
  userId: string;
  messages: StoredChatMessage[];
  pendingConfirmation: PendingConfirmation | null;
  excludeAllergens: string[];
  maxTotal: number | null;
  lastOrderId: string | null;
  pendingCancelOrderId: string | null;
  dietOverride: Diet | null;
}

function toState(doc: ConversationDoc): ConversationState {
  return {
    id: doc._id.toString(),
    userId: doc.userId,
    messages: doc.messages.map((m) => ({
      role: m.role,
      content: m.content,
      ...(m.toolCalls ? { toolCalls: m.toolCalls } : {}),
      createdAt: m.createdAt,
    })),
    pendingConfirmation: doc.pendingConfirmation ?? null,
    excludeAllergens: [...doc.excludeAllergens],
    maxTotal: doc.maxTotal ?? null,
    lastOrderId: doc.lastOrderId ?? null,
    pendingCancelOrderId: doc.pendingCancelOrderId ?? null,
    dietOverride: doc.dietOverride ?? null,
  };
}

export function trimHistoryForModel(
  messages: readonly StoredChatMessage[],
  limit = MAX_HISTORY_MESSAGES,
): Array<{ role: "user" | "assistant"; content: string }> {
  const slice = messages.slice(-limit);
  return slice.map((m) => ({
    role: m.role,
    content: m.content,
  }));
}

export async function loadOrCreateConversation(params: {
  userId: string;
  conversationId?: string | null;
  now: Date;
}): Promise<ConversationState> {
  if (params.conversationId) {
    const existing = await findConversationByIdAndUserId(
      params.conversationId,
      params.userId,
    );
    if (!existing) {
      throw new AppError("NOT_FOUND", "Conversation not found.");
    }
    return toState(existing);
  }

  const created = await createConversationDoc(params.userId, params.now);
  return toState(created);
}

export async function getLatestConversationForUser(
  userId: string,
): Promise<ConversationState | null> {
  const doc = await findLatestConversationByUserId(userId);
  return doc ? toState(doc) : null;
}

export async function getConversationForUser(
  userId: string,
  conversationId: string,
): Promise<ConversationState> {
  const doc = await findConversationByIdAndUserId(conversationId, userId);
  if (!doc) {
    throw new AppError("NOT_FOUND", "Conversation not found.");
  }
  return toState(doc);
}

export async function listConversationsForUser(
  userId: string,
  limit = 30,
): Promise<ConversationSummary[]> {
  const docs = await listConversationsByUserId(userId, limit);
  return docs.map((doc) => ({
    id: doc._id.toString(),
    title: deriveConversationTitle(doc.messages),
    messageCount: doc.messages.length,
    updatedAt: doc.updatedAt.toISOString(),
    hasOrder: Boolean(doc.lastOrderId),
  }));
}

export async function deleteConversationForUser(
  userId: string,
  conversationId: string,
): Promise<void> {
  const deleted = await deleteConversationByIdAndUserId(conversationId, userId);
  if (!deleted) {
    throw new AppError("NOT_FOUND", "Conversation not found.");
  }
}

export async function saveConversationTurn(params: {
  state: ConversationState;
  userText: string;
  assistantText: string;
  toolCalls: StoredToolTrace[];
  pendingConfirmation: PendingConfirmation | null;
  excludeAllergens: string[];
  maxTotal: number | null;
  lastOrderId: string | null;
  pendingCancelOrderId?: string | null;
  dietOverride?: Diet | null;
  now: Date;
}): Promise<ConversationState> {
  const nextMessages: StoredChatMessage[] = [
    ...params.state.messages,
    {
      role: "user",
      content: params.userText,
      createdAt: params.now,
    },
    {
      role: "assistant",
      content: params.assistantText,
      ...(params.toolCalls.length > 0 ? { toolCalls: params.toolCalls } : {}),
      createdAt: params.now,
    },
  ];

  // Keep persisted conversation bounded while preserving multi-turn UX.
  const boundedMessages = nextMessages.slice(-40);

  const updated = await updateConversationDoc({
    conversationId: params.state.id,
    userId: params.state.userId,
    messages: boundedMessages,
    pendingConfirmation: params.pendingConfirmation,
    excludeAllergens: params.excludeAllergens,
    maxTotal: params.maxTotal,
    lastOrderId: params.lastOrderId,
    pendingCancelOrderId: params.pendingCancelOrderId ?? null,
    dietOverride: params.dietOverride ?? null,
    now: params.now,
  });

  if (!updated) {
    throw new AppError("NOT_FOUND", "Conversation not found.");
  }
  return toState(updated);
}
