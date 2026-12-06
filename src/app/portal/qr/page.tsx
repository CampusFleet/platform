"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, CreditCard, QrCode, ScanFace, ScanLine, UserCheck } from "lucide-react";
import { useAttendancePolicy } from "@/lib/attendance";
import { Card, PageHeader, cn } from "@/components/ui";


// Session/DB access: render per request.
export const dynamic = "force-dynamic";
/**
 * Boarding hub. One card per boarding method the transport office has switched on
 * (transport_settings.validation_locks); nothing is shown for a method that is off.
 */
export default function QRConnectPage() {
  const { locks } = useAttendancePolicy();

  const items: { key: string; icon: React.ReactNode; title: string; text: string; href?: string; action?: string }[] = [];
  if (locks.faceId) {
    items.push({
      key: "face",
      icon: <ScanFace className="w-6 h-6" />,
      title: "Face ID at the door",
      text: "Look at the camera above the door as you get on. Nothing to show or scan.",
    });
  }
  if (locks.staticQr) {
    items.push({
      key: "scan",
      icon: <ScanLine className="w-6 h-6" />,
      title: "Scan the bus QR",
      text: "Scan the QR on the bus door or your seat with your phone.",
      href: "/portal/qr/scan",
      action: "Open scanner",
    });
  }
  if (locks.dynamicQr) {
    items.push({
      key: "pass",
      icon: <QrCode className="w-6 h-6" />,
      title: "Show your QR pass",
      text: "Open your pass and let the conductor scan your screen.",
      href: "/portal/qr/show",
      action: "Show pass",
    });
  }
  if (locks.rfid) {
    items.push({
      key: "rfid",
      icon: <CreditCard className="w-6 h-6" />,
      title: "Tap your RFID card",
      text: "Tap your campus card on the reader at the bus door.",
    });
  }

  // The first method with a screen of its own is the main action; any others are secondary.
  const primaryKey = items.find((it) => it.href)?.key;

  return (
    <div className="w-full max-w-screen-sm mx-auto space-y-4">
      <PageHeader
        title="How to board"
        description={items.length > 1 ? "Any of these works. Use the one that is easiest at your bus." : "This is how your bus checks you in."}
      />

      <ul className="space-y-3">
        {items.map((it) => (
          <li key={it.key}>
            <Card className="flex items-start gap-3">
              <div aria-hidden className="w-11 h-11 shrink-0 rounded-xl bg-brand-50 dark:bg-brand-950/40 text-primary flex items-center justify-center">
                {it.icon}
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold text-foreground">{it.title}</h2>
                <p className="text-sm text-muted-foreground mt-0.5">{it.text}</p>
                {it.href && (
                  <Link
                    href={it.href}
                    className={cn(
                      "mt-3 inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                      it.key === primaryKey ? "bg-primary text-primary-foreground hover:bg-primary/90" : "bg-card border border-border text-foreground hover:bg-subtle"
                    )}
                  >
                    {it.action} <ArrowRight aria-hidden className="w-4 h-4" />
                  </Link>
                )}
              </div>
            </Card>
          </li>
        ))}

        <li>
          <Card className="flex items-start gap-3">
            <div aria-hidden className="w-11 h-11 shrink-0 rounded-xl bg-subtle text-muted-foreground flex items-center justify-center">
              <UserCheck className="w-6 h-6" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-semibold text-foreground">{items.length ? "If that does not work" : "Conductor check-in"}</h2>
              <p className="text-sm text-muted-foreground mt-0.5">The conductor can check you in from the passenger list using your pass photo.</p>
            </div>
          </Card>
        </li>
      </ul>
    </div>
  );
}
