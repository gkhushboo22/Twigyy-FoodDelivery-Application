import { loadEnvFiles } from "@/config/loadEnv";

loadEnvFiles();

import { disconnectFromDatabase } from "@/db/client";
import { seedDatabase } from "@/db/seed";

async function main(): Promise<void> {
  const result = await seedDatabase();
  console.log(
    `Seed complete: ${result.restaurants} restaurants, ${result.dishes} dishes, ${result.demoUsers} demo users.`,
  );
  await disconnectFromDatabase();
}

main().catch(async (error: unknown) => {
  console.error("Seed failed:", error instanceof Error ? error.message : error);
  await disconnectFromDatabase();
  process.exit(1);
});
