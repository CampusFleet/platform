"use client";

import React, { useEffect, useState } from "react";
import { ExternalLink, ScanFace, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, useConfirm } from "@/components/ui";

interface Status {
  enrolled: boolean;
  templates: number;
  consentVersion: string | null;
  grantedAt: string | null;
  withdrawnAt: string | null;
  needsReconsent: boolean;
}

/** Student Settings: Face ID status, withdraw consent and delete face data (DPDP Act 2023). */
export function BiometricPrivacyCard() {
  const confirm = useConfirm();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const load = async () => {
    const res = await fetch("/api/biometrics/consent", { cache: "no-store" });
    if (res.ok) setStatus(await res.json());
  };

  useEffect(() => {
    load();
  }, []);

  const withdraw = async () => {
    const ok = await confirm({
      title: "Withdraw Face ID consent?",
      message: "Your face data will be deleted and bus cameras will stop recognising you. You can still board with your pass or RFID card.",
      confirmLabel: "Withdraw and delete",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch("/api/biometrics/consent", { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed");
      setMessage({ tone: "success", text: `Done. Deleted ${data.templatesDeleted} face template(s) and ${data.evidenceDeleted} camera photo(s).` });
      await load();
    } catch (e: any) {
      setMessage({ tone: "danger", text: e.message });
    } finally {
      setBusy(false);
    }
  };

  if (!status) return null;

  return (
    <Card>
      <CardHeader
        title="Face ID and privacy"
        icon={<ScanFace className="w-5 h-5" />}
        action={status.enrolled ? <Badge tone="green" dot>Active</Badge> : <Badge>Off</Badge>}
      />
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {status.enrolled
            ? `Face ID is active (consent ${status.consentVersion ?? "version not set"}${status.grantedAt ? `, given ${new Date(status.grantedAt).toLocaleDateString()}` : ""}).`
            : status.withdrawnAt
            ? `You withdrew consent on ${new Date(status.withdrawnAt).toLocaleDateString()}. Your face data was deleted.`
            : "Face ID is not set up. You can turn it on from onboarding at any time."}
        </p>
        {status.needsReconsent && (
          <Alert tone="warning">The privacy notice changed. Please enrol again to accept the new version.</Alert>
        )}
        <div className="flex flex-wrap gap-2">
          <a
            href="/privacy/biometrics"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Read privacy notice
            <ExternalLink aria-hidden className="w-4 h-4" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
          {status.enrolled && (
            <Button variant="danger" onClick={withdraw} loading={busy}>
              {!busy && <Trash2 aria-hidden className="w-4 h-4" />}
              Withdraw consent and delete face data
            </Button>
          )}
        </div>
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
      </div>
    </Card>
  );
}
