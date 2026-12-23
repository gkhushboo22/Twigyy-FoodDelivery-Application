import { ApiTokenModel, type ApiTokenDoc } from "@/db/models/apiToken";

export async function createApiToken(data: {
  userId: string;
  tokenHash: string;
  label: string;
}): Promise<ApiTokenDoc> {
  const doc = await ApiTokenModel.create({
    userId: data.userId,
    tokenHash: data.tokenHash,
    label: data.label,
    createdAt: new Date(),
    revokedAt: null,
  });
  return doc.toObject();
}

export async function findActiveApiTokenByHash(
  tokenHash: string,
): Promise<ApiTokenDoc | null> {
  return ApiTokenModel.findOne({
    tokenHash,
    revokedAt: null,
  }).lean<ApiTokenDoc | null>();
}

export async function listApiTokensByUserId(
  userId: string,
): Promise<ApiTokenDoc[]> {
  return ApiTokenModel.find({ userId })
    .sort({ createdAt: -1 })
    .lean<ApiTokenDoc[]>();
}

export async function revokeApiToken(
  userId: string,
  tokenId: string,
  now: Date,
): Promise<ApiTokenDoc | null> {
  return ApiTokenModel.findOneAndUpdate(
    { _id: tokenId, userId, revokedAt: null },
    { $set: { revokedAt: now } },
    { returnDocument: "after" },
  ).lean<ApiTokenDoc | null>();
}
