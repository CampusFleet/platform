import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WiringDiagram, WiringGuide } from "@/components/engineer/bus-displays/WiringGuide";
import { WIRE_HEX, wireLabel } from "@/components/engineer/bus-displays/wiring-layout";
import { BEFORE_POWER_CHECKS, IN_THE_BUS, PARTS_LIST, WIRING } from "@/lib/bus-display/shared/wiring";

/** Text as React writes it into HTML. */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const render = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<!-- -->/g, "");
const count = (html: string, re: RegExp) => (html.match(re) || []).length;

describe("door display wiring guide (render)", () => {
  const html = render(<WiringGuide />);

  it("starts with the unplug warning, then the parts list", () => {
    expect(html).toContain("Unplug the USB cable while you wire.");
    expect(html.indexOf("Unplug the USB cable while you wire.")).toBeLessThan(html.indexOf("What you need"));
    for (const p of PARTS_LIST) expect(html).toContain(esc(p));
  });

  it("each part: diagram, the same wires as text (with the colour as a word), pins to leave empty, notes", () => {
    expect(count(html, /<svg[^>]*role="img"[^>]*aria-label="[^"]+"/g)).toBe(WIRING.length);
    for (const part of WIRING) {
      expect(html).toContain(esc(part.title));
      expect(html).toContain(`aria-label="${esc(part.title)}: all wires"`);
      for (const w of part.wires) expect(html).toContain(`${esc(wireLabel(w))}</span><span class="text-muted-foreground"> · ${w.color} · ${esc(w.role)}`);
      expect(html).toContain(esc(part.leaveEmpty.join(", ")));
      for (const n of part.notes) expect(html).toContain(esc(n));
    }
    expect(html).toContain("SDA → GPIO 21");
  });

  it("draws one wire at a time from wire 1, with Back (unavailable at the first wire) and Next", () => {
    for (const part of WIRING) expect(html).toContain(`Wire 1 of ${part.wires.length}`);
    // Only the first wire of each part is drawn (wire + outline), in its colour.
    expect(count(html, /data-wire-color="/g)).toBe(WIRING.length);
    for (const part of WIRING) expect(html).toContain(`data-wire-color="${WIRE_HEX[part.wires[0].color]}"`);
    expect(count(html, /aria-current="step"/g)).toBe(WIRING.length);
    expect(count(html, /<button[^>]*aria-disabled="true"[^>]*>(?:(?!<\/button>).)*Back<\/button>/g)).toBe(WIRING.length);
    expect(count(html, /<button[^>]*aria-disabled="false"[^>]*>Next(?:(?!<\/button>).)*<\/button>/g)).toBe(WIRING.length);
    expect(html).toMatch(/aria-live="polite"/);
  });

  it("ends with the checks before power and the tips for the bus", () => {
    for (const c of BEFORE_POWER_CHECKS) expect(html).toContain(esc(c));
    for (const t of IN_THE_BUS) expect(html).toContain(esc(t));
    expect(html.indexOf("Before you plug it in")).toBeGreaterThan(html.lastIndexOf("Leave empty"));
    expect(html.indexOf("In the bus")).toBeGreaterThan(html.indexOf("Before you plug it in"));
  });

  it("keeps the 12 px floor (SVG labels included)", () => {
    expect(html).not.toMatch(/text-\[(?:[0-9]|1[01])(?:\.\d+)?px\]/);
    const sizes = Array.from(html.matchAll(/font-size="(\d+(?:\.\d+)?)"/g)).map((m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(0);
    for (const s of sizes) expect(s).toBeGreaterThanOrEqual(14);
  });
});

describe("wiring diagram", () => {
  const screen = WIRING.find((p) => p.id === "screen")!;

  it("at the last wire every wire is drawn; without motion they are drawn at once", () => {
    const html = render(<WiringDiagram part={screen} current={screen.wires.length - 1} animate={false} />);
    expect(count(html, /data-wire-color="/g)).toBe(screen.wires.length);
    expect(html).not.toContain("stroke-dashoffset:1");
    for (const w of screen.wires) expect(html).toContain(`>${esc(w.modulePin)}</text>`);
    for (const pin of Array.from(new Set(screen.wires.map((w) => w.boardPin)))) expect(html).toContain(`>${esc(pin)}</text>`);
  });

  it("animates only the current wire (stroke-dash), and turns the transition off for reduced motion", () => {
    const html = render(<WiringDiagram part={screen} current={2} animate />);
    expect(count(html, /data-wire-color="/g)).toBe(3);
    // The current wire and its outline start hidden and are drawn by the dash transition.
    expect(count(html, /stroke-dashoffset:1/g)).toBe(2);
    expect(html).toContain("motion-reduce:transition-none");
    expect(html).toContain('pathLength="1"');
  });
});
