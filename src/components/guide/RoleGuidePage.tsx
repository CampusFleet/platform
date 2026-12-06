"use client";
import React from "react";
import { GUIDES } from "@/lib/guides";
import type { GuideRole } from "@/lib/guides/types";
import { GuidePage } from "./GuidePage";

/** Server-page entry for a help page: `<RoleGuidePage role="driver" />` (props stay serialisable). */
export function RoleGuidePage({ role }: { role: GuideRole }) {
  return <GuidePage guide={GUIDES[role]} />;
}
