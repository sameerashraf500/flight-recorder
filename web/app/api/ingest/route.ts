import { and, eq, inArray, sql } from "drizzle-orm";
import { after } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { projects, runs, spans } from "@/db/schema";
import { hashApiKey } from "@/lib/api-key";
import { judgeRuns } from "@/lib/judge";
import { computeCostUsd } from "@/lib/pricing";

const MAX_BODY_BYTES = 1_000_000; // 1 MB
const MAX_RUNS = 500;
const MAX_SPANS = 2000;

const timestamp = z.iso.datetime({ offset: true }).transform((s) => new Date(s));

const runSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(200),
  status: z.enum(["running", "success", "error"]),
  started_at: timestamp,
  ended_at: timestamp.nullish(),
});

const spanSchema = z.object({
  id: z.uuid(),
  run_id: z.uuid(),
  parent_id: z.uuid().nullish(),
  kind: z.enum(["llm", "tool", "step"]),
  name: z.string().min(1).max(200),
  model: z.string().max(100).nullish(), // used only to compute cost
  input: z.unknown().optional(),
  output: z.unknown().optional(),
  tokens_in: z.int().nonnegative().default(0),
  tokens_out: z.int().nonnegative().default(0),
  error: z.string().max(10_000).nullish(),
  started_at: timestamp,
  ended_at: timestamp.nullish(),
});

const bodySchema = z
  .object({
    runs: z.array(runSchema).max(MAX_RUNS).default([]),
    spans: z.array(spanSchema).max(MAX_SPANS).default([]),
  })
  .refine((b) => b.runs.length + b.spans.length > 0, "Send at least one run or span");

class BadRequest extends Error {}

function error(status: number, message: string, details?: unknown) {
  return Response.json({ error: message, ...(details ? { details } : {}) }, { status });
}

// The SDK may send a run's start and end in the same batch. Postgres cannot
// upsert the same id twice in one statement, so merge them: later values win,
// but a missing field does not erase an earlier one.
function mergeById<T extends { id: string }>(items: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of items) {
    const prev = byId.get(item.id);
    if (!prev) {
      byId.set(item.id, item);
      continue;
    }
    const merged = { ...prev };
    for (const [key, value] of Object.entries(item)) {
      if (value !== undefined && value !== null) (merged as Record<string, unknown>)[key] = value;
    }
    byId.set(item.id, merged);
  }
  return [...byId.values()];
}

export async function POST(req: Request) {
  // 1. Auth
  const auth = req.headers.get("authorization") ?? "";
  const match = auth.match(/^Bearer\s+(\S+)$/i);
  if (!match) return error(401, 'Missing header "Authorization: Bearer <api key>"');
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.apiKeyHash, hashApiKey(match[1])));
  if (!project) return error(401, "Invalid API key");

  // 2. Size limit and JSON
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return error(413, `Body too large (max ${MAX_BODY_BYTES} bytes)`);
  }
  const text = await req.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) {
    return error(413, `Body too large (max ${MAX_BODY_BYTES} bytes)`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return error(400, "Body is not valid JSON");
  }

  // 3. Validate
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    const details = parsed.error.issues.slice(0, 20).map((i) => ({
      path: i.path.join("."),
      message: i.message,
    }));
    return error(400, "Invalid body", details);
  }
  const batchRuns = mergeById(parsed.data.runs);
  const batchSpans = mergeById(parsed.data.spans);

  // 4. Save
  try {
    await db.transaction(async (tx) => {
      if (batchRuns.length > 0) {
        await tx
          .insert(runs)
          .values(
            batchRuns.map((r) => ({
              id: r.id,
              projectId: project.id,
              name: r.name,
              status: r.status,
              startedAt: r.started_at,
              endedAt: r.ended_at ?? null,
            })),
          )
          .onConflictDoUpdate({
            target: runs.id,
            set: {
              name: sql`excluded.name`,
              status: sql`excluded.status`,
              startedAt: sql`excluded.started_at`,
              endedAt: sql`coalesce(excluded.ended_at, "runs"."ended_at")`,
            },
            // Never touch a run that belongs to another project.
            setWhere: eq(runs.projectId, project.id),
          });
      }

      // Every referenced run must exist and belong to this project.
      const runIds = [...new Set([...batchRuns.map((r) => r.id), ...batchSpans.map((s) => s.run_id)])];
      const owned = await tx
        .select({ id: runs.id })
        .from(runs)
        .where(and(inArray(runs.id, runIds), eq(runs.projectId, project.id)));
      const ownedIds = new Set(owned.map((r) => r.id));
      const unknown = runIds.filter((id) => !ownedIds.has(id));
      if (unknown.length > 0) {
        throw new BadRequest(`Unknown run ids (send the run first): ${unknown.slice(0, 10).join(", ")}`);
      }

      if (batchSpans.length > 0) {
        await tx
          .insert(spans)
          .values(
            batchSpans.map((s) => ({
              id: s.id,
              runId: s.run_id,
              parentId: s.parent_id ?? null,
              kind: s.kind,
              name: s.name,
              input: s.input ?? null,
              output: s.output ?? null,
              tokensIn: s.tokens_in,
              tokensOut: s.tokens_out,
              costUsd: computeCostUsd(s.model ?? undefined, s.tokens_in, s.tokens_out),
              error: s.error ?? null,
              startedAt: s.started_at,
              endedAt: s.ended_at ?? null,
            })),
          )
          .onConflictDoUpdate({
            target: spans.id,
            set: {
              parentId: sql`excluded.parent_id`,
              kind: sql`excluded.kind`,
              name: sql`excluded.name`,
              input: sql`excluded.input`,
              output: sql`excluded.output`,
              tokensIn: sql`excluded.tokens_in`,
              tokensOut: sql`excluded.tokens_out`,
              costUsd: sql`excluded.cost_usd`,
              error: sql`excluded.error`,
              startedAt: sql`excluded.started_at`,
              endedAt: sql`excluded.ended_at`,
            },
            // A span cannot be moved to another run.
            setWhere: sql`"spans"."run_id" = excluded.run_id`,
          });

        // Roll up tokens and cost onto the runs these spans belong to.
        const touched = [...new Set(batchSpans.map((s) => s.run_id))];
        await tx
          .update(runs)
          .set({
            totalTokens: sql`(select coalesce(sum(s.tokens_in + s.tokens_out), 0)::int from spans s where s.run_id = "runs"."id")`,
            costUsd: sql`(select coalesce(sum(s.cost_usd), 0) from spans s where s.run_id = "runs"."id")`,
          })
          .where(inArray(runs.id, touched));
      }
    });
  } catch (err) {
    if (err instanceof BadRequest) return error(400, err.message);
    console.error("ingest failed", err);
    return error(500, "Could not save the batch");
  }

  // Score finished runs with the LLM judge after the response is sent, so the SDK never waits.
  const finished = batchRuns.filter((r) => r.status !== "running").map((r) => r.id);
  if (finished.length > 0) after(() => judgeRuns(finished));

  return Response.json({ ok: true, runs: batchRuns.length, spans: batchSpans.length });
}
