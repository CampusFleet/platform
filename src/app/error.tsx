"use client";
import { useEffect } from "react";
import { AlertTriangle } from "lucide-react";
import { reportClientError } from "@/lib/client/report-error";
import { Button, Card, EmptyState } from "@/components/ui";

/** Shown instead of Next's blank "Application error" when a page crashes; the error is logged on the server. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    reportClientError(error, "app/error", error.digest);
  }, [error]);

  return (
    <div className="min-h-[60dvh] flex items-center justify-center p-4">
      <Card className="w-full max-w-sm" role="alert">
        <EmptyState
          className="px-2 py-4"
          icon={<AlertTriangle className="w-6 h-6 text-danger" />}
          title="Something went wrong"
          action={
            <div className="flex flex-col-reverse sm:flex-row gap-2 justify-center">
              <Button variant="secondary" onClick={() => window.location.reload()}>
                Reload page
              </Button>
              <Button onClick={reset}>Try again</Button>
            </div>
          }
        >
          This screen hit an error and we have been told about it. Your saved details are safe.
        </EmptyState>
      </Card>
    </div>
  );
}
