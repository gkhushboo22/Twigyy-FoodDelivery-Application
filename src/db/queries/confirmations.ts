import type { ClientSession } from "mongoose";
import {
  ConfirmationModel,
  type ConfirmationDoc,
} from "@/db/models/confirmation";

export async function createConfirmation(data: {
  id: string;
  userId: string;
  cartHash: string;
  total: number;
  expiresAt: Date;
}): Promise<ConfirmationDoc> {
  const doc = await ConfirmationModel.create({
    _id: data.id,
    userId: data.userId,
    cartHash: data.cartHash,
    total: data.total,
    expiresAt: data.expiresAt,
    usedAt: null,
    largeOrderPromptedAt: null,
  });
  return doc.toObject();
}

export async function markLargeOrderPrompted(
  confirmationId: string,
  userId: string,
  now: Date,
): Promise<ConfirmationDoc | null> {
  return ConfirmationModel.findOneAndUpdate(
    {
      _id: confirmationId,
      userId,
      usedAt: null,
      expiresAt: { $gt: now },
      largeOrderPromptedAt: null,
    },
    { $set: { largeOrderPromptedAt: now } },
    { returnDocument: "after" },
  ).lean<ConfirmationDoc | null>();
}

export async function findConfirmationByIdAndUserId(
  confirmationId: string,
  userId: string,
  session?: ClientSession,
): Promise<ConfirmationDoc | null> {
  const query = ConfirmationModel.findOne({ _id: confirmationId, userId });
  if (session) {
    query.session(session);
  }
  return query.lean<ConfirmationDoc | null>();
}

export async function claimConfirmationAtomic(
  confirmationId: string,
  userId: string,
  now: Date,
  session: ClientSession,
): Promise<ConfirmationDoc | null> {
  return ConfirmationModel.findOneAndUpdate(
    {
      _id: confirmationId,
      userId,
      usedAt: null,
      expiresAt: { $gt: now },
    },
    { $set: { usedAt: now } },
    { returnDocument: "after", session },
  ).lean<ConfirmationDoc | null>();
}
