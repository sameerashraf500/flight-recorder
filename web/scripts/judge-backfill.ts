// Scores every finished run that has no eval yet (e.g. runs sent before the judge existed).
// Usage: npm run eval:backfill
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  // Imported after env is loaded, because db reads DATABASE_URL on import.
  const { and, isNull, ne } = await import("drizzle-orm");
  const { client, db } = await import("../db");
  const { runs } = await import("../db/schema");
  const { judgeRuns } = await import("../lib/judge");

  try {
    const pending = await db
      .select({ id: runs.id })
      .from(runs)
      .where(and(isNull(runs.evalScore), ne(runs.status, "running")));
    console.log(`Scoring ${pending.length} runs...`);
    await judgeRuns(pending.map((r) => r.id));

    const left = await db
      .select({ id: runs.id })
      .from(runs)
      .where(and(isNull(runs.evalScore), ne(runs.status, "running")));
    console.log(`Done. ${pending.length - left.length} scored, ${left.length} still without a score.`);
  } finally {
    await client.end();
  }
}

main();
