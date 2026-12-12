/** Who may edit which transit settings (pure; tests in src/test/settings-targets.test.ts). */
export function settingsTargetRule(p: {
  role: string;
  /** engineeringWriteDenied(...) === null */
  mayWrite: boolean;
  scopeAll: boolean;
  scopeIds: string[];
  allCampusIds: string[];
}): { campusIds: string[]; canEditDefault: boolean } {
  if (!p.mayWrite) return { campusIds: [], canEditDefault: false };
  const mine = p.scopeAll ? p.allCampusIds : p.allCampusIds.filter((c) => p.scopeIds.includes(c));
  if (p.role === "owner") return { campusIds: p.allCampusIds, canEditDefault: true };
  if (p.role === "transport_engineer") return { campusIds: mine, canEditDefault: false };
  // Admin roles while no engineer is appointed: the shared default only if they work on every campus.
  const coversAll = p.scopeAll || p.allCampusIds.every((c) => p.scopeIds.includes(c));
  return { campusIds: mine, canEditDefault: coversAll };
}
