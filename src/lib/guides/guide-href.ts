import { helpHrefFor } from "./help-href";
/**
 * "Learn more" target for an InfoTip: the role's How it works page (`HELP_HREF`).
 * `role` takes a GuideRole (`transport_manager`) or the URL form (`transport-manager`, `engineer`).
 * `topic` (a guide task id) is accepted for later: GuidePage has no task anchors or query yet,
 * so every topic opens the top of the help page. Unknown roles fall back to the student guide, like helpHrefFor.
 */
export function guideHref(role: string, topic?: string): string {
  void topic;
  const r = role.trim().toLowerCase().replace(/-/g, "_");
  return helpHrefFor(r === "engineer" ? "transport_engineer" : r);
}
