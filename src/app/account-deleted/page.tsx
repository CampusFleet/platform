import React from "react";
import Link from "next/link";
import { CheckCircle, ArrowRight } from "lucide-react";


// Session/DB access: render per request.
export const dynamic = "force-dynamic";
export default function AccountDeletedPage() {
  return (
    <main id="main" className="min-h-dvh flex items-center justify-center bg-background p-4">
      <div className="max-w-md w-full bg-card border border-border rounded-2xl shadow-sm overflow-hidden">
        <div className="p-6 sm:p-8 text-center space-y-5">
          <div aria-hidden className="mx-auto w-16 h-16 bg-success-soft text-success rounded-full flex items-center justify-center">
            <CheckCircle className="w-8 h-8" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl sm:text-2xl font-bold text-foreground">Account deleted</h1>
            <p className="text-sm text-muted-foreground">
              Your account and its data have been permanently removed.
            </p>
          </div>
          <Link
            href="/login"
            className="inline-flex items-center justify-center gap-2 w-full sm:w-auto h-11 px-6 bg-primary text-primary-foreground text-sm font-semibold rounded-xl hover:bg-primary/90 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            Back to sign in
            <ArrowRight aria-hidden className="w-4 h-4" />
          </Link>
        </div>
        <div className="bg-subtle px-6 py-4 border-t border-border text-center">
          <p className="text-xs text-muted-foreground">
            Deleted by mistake? You will need to sign up again.
          </p>
        </div>
      </div>
    </main>
  );
}
