import type { Metadata } from "next";
import Link from "next/link";
import { formatTermsDate } from "@/lib/terms";
import { loadPublicTerms } from "@/lib/terms-server";
import { getSession } from "@/lib/jwt";
import { PublicHeader } from "@/components/common/PublicHeader";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Terms and Conditions | Campus Fleet",
  description: "Terms for using the Campus Fleet university bus service, including the Face ID requirement and account deletion.",
};

const linkClass = "font-semibold text-brand-600 underline underline-offset-2";

/** Public Terms and Conditions. `?v=VERSION` shows a specific (older or upcoming) version. */
export default async function TermsPage({ searchParams }: { searchParams: { v?: string } }) {
  const [{ current, upcoming, versions, contactEmail }, session] = await Promise.all([loadPublicTerms(), getSession()]);
  const header = <PublicHeader account={session ? { role: session.role } : null} maxWidthClassName="max-w-2xl" />;
  const shown = (searchParams.v && versions.find((v) => v.version === searchParams.v)) || current;
  if (!shown) {
    return (
      <>
        {header}
        <main id="main" className="max-w-2xl mx-auto px-4 sm:px-5 py-10 text-foreground">
          <h1 className="text-xl font-bold">Terms and Conditions</h1>
          <p className="text-sm text-muted-foreground mt-2">The terms are not published yet.</p>
        </main>
      </>
    );
  }
  const isCurrent = shown.version === current?.version;
  const isUpcoming = shown.version === upcoming?.version;
  return (
    <>
      {header}
      <main id="main" className="max-w-2xl mx-auto px-4 sm:px-5 py-10 text-foreground space-y-6">
        <header className="space-y-1">
          <h1 className="text-xl sm:text-2xl font-bold">Terms and Conditions</h1>
          <p className="text-sm text-muted-foreground">
            Version {shown.version} · {isUpcoming ? "Takes effect" : "Effective"} {formatTermsDate(shown.effectiveAt)} · Graphic Era Hill University
            (transport department), operated through Campus Fleet.
          </p>
        </header>

        {upcoming && !isUpcoming && isCurrent && (
          <div role="status" className="rounded-xl border border-warning/30 bg-warning-soft p-4 text-sm space-y-1">
            <p className="font-semibold">These terms change on {formatTermsDate(upcoming.effectiveAt)}.</p>
            <p className="whitespace-pre-line">{upcoming.summary}</p>
            <Link href={`/terms?v=${encodeURIComponent(upcoming.version)}`} className={linkClass}>
              Read the new terms
            </Link>
          </div>
        )}
        {!isCurrent && (
          <div role="status" className="rounded-xl border border-border bg-subtle p-4 text-sm space-y-1">
            <p className="font-semibold">{isUpcoming ? "This version is not in force yet." : "This is an earlier version and is no longer in force."}</p>
            {isUpcoming && <p className="whitespace-pre-line">What changes: {shown.summary}</p>}
            {current && (
              <Link href="/terms" className={linkClass}>
                Read the terms in force now
              </Link>
            )}
          </div>
        )}

        {shown.sections.map((s, i) => (
          <section key={`${i}-${s.title}`} className="space-y-2 text-sm leading-relaxed">
            <h2 className="text-base font-semibold">
              {i + 1}. {s.title}
            </h2>
            <ul className="list-disc pl-5 space-y-1">
              {s.points.map((p, j) => (
                <li key={j}>{p}</li>
              ))}
            </ul>
          </section>
        ))}

        <section className="space-y-2 text-sm leading-relaxed">
          <h2 className="text-base font-semibold">Contact</h2>
          <p>
            Questions, complaints or requests about your data:{" "}
            {contactEmail ? (
              <a href={`mailto:${contactEmail}`} className={linkClass}>
                {contactEmail}
              </a>
            ) : (
              "the university transport office"
            )}
            . How we handle face data is explained in the{" "}
            <Link href="/privacy/biometrics" className={linkClass}>
              Face ID privacy notice
            </Link>
            , which is part of these terms.
          </p>
        </section>

        {versions.length > 1 && (
          <section className="space-y-2 text-sm">
            <h2 className="text-base font-semibold">All versions</h2>
            <ul className="space-y-1">
              {[...versions].reverse().map((v) => (
                <li key={v.version}>
                  <Link href={`/terms?v=${encodeURIComponent(v.version)}`} className={v.version === shown.version ? "font-semibold" : linkClass}>
                    {v.version}
                  </Link>{" "}
                  <span className="text-muted-foreground">
                    · {v.version === upcoming?.version ? "takes effect" : "effective"} {formatTermsDate(v.effectiveAt)}
                    {v.version === current?.version ? " (in force)" : ""}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </>
  );
}
