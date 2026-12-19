import React from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getRsvpPreviewByToken } from "@/lib/super-admin/inter-campus-rsvp";
import { RsvpRespondClient } from "@/components/inter-campus/RsvpRespondClient";
import { Card, EmptyState } from "@/components/ui";
import { MailX } from "lucide-react";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Inter-Campus Trip Invitation | CampusFleet",
  robots: { index: false, follow: false },
};

/**
 * Scanner-safe GET landing page for email RSVP links.
 * Strictly read-only: automated mail link prefetchers can inspect this URL without mutating any state.
 */
export default async function InterCampusRsvpPage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string }>;
}) {
  const { t } = await searchParams;
  const token = typeof t === "string" ? t.trim() : "";
  const invite = token ? await getRsvpPreviewByToken(token).catch(() => null) : null;

  return (
    <main className="min-h-dvh bg-background flex items-center justify-center p-4">
      {invite ? (
        <RsvpRespondClient token={token} initialInvite={invite} />
      ) : (
        <Card className="w-full max-w-md">
          <EmptyState
            icon={<MailX className="w-6 h-6" />}
            title="Invitation link unavailable"
            action={
              <Link
                href="/login"
                className="inline-flex items-center justify-center h-11 px-5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90"
              >
                Sign in to CampusFleet
              </Link>
            }
          >
            This invitation link has expired, been replaced, or the response cutoff has already passed. Sign in to check My Commute.
          </EmptyState>
        </Card>
      )}
    </main>
  );
}
