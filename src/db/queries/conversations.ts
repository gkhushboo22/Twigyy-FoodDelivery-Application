import mongoose from "mongoose";
import {
  ConversationModel,
  type ConversationDoc,
  type StoredChatMessage,
} from "@/db/models/conversation";
import type { PendingConfirmation } from "@/agent/gate";

export async function createConversationDoc(
  userId: string,
  now: Date,
): Promise<ConversationDoc> {
  const doc = await ConversationModel.create({
    userId,
    messages: [],
    pendingConfirmation: null,
    excludeAllergens: [],
    maxTotal: null,
    lastOrderId: null,
    pendingCancelOrderId: null,
    createdAt: now,
    updatedAt: now,
  });
  return doc.toObject();
}

export async function findConversationByIdAndUserId(
  conversationId: string,
  userId: string,
): Promise<ConversationDoc | null> {
  if (!mongoose.isValidObjectId(conversationId)) {
    return null;
  }
  return ConversationModel.findOne({
    _id: conversationId,
    userId,
  }).lean<ConversationDoc | null>();
}

export async function findLatestConversationByUserId(
  userId: string,
): Promise<ConversationDoc | null> {
  return ConversationModel.findOne({ userId })
    .sort({ updatedAt: -1 })
    .lean<ConversationDoc | null>();
}

export async function updateConversationDoc(params: {
  conversationId: string;
  userId: string;
  messages: StoredChatMessage[];
  pendingConfirmation: PendingConfirmation | null;
  excludeAllergens: string[];
  maxTotal: number | null;
  lastOrderId: string | null;
  pendingCancelOrderId?: string | null;
  now: Date;
}): Promise<ConversationDoc | null> {
  if (!mongoose.isValidObjectId(params.conversationId)) {
    return null;
  }
  return ConversationModel.findOneAndUpdate(
    { _id: params.conversationId, userId: params.userId },
    {
      $set: {
        messages: params.messages,
        pendingConfirmation: params.pendingConfirmation,
        excludeAllergens: params.excludeAllergens,
        maxTotal: params.maxTotal,
        lastOrderId: params.lastOrderId,
        pendingCancelOrderId: params.pendingCancelOrderId ?? null,
        updatedAt: params.now,
      },
    },
    { returnDocument: "after" },
  ).lean<ConversationDoc | null>();
}
