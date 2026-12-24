import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { InfoTip, InfoTipPanel, claimInfoTip, infoTipNext, isOutsidePress, releaseInfoTip } from "@/components/ui/InfoTip";
import { PageHeader } from "@/components/ui/PageHeader";
import { CardHeader } from "@/components/ui/Card";
import { SettingRow } from "@/components/common/settings/SettingRow";
import { guideHref } from "@/lib/guides/guide-href";
import { HELP_HREF } from "@/lib/guides/help-href";

// Tests run in Node without a DOM, so behaviour is tested on InfoTip's pure logic and markup on SSR output.
// useAnchoredPopover uses useLayoutEffect, which React warns about on the server (same as SelectMenu); muted here.
const html = (el: React.ReactElement) => {
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    return renderToStaticMarkup(el);
  } finally {
    err.mockRestore();
  }
};
const fakeEl = (...inside: object[]) => ({ contains: (n: unknown) => inside.includes(n as object) });

describe("InfoTip behaviour", () => {
  it("opens and closes by click (toggle)", () => {
    expect(infoTipNext(false, "toggle")).toEqual({ open: true, refocus: false });
    expect(infoTipNext(true, "toggle")).toEqual({ open: false, refocus: false });
  });

  it("Escape closes and returns focus to the trigger", () => {
    expect(infoTipNext(true, "escape")).toEqual({ open: false, refocus: true });
    expect(infoTipNext(false, "escape").refocus).toBe(false);
  });

  it("a press outside closes; a press on the trigger or panel does not count as outside", () => {
    const trigger = {};
    const panelText = {};
    const elsewhere = {};
    const root = fakeEl(trigger);
    const panel = fakeEl(panelText);
    expect(isOutsidePress(elsewhere as Node, root, panel)).toBe(true);
    expect(isOutsidePress(trigger as Node, root, panel)).toBe(false);
    expect(isOutsidePress(panelText as Node, root, panel)).toBe(false);
    expect(infoTipNext(true, "outside")).toEqual({ open: false, refocus: false });
  });

  it("opening one tip closes the other", () => {
    const closeA = vi.fn();
    const closeB = vi.fn();
    claimInfoTip("a", closeA);
    claimInfoTip("a", closeA); // same tip again: nothing closes
    expect(closeA).not.toHaveBeenCalled();
    claimInfoTip("b", closeB);
    expect(closeA).toHaveBeenCalledTimes(1);
    releaseInfoTip("b");
    claimInfoTip("c", vi.fn());
    expect(closeB).not.toHaveBeenCalled(); // b was released (closed itself)
    releaseInfoTip("c");
    expect(infoTipNext(true, "other-opened").open).toBe(false);
  });
});

describe("InfoTip markup", () => {
  it("trigger: named, collapsed, controls the dialog, no hover title, panel closed", () => {
    const out = html(React.createElement(InfoTip, { text: "Explains things.", label: "Leave early" }));
    expect(out).toContain('aria-label="About Leave early"');
    expect(out).toContain('aria-expanded="false"');
    expect(out).toContain('aria-haspopup="dialog"');
    expect(out).toMatch(/aria-controls="tip[^"]+"/);
    expect(out).not.toContain("title=");
    expect(out).not.toContain('role="dialog"');
    expect(out).not.toContain("Explains things.");
    expect(out).toContain("h-4 w-4");
    expect(out).toContain("h-11"); // 44 px target
  });

  it("panel: dialog with label and text; Learn more only with href", () => {
    const without = html(React.createElement(InfoTipPanel, { id: "t1", text: "Explains things.", label: "Fares" }));
    expect(without).toContain('role="dialog"');
    expect(without).toContain('aria-label="About Fares"');
    expect(without).toContain('id="t1"');
    expect(without).toContain("Explains things.");
    expect(without).not.toContain("Learn more");
    expect(without).not.toContain("<a ");
    const withLink = html(React.createElement(InfoTipPanel, { id: "t2", text: "Explains things.", label: "Fares", href: "/portal/help" }));
    expect(withLink).toContain("Learn more");
    expect(withLink).toContain('href="/portal/help"');
  });
});

describe("info prop on headings", () => {
  it("PageHeader, CardHeader and SettingRow render the tip only when info is set", () => {
    const info = { text: "Why this matters.", href: "/portal/help" };
    for (const [plain, withInfo] of [
      [React.createElement(PageHeader, { title: "Leave early", description: "Short." }), React.createElement(PageHeader, { title: "Leave early", description: "Short.", info })],
      [React.createElement(CardHeader, { title: "Fares", subtitle: "Bus 4 · Seat 12" }), React.createElement(CardHeader, { title: "Fares", subtitle: "Bus 4 · Seat 12", info })],
      [React.createElement(SettingRow, { title: "Alerts", description: "Short." }), React.createElement(SettingRow, { title: "Alerts", description: "Short.", info })],
    ] as const) {
      const a = html(plain);
      const b = html(withInfo);
      expect(a).not.toContain("aria-haspopup");
      expect(b).toContain("aria-haspopup=\"dialog\"");
      expect(b).toMatch(/aria-label="About (Leave early|Fares|Alerts)"/);
      // Visible description / data subtitle stays.
      expect(b).toContain(a.includes("Bus 4 · Seat 12") ? "Bus 4 · Seat 12" : "Short.");
    }
  });

  it("CardHeader title keeps truncate with info", () => {
    const out = html(React.createElement(CardHeader, { title: "A long card title", info: { text: "x" } }));
    expect(out).toMatch(/<h2 class="[^"]*truncate[^"]*">A long card title<\/h2>/);
  });
});

describe("guideHref", () => {
  it("maps a role (either spelling) to its How it works page", () => {
    expect(guideHref("student")).toBe("/portal/help");
    expect(guideHref("teacher", "leave-early")).toBe("/teacher/help");
    expect(guideHref("transport_manager")).toBe("/transport-manager/help");
    expect(guideHref("transport-admin")).toBe("/transport-admin/help");
    expect(guideHref("super-admin")).toBe("/super-admin/help");
    expect(guideHref("engineer")).toBe("/engineer/help");
    expect(guideHref("transport_engineer")).toBe("/engineer/help");
    expect(guideHref("unknown")).toBe(HELP_HREF.student);
  });
});
