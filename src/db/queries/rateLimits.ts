import { RateLimitModel } from "@/db/models/rateLimit";

export async function incrementRateLimit(
  key: string,
  windowMs: number,
  now: Date,
): Promise<number> {
  const bucket = Math.floor(now.getTime() / windowMs);
  const bucketKey = `${key}:${bucket}`;
  const expiresAt = new Date((bucket + 1) * windowMs + 1000);

  const doc = await RateLimitModel.findOneAndUpdate(
    { key: bucketKey },
    {
      $inc: { count: 1 },
      $setOnInsert: { expiresAt },
    },
    { upsert: true, returnDocument: "after" },
  ).lean<{ count: number }>();

  return doc.count;
}
