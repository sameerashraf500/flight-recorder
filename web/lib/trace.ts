type TreeSpan = { id: string; parentId: string | null };

/**
 * Depth-first order (parent, then its children in the given order), so a trace
 * reads like a call stack. A span whose parent is missing is treated as a root.
 * Pass spans sorted by start time.
 */
export function treeOrder<T extends TreeSpan>(all: T[]): { span: T; depth: number }[] {
  const ids = new Set(all.map((s) => s.id));
  const children = new Map<string | null, T[]>();
  for (const s of all) {
    const key = s.parentId && ids.has(s.parentId) ? s.parentId : null;
    children.set(key, [...(children.get(key) ?? []), s]);
  }

  const out: { span: T; depth: number }[] = [];
  const visit = (parent: string | null, depth: number) => {
    for (const span of children.get(parent) ?? []) {
      out.push({ span, depth });
      visit(span.id, depth + 1);
    }
  };
  visit(null, 0);
  return out;
}
