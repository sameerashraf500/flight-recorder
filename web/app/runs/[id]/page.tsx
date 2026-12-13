import { asc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { EvalScore, StatusBadge } from "@/components/run-badges";
import { db } from "@/db";
import { runs, spans } from "@/db/schema";
import { formatCost, formatDuration } from "@/lib/format";

import { Waterfall, type SpanRow } from "./waterfall";

export const metadata: Metadata = { title: "Run · Flight Recorder" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function RunPage({ params }: PageProps<"/runs/[id]">) {
  return (
    <main className="mx-auto w-full max-w-6xl px-6 py-10">
      <Link href="/runs" className="text-sm text-muted-foreground hover:underline">
        ← All runs
      </Link>
      <Suspense fallback={<p className="mt-4 text-sm text-muted-foreground">Loading run…</p>}>
        <RunDetail params={params} />
      </Suspense>
    </main>
  );
}

async function RunDetail({ params }: { params: PageProps<"/runs/[id]">["params"] }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const [run] = await db.select().from(runs).where(eq(runs.id, id));
  if (!run) notFound();
  const rows = await db.select().from(spans).where(eq(spans.runId, id)).orderBy(asc(spans.startedAt));

  // Timeline length: the run's end, or the latest span time while it is still running.
  const start = run.startedAt.getTime();
  const end = Math.max(
    run.endedAt?.getTime() ?? 0,
    ...rows.map((s) => (s.endedAt ?? s.startedAt).getTime()),
  );
  const totalMs = Math.max(end - start, 1);

  return (
    <>
      <div className="mt-4 mb-6 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{run.name}</h1>
        <StatusBadge status={run.status} />
        <span className="font-mono text-xs text-muted-foreground">{run.id}</span>
      </div>

      <dl className="mb-6 grid grid-cols-2 gap-4 rounded-lg border p-4 text-sm sm:grid-cols-5">
        <Fact label="Started" value={run.startedAt.toISOString().replace("T", " ").slice(0, 19) + " UTC"} />
        <Fact label="Duration" value={formatDuration(run.startedAt, run.endedAt)} />
        <Fact label="Tokens" value={run.totalTokens.toLocaleString("en-US")} />
        <Fact label="Cost" value={formatCost(run.costUsd)} />
        <div>
          <dt className="text-muted-foreground">Eval</dt>
          <dd className="mt-1">
            <EvalScore score={run.evalScore} reason={run.evalReason} />
          </dd>
        </div>
        {run.evalReason && (
          <p className="col-span-full text-muted-foreground">{run.evalReason}</p>
        )}
      </dl>

      <h2 className="mb-2 text-lg font-semibold">Trace ({rows.length} spans)</h2>
      {rows.length === 0 ? (
        <p className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
          This run has no spans yet.
        </p>
      ) : (
        <Waterfall spans={toRows(rows, start)} totalMs={totalMs} />
      )}
    </>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-medium tabular-nums">{value}</dd>
    </div>
  );
}

type Span = typeof spans.$inferSelect;

// Depth-first order (parent, then its children by start time), so the list reads like a tree.
// A span whose parent is missing is shown as a root.
function toRows(all: Span[], runStart: number): SpanRow[] {
  const ids = new Set(all.map((s) => s.id));
  const children = new Map<string | null, Span[]>();
  for (const s of all) {
    const key = s.parentId && ids.has(s.parentId) ? s.parentId : null;
    children.set(key, [...(children.get(key) ?? []), s]);
  }

  const out: SpanRow[] = [];
  const visit = (parent: string | null, depth: number) => {
    for (const s of children.get(parent) ?? []) {
      out.push({
        id: s.id,
        kind: s.kind,
        name: s.name,
        depth,
        offsetMs: s.startedAt.getTime() - runStart,
        durationMs: s.endedAt ? s.endedAt.getTime() - s.startedAt.getTime() : null,
        tokensIn: s.tokensIn,
        tokensOut: s.tokensOut,
        costUsd: s.costUsd,
        error: s.error,
        input: s.input,
        output: s.output,
      });
      visit(s.id, depth + 1);
    }
  };
  visit(null, 0);
  return out;
}
