"use client";

import React from "react";
import { GuidePage } from "@/components/guide/GuidePage";
import { WelcomeGuide } from "@/components/guide/WelcomeGuide";
import { studentGuide } from "@/lib/guides/student";

/**
 * Client entry points for the student guide. The guide holds functions (`when`, `dynamicSteps`), which cannot be
 * passed from a Server Component as props, so server pages render these instead of <GuidePage guide={…} />.
 */
export function StudentHelp() {
  return <GuidePage guide={studentGuide} />;
}

export function StudentWelcome() {
  return <WelcomeGuide guide={studentGuide} />;
}
