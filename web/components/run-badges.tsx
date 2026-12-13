import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export function StatusBadge({ status }: { status: string }) {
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

export function EvalScore({ score, reason }: { score: number | null; reason: string | null }) {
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
