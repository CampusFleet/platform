"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { StudentSelfScanner } from "@/components/scanner/StudentSelfScanner";
import { useAttendancePolicy, PolicyStandbyScreen } from "@/lib/attendance";


// Session/DB access: render per request.
export const dynamic = "force-dynamic";
export default function ScanPage() {
  const { rules } = useAttendancePolicy();

  // Policy Guardrail: If door QR self-scanning is inactive under current policy, show standby screen
  if (!rules.isStudentDoorScannerActive) {
    return (
      <div className="min-h-[60dvh] flex flex-col justify-center items-center">
        <PolicyStandbyScreen
          pageTitle="Bus Door QR Scanner"
          pageFeature="Scanning physical bus door QR codes with your phone camera"
          requiredModeDescription="Use one of the boarding methods below."
          returnHref="/portal"
          returnLabel="Go to My Commute"
        />
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[100] bg-black flex flex-col animate-in fade-in duration-200">
      <h1 className="sr-only">Scan the bus QR</h1>
      <Link
        href="/portal/qr"
        aria-label="Close scanner"
        className="absolute top-[calc(env(safe-area-inset-top)+1rem)] left-4 z-[110] w-11 h-11 inline-flex items-center justify-center rounded-full bg-black/60 text-white border border-white/20 hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        <ArrowLeft aria-hidden className="w-6 h-6" />
      </Link>
      <StudentSelfScanner fullScreenMode={true} onSuccess={() => { window.location.href = '/portal'; }} />
    </div>
  );
}
