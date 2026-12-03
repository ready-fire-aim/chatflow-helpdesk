"use client";

import { ErrorState } from "@/components/states/error-state";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <ErrorState
        title="Application Error"
        message={error.message || "An unexpected error occurred."}
        onRetry={reset}
      />
    </div>
  );
}

