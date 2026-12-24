import mongoose, { Schema, type Model } from "mongoose";

export interface ConfirmationDoc {
  _id: string;
  userId: string;
  cartHash: string;
  total: number;
  expiresAt: Date;
  usedAt: Date | null;
  largeOrderPromptedAt: Date | null;
}

const confirmationSchema = new Schema<ConfirmationDoc>(
  {
    _id: { type: String, required: true },
    userId: { type: String, required: true, index: true },
    cartHash: { type: String, required: true },
    total: { type: Number, required: true, min: 1 },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
    largeOrderPromptedAt: { type: Date, default: null },
  },
  { collection: "confirmations", versionKey: false, _id: false },
);

export const ConfirmationModel: Model<ConfirmationDoc> =
  (mongoose.models.Confirmation as Model<ConfirmationDoc> | undefined) ??
  mongoose.model<ConfirmationDoc>("Confirmation", confirmationSchema);
