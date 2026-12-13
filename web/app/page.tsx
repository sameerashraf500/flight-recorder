import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
      <Badge variant="secondary">Open source</Badge>
      <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
        Flight Recorder
      </h1>
      <p className="max-w-xl text-lg text-muted-foreground">
        See every step, cost and error of your AI agents, and score each run
        automatically.
      </p>
      <Link href="/runs" className={buttonVariants()}>
        View runs
      </Link>
    </main>
  );
}
