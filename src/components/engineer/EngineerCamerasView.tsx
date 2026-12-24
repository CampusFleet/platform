"use client";
import React, { useState } from "react";
import { BusFront, Camera } from "lucide-react";
import { Button, Card, EmptyState, PageHeader } from "@/components/ui";
import { BusCamerasSheet } from "@/components/transport-admin/BusCamerasSheet";
import { guideHref } from "@/lib/guides/guide-href";

/** Engineer: each bus's recorder cameras (functions, live preview, seat marking inside the sheet). */
export function EngineerCamerasView({ buses }: { buses: { id: number; number: number; registrationNo: string }[] }) {
  const [open, setOpen] = useState<{ id: number; label: string } | null>(null);
  return (
    <div className="space-y-4">
      <PageHeader title="Bus cameras" description="Set what each recorder camera does." info={{ text: "A camera can do face attendance, head count or seat check. For seat check, mark the seats on a picture of the empty bus.", href: guideHref("engineer") }} />
      {buses.length === 0 ? (
        <Card>
          <EmptyState icon={<BusFront className="w-5 h-5" />} title="No buses on your campus">
            Your campus is assigned when an administrator sets your role on Accounts and roles.
          </EmptyState>
        </Card>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {buses.map((b) => (
            <li key={b.id}>
              <Card className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-base font-semibold text-foreground">Bus {b.number}</div>
                  <div className="text-xs text-muted-foreground truncate">{b.registrationNo || "Registration not set"}</div>
                </div>
                <Button variant="secondary" onClick={() => setOpen({ id: b.id, label: `Bus ${b.number}` })}>
                  <Camera aria-hidden className="w-4 h-4" /> Cameras
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <BusCamerasSheet busId={open?.id ?? null} busLabel={open?.label ?? ""} open={Boolean(open)} onClose={() => setOpen(null)} />
    </div>
  );
}
