import mongoose, { Schema, type Model, type Types } from "mongoose";
import type { PendingConfirmation } from "@/agent/gate";
import type { Diet } from "@/domain/types";

export interface StoredToolTrace {
  toolName: string;
  input: Record<string, unknown>;
  summary: string;
  isError: boolean;
}

export interface StoredChatMessage {
  role: "user" | "assistant";
  content: string;
  toolCalls?: StoredToolTrace[];
  createdAt: Date;
}

export interface ConversationDoc {
  _id: Types.ObjectId;
  userId: string;
  messages: StoredChatMessage[];
  pendingConfirmation: PendingConfirmation | null;
  excludeAllergens: string[];
  maxTotal: number | null;
  lastOrderId: string | null;
  pendingCancelOrderId?: string | null;
  dietOverride?: Diet | null;
  createdAt: Date;
  updatedAt: Date;
}

const storedToolTraceSchema = new Schema<StoredToolTrace>(
  {
    toolName: { type: String, required: true },
    input: { type: Schema.Types.Mixed, required: true, default: {} },
    summary: { type: String, required: true },
    isError: { type: Boolean, required: true, default: false },
  },
  { _id: false },
);

const storedChatMessageSchema = new Schema<StoredChatMessage>(
  {
    role: { type: String, required: true, enum: ["user", "assistant"] },
    content: { type: String, required: true },
    toolCalls: { type: [storedToolTraceSchema], default: undefined },
    createdAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: false },
);

const pendingConfirmationSchema = new Schema<PendingConfirmation>(
  {
    confirmationId: { type: String, required: true },
    total: { type: Number, required: true },
    restaurantId: { type: String, required: true },
    restaurantName: { type: String, required: true },
    address: { type: String, required: true },
    etaMinutes: { type: Number, required: true },
    items: {
      type: [
        new Schema(
          {
            dishId: { type: String, required: true },
            name: { type: String, required: true },
            unitPrice: { type: Number, required: true },
            quantity: { type: Number, required: true },
            lineTotal: { type: Number, required: true },
          },
          { _id: false },
        ),
      ],
      required: true,
    },
    warnings: { type: [String], required: true, default: [] },
    requiresLargeOrderConfirmation: { type: Boolean, required: true },
    largeOrderSecondPromptShown: { type: Boolean, required: true, default: false },
    createdAt: { type: String, required: true },
    expiresAt: { type: String, required: true },
  },
  { _id: false },
);

const conversationSchema = new Schema<ConversationDoc>(
  {
    userId: { type: String, required: true, index: true },
    messages: { type: [storedChatMessageSchema], required: true, default: [] },
    pendingConfirmation: {
      type: pendingConfirmationSchema,
      default: null,
    },
    excludeAllergens: { type: [String], required: true, default: [] },
    maxTotal: { type: Number, default: null },
    lastOrderId: { type: String, default: null },
    pendingCancelOrderId: { type: String, default: null },
    dietOverride: {
      type: String,
      enum: ["veg", "jain", "eggetarian", "nonveg"],
      default: null,
    },
    createdAt: { type: Date, required: true, default: () => new Date() },
    updatedAt: { type: Date, required: true, default: () => new Date() },
  },
  { collection: "conversations", versionKey: false },
);

conversationSchema.index({ userId: 1, updatedAt: -1 });

export const ConversationModel: Model<ConversationDoc> =
  (mongoose.models.Conversation as Model<ConversationDoc> | undefined) ??
  mongoose.model<ConversationDoc>("Conversation", conversationSchema);
