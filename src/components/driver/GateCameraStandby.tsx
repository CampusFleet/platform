"use client";

import React from "react";
import { Camera, ScanFace } from "lucide-react";
import { Badge, Button, Card } from "@/components/ui";

/** Shown when the attendance policy does not use the cabin camera. The driver can still test it. */
export function GateCameraStandby({ modeLabel, reason, onTest }: { modeLabel: string; reason: React.ReactNode; onTest: () => void }) {
  return (
    <Card className="space-y-3">
      <div className="flex items-start gap-3 min-w-0">
        <div aria-hidden className="w-11 h-11 shrink-0 rounded-xl bg-subtle text-muted-foreground flex items-center justify-center">
          <ScanFace className="w-6 h-6" />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-foreground">Cabin camera off</h2>
            <Badge>Not needed</Badge>
          </div>
          <p className="text-sm text-muted-foreground">{reason}</p>
          <p className="text-xs text-muted-foreground">Boarding mode: {modeLabel}</p>
        </div>
      </div>
      <Button variant="secondary" block onClick={onTest}>
        <Camera aria-hidden className="w-4 h-4" /> Test the camera
      </Button>
    </Card>
  );
}
