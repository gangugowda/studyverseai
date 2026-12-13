"use client";

import Link from "next/link";
import { AlertCircle, LayoutDashboard, RotateCcw } from "lucide-react";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4 py-10">
      <div className="card max-w-md p-6 text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-rose-500/15 text-rose-300">
          <AlertCircle className="h-6 w-6" />
        </span>
        <h1 className="mt-4 text-xl font-extrabold tracking-tight">Could not load this view</h1>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          A temporary server or storage error occurred. Your saved data is safe — try again or head back to your dashboard.
        </p>
        {error.digest ? (
          <p className="mt-2 font-mono text-[10px] text-muted/80">Ref: {error.digest}</p>
        ) : null}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={reset} className="btn-primary btn-sm">
            <RotateCcw className="h-3.5 w-3.5" /> Retry
          </button>
          <Link href="/dashboard" className="btn-ghost btn-sm">
            <LayoutDashboard className="h-3.5 w-3.5" /> Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
