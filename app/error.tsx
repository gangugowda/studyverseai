"use client";

import Link from "next/link";
import { AlertCircle, Home, RotateCcw } from "lucide-react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="card max-w-md p-6 text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-rose-500/15 text-rose-300">
          <AlertCircle className="h-6 w-6" />
        </span>
        <h1 className="mt-4 text-xl font-extrabold tracking-tight">Something went wrong</h1>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          An unexpected server or storage error interrupted this page. Try reloading, or return home.
        </p>
        {error.digest ? (
          <p className="mt-2 font-mono text-[10px] text-muted/80">Ref: {error.digest}</p>
        ) : null}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={reset} className="btn-primary btn-sm">
            <RotateCcw className="h-3.5 w-3.5" /> Try again
          </button>
          <Link href="/" className="btn-ghost btn-sm">
            <Home className="h-3.5 w-3.5" /> Home
          </Link>
        </div>
      </div>
    </div>
  );
}
