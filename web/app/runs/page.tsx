import { desc } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { db } from "@/db";
import { runs } from "@/db/schema";
import { formatAgo, formatCost, formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Runs · Flight Recorder" };

const LIMIT = 100;

export default function RunsPage() {
  return (
    <main className="mx-auto w-full max-w-6xl px-6 py-10">
      <div className="mb-6">
        <Link href="/" className="text-sm text-muted-foreground hover:underline">
          Flight Recorder
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Runs</h1>
        <p className="text-sm text-muted-foreground">Latest {LIMIT} agent runs, newest first.</p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading runs…</p>}>
        <RunsTable />
      </Suspense>
    </main>
  );
}

async function RunsTable() {
  await connection(); // always read fresh rows, never prerender
  const rows = await db.select().from(runs).orderBy(desc(runs.startedAt)).limit(LIMIT);
  const now = new Date();

  if (rows.length === 0) {
    return (
      <p className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
        No runs yet. Send one with the Python SDK, e.g.{" "}
        <code className="font-mono">python demo/run_many.py</code>.
      </p>
    );
  }

  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Run</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Started</TableHead>
            <TableHead className="text-right">Duration</TableHead>
            <TableHead className="text-right">Tokens</TableHead>
            <TableHead className="text-right">Cost</TableHead>
            <TableHead className="text-right">Eval</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((run) => (
            <TableRow key={run.id}>
              <TableCell>
                <Link href={`/runs/${run.id}`} className="font-medium hover:underline">
                  {run.name}
                </Link>
                <div className="font-mono text-xs text-muted-foreground">
                  {run.id.slice(0, 8)}
                </div>
              </TableCell>
              <TableCell>
                <StatusBadge status={run.status} />
              </TableCell>
              <TableCell title={run.startedAt.toISOString()} className="text-muted-foreground">
                {formatAgo(run.startedAt, now)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatDuration(run.startedAt, run.endedAt)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {run.totalTokens.toLocaleString("en-US")}
              </TableCell>
              <TableCell className="text-right tabular-nums">{formatCost(run.costUsd)}</TableCell>
              <TableCell className="text-right">
                <EvalScore score={run.evalScore} reason={run.evalReason} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  if (status === "error") return <Badge variant="destructive">error</Badge>;
  if (status === "success") {
    return (
      <Badge variant="outline" className="border-emerald-600/40 text-emerald-700 dark:text-emerald-400">
        success
      </Badge>
    );
  }
  return <Badge variant="secondary">{status}</Badge>;
}

function EvalScore({ score, reason }: { score: number | null; reason: string | null }) {
  if (score === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span
      title={reason ?? undefined}
      className={cn(
        "font-medium tabular-nums",
        score >= 8 ? "text-emerald-700 dark:text-emerald-400" : score >= 5 ? "text-amber-600" : "text-red-600",
      )}
    >
      {score}/10
    </span>
  );
}
