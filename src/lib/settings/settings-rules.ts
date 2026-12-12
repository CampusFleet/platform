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
  // One role, one portal: transit settings belong to engineers (and transport admins while no engineer is
  // appointed). Either edits the shared default only when they work on every campus.
  const coversAll = p.scopeAll || p.allCampusIds.every((c) => p.scopeIds.includes(c));
  return { campusIds: mine, canEditDefault: coversAll };
}
