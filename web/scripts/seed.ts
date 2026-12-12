// Creates the "demo" project and prints its API key once.
// Usage: npm run db:seed
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  // Imported after env is loaded, because db reads DATABASE_URL on import.
  const { eq } = await import("drizzle-orm");
  const { client, db } = await import("../db");
  const { projects } = await import("../db/schema");
  const { generateApiKey, hashApiKey } = await import("../lib/api-key");

  try {
    const existing = await db.select().from(projects).where(eq(projects.name, "demo"));
    if (existing.length > 0) {
      console.log(`Project "demo" already exists (id ${existing[0].id}). No new key created.`);
      return;
    }

    const apiKey = generateApiKey();
    const [project] = await db
      .insert(projects)
      .values({ name: "demo", apiKeyHash: hashApiKey(apiKey) })
      .returning();

    console.log(`Created project "demo" (id ${project.id}).`);
    console.log("API key (shown only once, save it now):");
    console.log(apiKey);
  } finally {
    await client.end(); // otherwise the open connection keeps the script running
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
