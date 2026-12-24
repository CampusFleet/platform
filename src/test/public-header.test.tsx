import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PORTAL_OF_ROLE } from "@/lib/security/roles";

// ThemeToggle needs ThemeProvider; the header only has to place it.
vi.mock("@/components/common/ThemeToggle", () => ({
  ThemeToggle: () => <div data-testid="theme-toggle" />,
}));

import { PublicHeader } from "@/components/common/PublicHeader";

/** The `<a>` tags of the rendered header as { href, text, className }. */
function links(html: string) {
  return Array.from(html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)).map(([, attrs, inner]) => ({
    href: /href="([^"]*)"/.exec(attrs)?.[1] ?? "",
    className: /class="([^"]*)"/.exec(attrs)?.[1] ?? "",
    text: inner.replace(/<[^>]+>/g, "").trim(),
  }));
}

const accountButton = (html: string) => links(html).find((l) => l.href !== "/");

describe("PublicHeader", () => {
  it("signed out: Sign in → /login", () => {
    const html = renderToStaticMarkup(<PublicHeader account={null} />);
    const btn = accountButton(html);
    expect(btn).toMatchObject({ href: "/login", text: "Sign in" });
    expect(html).not.toContain("Open my portal");
    expect(html).toContain('data-testid="theme-toggle"');
  });

  it("signed in: Open my portal → the role's portal home", () => {
    const html = renderToStaticMarkup(<PublicHeader account={{ role: "transport_admin" }} />);
    const btn = accountButton(html);
    expect(btn).toMatchObject({ href: PORTAL_OF_ROLE.transport_admin, text: "Open my portal" });
    expect(btn?.href).toBe("/transport-admin");
    expect(html).not.toContain("Sign in");
  });

  it("unknown role falls back to the student portal", () => {
    const html = renderToStaticMarkup(<PublicHeader account={{ role: "nobody" }} />);
    expect(accountButton(html)?.href).toBe("/portal");
  });

  it("showAccountButton={false}: no account button", () => {
    const signedOut = renderToStaticMarkup(<PublicHeader showAccountButton={false} />);
    const signedIn = renderToStaticMarkup(<PublicHeader showAccountButton={false} account={{ role: "student" }} />);
    for (const html of [signedOut, signedIn]) {
      expect(accountButton(html)).toBeUndefined();
      expect(html).not.toContain("Sign in");
      expect(html).not.toContain("Open my portal");
      expect(html).toContain('data-testid="theme-toggle"');
    }
  });

  it("account button is the 44 px bordered size (h-11), not the 36 px sm size", () => {
    const btn = accountButton(renderToStaticMarkup(<PublicHeader />))!;
    const classes = btn.className.split(/\s+/);
    expect(classes).toContain("h-11");
    expect(classes).toContain("border");
    expect(classes).toContain("shrink-0");
    expect(classes).not.toContain("h-9");
  });

  it("logo links home, text hides below 340 px, logoClassName and maxWidthClassName apply", () => {
    const html = renderToStaticMarkup(<PublicHeader logoClassName="lg:invisible" maxWidthClassName="max-w-2xl" />);
    const logo = links(html).find((l) => l.href === "/")!;
    expect(logo.className).toContain("lg:invisible");
    expect(logo.className).toContain("focus-visible:ring-2");
    expect(html).toContain("hidden min-[340px]:block truncate");
    expect(html).toContain("max-w-2xl mx-auto");
    expect(html).not.toContain("max-w-4xl");
    expect(html).toMatch(/<header class="[^"]*sticky top-0 z-40/);
  });
});
