"use client";

import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { formatCost, formatMs } from "@/lib/format";
import { cn } from "@/lib/utils";

export type SpanRow = {
  id: string;
  kind: "llm" | "tool" | "step";
  name: string;
  depth: number;
  offsetMs: number; // start, relative to the run start
  durationMs: number | null; // null while the span is still open
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  error: string | null;
  input: unknown;
  output: unknown;
};

const BAR_COLOR = { llm: "bg-violet-500", tool: "bg-sky-500", step: "bg-zinc-400" } as const;

export function Waterfall({ spans, totalMs }: { spans: SpanRow[]; totalMs: number }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = spans.find((s) => s.id === selectedId) ?? null;
  const pct = (ms: number) => `${Math.min(100, Math.max(0, (ms / totalMs) * 100))}%`;

  return (
    <div className="rounded-lg border">
      <div className="flex border-b px-3 py-2 text-xs text-muted-foreground">
        <div className="w-2/5 shrink-0">Span</div>
        <div className="relative flex-1">
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <span
              key={f}
              className="absolute -translate-x-1/2 whitespace-nowrap tabular-nums first:translate-x-0 last:-translate-x-full"
              style={{ left: `${f * 100}%` }}
            >
              {formatMs(f * totalMs)}
            </span>
          ))}
        </div>
        <div className="w-20 shrink-0" />
      </div>

      {spans.map((s) => (
        <button
          key={s.id}
          type="button"
          onClick={() => setSelectedId(s.id)}
          className={cn(
            "flex w-full items-center px-3 py-2 text-left text-sm hover:bg-muted/50",
            s.id === selectedId && "bg-muted",
          )}
        >
          <div className="flex w-2/5 shrink-0 items-center gap-2 pr-3" style={{ paddingLeft: s.depth * 16 }}>
            <KindBadge kind={s.kind} />
            <span className={cn("truncate", s.error && "text-red-600")}>{s.name}</span>
          </div>
          <div className="relative h-5 flex-1">
            <div
              className={cn(
                "absolute top-1 h-3 min-w-0.5 rounded-sm",
                s.error ? "bg-red-500" : BAR_COLOR[s.kind],
                s.durationMs === null && "opacity-50",
              )}
              style={{
                left: pct(s.offsetMs),
                width: pct(s.durationMs ?? totalMs - s.offsetMs),
              }}
            />
          </div>
          <div className="w-20 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
            {s.durationMs === null ? "open" : formatMs(s.durationMs)}
          </div>
        </button>
      ))}

      <Sheet open={selected !== null} onOpenChange={(open) => !open && setSelectedId(null)}>
        <SheetContent className="w-full overflow-y-auto data-[side=right]:sm:max-w-xl">
          {selected && <SpanDetail span={selected} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function KindBadge({ kind }: { kind: SpanRow["kind"] }) {
  return (
    <Badge variant="outline" className="w-10 shrink-0 justify-center font-mono text-[10px] uppercase">
      {kind}
    </Badge>
  );
}

function SpanDetail({ span }: { span: SpanRow }) {
  return (
    <>
      <SheetHeader>
        <SheetTitle className="flex items-center gap-2">
          <KindBadge kind={span.kind} />
          {span.name}
        </SheetTitle>
        <SheetDescription className="font-mono text-xs">{span.id}</SheetDescription>
      </SheetHeader>

      <div className="flex flex-col gap-5 px-4 pb-6">
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <Fact label="Starts at" value={`+${formatMs(span.offsetMs)}`} />
          <Fact label="Duration" value={span.durationMs === null ? "still open" : formatMs(span.durationMs)} />
          {span.kind === "llm" && (
            <>
              <Fact label="Tokens in / out" value={`${span.tokensIn} / ${span.tokensOut}`} />
              <Fact label="Cost" value={formatCost(span.costUsd)} />
            </>
          )}
        </dl>

        {span.error && (
          <section>
            <h3 className="mb-1 text-sm font-medium text-red-600">Error</h3>
            <pre className="rounded-md border border-red-500/30 bg-red-500/5 p-3 text-xs whitespace-pre-wrap text-red-700 dark:text-red-400">
              {span.error}
            </pre>
          </section>
        )}
        <Json label="Input" value={span.input} />
        <Json label="Output" value={span.output} />
      </div>
    </>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}

function Json({ label, value }: { label: string; value: unknown }) {
  return (
    <section>
      <h3 className="mb-1 text-sm font-medium">{label}</h3>
      {value === null || value === undefined ? (
        <p className="text-sm text-muted-foreground">—</p>
      ) : (
        <pre className="max-h-80 overflow-auto rounded-md bg-muted p-3 font-mono text-xs whitespace-pre-wrap break-words">
          {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
        </pre>
      )}
    </section>
  );
}
