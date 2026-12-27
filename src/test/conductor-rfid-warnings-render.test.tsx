import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RfidWarningsView, tapClock, tapLine, type RfidWarningItem } from "@/components/conductor/RfidWarnings";

/** No DOM environment in this repo: render the pure view to static markup (docs/STUDENT_TRUST.md, Screens). */

const W: RfidWarningItem = {
  flagId: "f1",
  studentId: "stu-1",
  fullName: "Asha Verma",
  studentIdCode: "CSE24-001",
  photoUrl: "https://example.com/a.jpg",
  seatNumber: "14",
  firstTapAt: "2027-02-04T02:12:00.000Z", // 7:42 IST
  tapAt: "2027-02-04T02:14:00.000Z", // 7:44 IST
  count: 1,
};

const render = (warnings: RfidWarningItem[]) =>
  renderToStaticMarkup(<RfidWarningsView warnings={warnings} onAnswer={() => {}} />).replace(/<!-- -->/g, "").replace(/&#x27;/g, "'");

describe("RfidWarningsView", () => {
  it("renders nothing without warnings", () => {
    expect(render([])).toBe("");
  });

  it("shows the amber card with photo, name, ID, seat, tap times and both buttons", () => {
    const html = render([W]);
    expect(html).toContain("Card already used on this trip");
    expect(html).toContain("bg-warning-soft");
    expect(html).toContain('alt="Photo of Asha Verma"');
    expect(html).toContain("Asha Verma");
    expect(html).toContain("CSE24-001");
    expect(html).toContain("Seat 14");
    expect(html).toContain("First tap 7:42 · Again 7:44");
    expect(html).toContain("ID card matches");
    expect(html).toContain("Doesn't match");
    expect(html).toContain("h-11"); // 44 px buttons
    expect(html).not.toMatch(/score/i);
  });

  it("no photo → Check ID; missing values say Not set instead of placeholders", () => {
    const html = render([{ ...W, photoUrl: null, fullName: null, studentIdCode: null, seatNumber: null, firstTapAt: null }]);
    expect(html).toContain("Check ID");
    expect(html).not.toContain("<img");
    expect(html).toContain("Name not set");
    expect(html).toContain("Student ID not set");
    expect(html).toContain("Seat not given");
    expect(html).toContain("Again 7:44");
    expect(html).not.toContain("First tap");
  });

  it("one card per warning", () => {
    const html = render([W, { ...W, flagId: "f2", fullName: "Ravi Kumar" }]);
    expect(html.match(/Card already used on this trip/g)).toHaveLength(2);
    expect(html).toContain("Ravi Kumar");
  });
});

describe("tap times", () => {
  it("formats IST 12-hour clock", () => {
    expect(tapClock("2027-02-04T02:12:00.000Z")).toBe("7:42");
    expect(tapClock("2027-02-04T08:05:00.000Z")).toBe("1:35");
    expect(tapClock(null)).toBeNull();
    expect(tapClock("nope")).toBeNull();
    expect(tapLine({ firstTapAt: null, tapAt: "bad" })).toBe("");
  });
});
