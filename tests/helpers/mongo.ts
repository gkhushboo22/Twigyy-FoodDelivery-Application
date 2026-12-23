import { MongoMemoryReplSet } from "mongodb-memory-server";
import { resetEnvCache } from "@/config/env";
import { connectToDatabase, disconnectFromDatabase } from "@/db/client";
import { ApiTokenModel } from "@/db/models/apiToken";
import { CartModel } from "@/db/models/cart";
import { ConfirmationModel } from "@/db/models/confirmation";
import { OrderModel } from "@/db/models/order";
import { ProfileModel } from "@/db/models/profile";
import { RateLimitModel } from "@/db/models/rateLimit";
import { UserModel } from "@/db/models/user";
import { seedDatabase } from "@/db/seed";

let replSet: MongoMemoryReplSet | null = null;

export async function startTestMongo(): Promise<string> {
  const externalUri = process.env.TEST_MONGODB_URI?.trim();
  let uri: string;

  if (externalUri) {
    uri = externalUri;
  } else {
    if (!replSet) {
      replSet = await MongoMemoryReplSet.create({
        replSet: { count: 1, storageEngine: "wiredTiger" },
      });
    }
    uri = replSet.getUri("twiggy_test");
  }

  process.env.MONGODB_URI = uri;
  process.env.SESSION_SECRET =
    process.env.SESSION_SECRET ||
    "test-session-secret-must-be-at-least-32-chars-long";
  process.env.APP_URL = process.env.APP_URL || "http://localhost:3000";
  resetEnvCache();

  await connectToDatabase(uri);
  await seedDatabase({ uriOverride: uri });
  return uri;
}

export async function resetUserCollections(): Promise<void> {
  await Promise.all([
    UserModel.deleteMany({}),
    ProfileModel.deleteMany({}),
    ApiTokenModel.deleteMany({}),
    CartModel.deleteMany({}),
    ConfirmationModel.deleteMany({}),
    OrderModel.deleteMany({}),
    RateLimitModel.deleteMany({}),
  ]);
}

export async function stopTestMongo(): Promise<void> {
  await disconnectFromDatabase();
  if (replSet) {
    await replSet.stop();
    replSet = null;
  }
}
