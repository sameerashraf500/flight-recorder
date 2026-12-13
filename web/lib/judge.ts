// LLM-as-judge: scores a finished run 1-10 with a short reason.
// Provider comes from JUDGE_PROVIDER (only "groq" is implemented so far).
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/db";
import { runs, spans } from "@/db/schema";
import { formatMs } from "@/lib/format";
import { treeOrder } from "@/lib/trace";

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = "openai/gpt-oss-120b";
const MAX_FIELD_CHARS = 800; // per span input/output in the prompt
const MAX_TRACE_CHARS = 12_000;

const SYSTEM_PROMPT = `You evaluate one run of an AI agent from its trace.
Judge how well the run accomplished the task given in the first step's input:
- Is the final output correct, complete and supported by the tool results?
- Did any step fail, and did the run recover?
Scale: 1-3 failed or wrong, 4-6 partly done, 7-8 good with small issues, 9-10 excellent.
Reply with JSON only: {"score": <integer 1-10>, "reason": "<one or two sentences>"}`;

const verdictSchema = z.object({
  score: z.coerce.number().transform((n) => Math.min(10, Math.max(1, Math.round(n)))),
  reason: z.string().min(1).max(1000),
});
type Verdict = z.infer<typeof verdictSchema>;

/** Judges the given runs that are finished and not scored yet, one at a time. Never throws. */
export async function judgeRuns(runIds: string[]): Promise<void> {
  const provider = process.env.JUDGE_PROVIDER || "groq";
  if (provider !== "groq") {
    console.error(`judge: JUDGE_PROVIDER "${provider}" is not implemented yet (use "groq")`);
    return;
  }
  if (!process.env.GROQ_API_KEY) {
    console.warn("judge: GROQ_API_KEY is not set, skipping evals");
    return;
  }
  if (runIds.length === 0) return;

  const pending = await db
    .select()
    .from(runs)
    .where(and(inArray(runs.id, runIds), ne(runs.status, "running"), isNull(runs.evalScore)));

  for (const run of pending) {
    try {
      const runSpans = await db
        .select()
        .from(spans)
        .where(eq(spans.runId, run.id))
        .orderBy(asc(spans.startedAt));
      const verdict = await askGroq(describeRun(run, runSpans));
      await db
        .update(runs)
        .set({ evalScore: verdict.score, evalReason: verdict.reason })
        .where(eq(runs.id, run.id));
    } catch (err) {
      console.error(`judge: could not score run ${run.id}:`, err);
    }
  }
}

type Run = typeof runs.$inferSelect;
type Span = typeof spans.$inferSelect;

/** Plain-text trace for the prompt: one block per span, indented like the tree. */
function describeRun(run: Run, runSpans: Span[]): string {
  const lines = [
    `Run "${run.name}", status ${run.status}, ${runSpans.length} spans.`,
    "",
  ];
  for (const { span, depth } of treeOrder(runSpans)) {
    const pad = "  ".repeat(depth);
    const took = span.endedAt ? formatMs(span.endedAt.getTime() - span.startedAt.getTime()) : "not finished";
    lines.push(`${pad}- [${span.kind}] ${span.name} (${took})`);
    if (span.input != null) lines.push(`${pad}  input: ${clip(span.input)}`);
    if (span.output != null) lines.push(`${pad}  output: ${clip(span.output)}`);
    if (span.error) lines.push(`${pad}  error: ${clip(span.error)}`);
  }
  const text = lines.join("\n");
  return text.length > MAX_TRACE_CHARS ? text.slice(0, MAX_TRACE_CHARS) + "\n[trace cut]" : text;
}

function clip(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > MAX_FIELD_CHARS ? text.slice(0, MAX_FIELD_CHARS) + "…" : text;
}

async function askGroq(trace: string): Promise<Verdict> {
  // Groq's free tier has low per-minute limits: on 429, wait as told and retry.
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        reasoning_effort: "low",
        max_completion_tokens: 1024,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: trace },
        ],
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (res.status === 429 && attempt < 4) {
      const wait = Number(res.headers.get("retry-after")) || 10;
      await new Promise((r) => setTimeout(r, Math.min(wait, 60) * 1000));
      continue;
    }
    if (!res.ok) throw new Error(`Groq HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);

    const data = await res.json();
    const content: string = data.choices?.[0]?.message?.content ?? "";
    return verdictSchema.parse(JSON.parse(content));
  }
}
