import { MongoMemoryReplSet } from "mongodb-memory-server";
import { resetEnvCache } from "@/config/env";
import { loadEnvFiles } from "@/config/loadEnv";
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
let lastConfiguredTestUri: string | null = null;

function getDbNameFromUri(uri: string): string {
  try {
    return new URL(uri).pathname.replace(/^\/+/, "").trim();
  } catch {
    return "";
  }
}

function assertDedicatedTestDb(
  testUri: string,
  primaryUri: string | undefined,
): void {
  const testDb = getDbNameFromUri(testUri);
  if (!testDb || testDb === "test" || !testDb.toLowerCase().includes("test")) {
    throw new Error(
      `Refusing to run destructive tests against database "${testDb || "(default)"}". Set TEST_MONGODB_URI to a dedicated test database (for example, /twiggy_test).`,
    );
  }

  if (primaryUri && primaryUri !== lastConfiguredTestUri) {
    const primaryDb = getDbNameFromUri(primaryUri) || "test";
    if (testDb === primaryDb) {
      throw new Error(
        `Refusing to run tests: TEST_MONGODB_URI points to the same database ("${testDb}") as MONGODB_URI.`,
      );
    }
  }
}

export async function startTestMongo(): Promise<string> {
  const originalPrimaryUri = process.env.MONGODB_URI;
  loadEnvFiles();
  const primaryUriAfterLoad = process.env.MONGODB_URI ?? originalPrimaryUri;

  const externalUri = process.env.TEST_MONGODB_URI?.trim();
  let uri: string;

  if (externalUri) {
    assertDedicatedTestDb(externalUri, primaryUriAfterLoad);
    uri = externalUri;
  } else {
    try {
      if (!replSet) {
        replSet = await MongoMemoryReplSet.create({
          replSet: { count: 1, storageEngine: "wiredTiger" },
        });
      }
      uri = replSet.getUri("twiggy_test");
    } catch (error: unknown) {
      const code =
        error && typeof error === "object" && "code" in error
          ? String((error as { code?: unknown }).code)
          : "";
      const detail =
        code === "UNKNOWN"
          ? "Windows Application Control or OS policy blocked mongod.exe."
          : error instanceof Error
            ? error.message
            : String(error);
      throw new Error(
        `MongoMemoryReplSet could not start (${detail}). Set TEST_MONGODB_URI in .env.local (or your shell) to a dedicated test database such as .../twiggy_test, then re-run npm test.`,
      );
    }
  }

  lastConfiguredTestUri = uri;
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
