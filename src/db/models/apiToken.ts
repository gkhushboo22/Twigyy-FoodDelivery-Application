import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface ApiTokenDoc {
  _id: Types.ObjectId;
  userId: string;
  tokenHash: string;
  label: string;
  createdAt: Date;
  revokedAt: Date | null;
}

const apiTokenSchema = new Schema<ApiTokenDoc>(
  {
    userId: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    label: { type: String, required: true, default: "default" },
    createdAt: { type: Date, required: true, default: () => new Date() },
    revokedAt: { type: Date, default: null },
  },
  { collection: "apiTokens", versionKey: false },
);

export const ApiTokenModel: Model<ApiTokenDoc> =
  (mongoose.models.ApiToken as Model<ApiTokenDoc> | undefined) ??
  mongoose.model<ApiTokenDoc>("ApiToken", apiTokenSchema);
