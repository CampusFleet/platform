"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Apple,
  ArrowLeft,
  Sparkles,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Laptop,
  Monitor,
  PlusSquare,
  Share2,
  ShieldCheck,
  Smartphone,
  Terminal,
  Users,
  GraduationCap,
  type LucideIcon,
} from "lucide-react";
import { Alert, Badge, Button, Card, PageHeader, buttonClasses, cn } from "@/components/ui";
import { PublicHeader } from "@/components/common/PublicHeader";
import { usePWAInstall } from "@/lib/usePWAInstall";
import {
  DESKTOP_RELEASES_URL,
  MOBILE_RELEASES_URL,
  detectOs,
  formatBytes,
  isPhoneOs,
  parseMobileApp,
  recommendedMobileApp,
  type DownloadsCatalog,
  type MobileApp,
  type PlatformOs,
  type PlatformReleaseInfo,
} from "@/lib/downloads";

type DisplayPlatform = Exclude<PlatformOs, "unknown">;

interface PlatformMeta {
  id: DisplayPlatform;
  /** Card label, e.g. "Android". */
  name: string;
  /** One short line under the label. */
  kind: string;
  /** The install step, shown under the download button. */
  hint: string;
  icon: LucideIcon;
}

/** Phones first (most people), then desktops. */
const PLATFORMS: PlatformMeta[] = [
  { id: "android", name: "Android", kind: "Phone or tablet", hint: "Open the downloaded APK and allow installs if asked. New versions arrive inside the app.", icon: Smartphone },
  { id: "ios", name: "iPhone & iPad", kind: "Phone or tablet", hint: "Until the App Store version is out, add CampusFleet to your Home Screen from Safari (iOS 16.4 or newer).", icon: Apple },
  { id: "windows", name: "Windows", kind: "Desktop · Windows 10/11", hint: "Run the .exe installer. CampusFleet is added to your Start menu and updates itself.", icon: Monitor },
  { id: "macos", name: "macOS", kind: "Desktop · Apple Silicon & Intel", hint: "Drag CampusFleet to Applications. The first time, right-click it and choose Open.", icon: Laptop },
  { id: "linux", name: "Linux", kind: "Desktop · AppImage", hint: "Make the AppImage executable (Properties → Allow running, or chmod +x), then open it.", icon: Terminal },
];

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" }).format(new Date(parsed));
}

/** The two phone apps (one codebase). Desktop is one app for every role. */
const MOBILE_APPS: { id: MobileApp; name: string; who: string; icon: LucideIcon }[] = [
  { id: "student", name: "CampusFleet", who: "Students and teachers", icon: GraduationCap },
  { id: "staff", name: "CampusFleet Staff", who: "Drivers, conductors and office staff", icon: Users },
];

/** Glowing green border for the option we recommend (with a "Recommended" badge, never colour alone). */
const RECOMMENDED_GLOW =
  "border-success shadow-[0_0_0_3px_hsl(var(--success)/0.18),0_0_22px_-2px_hsl(var(--success)/0.45)]";

/** One choice card (radio). Selected = brand border; recommended = green glow + badge. */
function ChoiceCard({
  selected,
  recommended,
  icon: Icon,
  title,
  line,
  onSelect,
}: {
  selected: boolean;
  recommended: boolean;
  icon: LucideIcon;
  title: string;
  line: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "relative w-full min-w-0 text-left rounded-2xl border-2 bg-card p-4 min-h-11 flex flex-col gap-3 transition-[border-color,box-shadow,background-color] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        recommended ? RECOMMENDED_GLOW : selected ? "border-primary" : "border-border hover:border-muted-foreground/40",
        selected && "bg-brand-50/60 dark:bg-brand-950/40"
      )}
    >
      <span className="flex items-start justify-between gap-2">
        <span
          aria-hidden
          className={cn("w-10 h-10 shrink-0 rounded-xl flex items-center justify-center", selected ? "bg-primary text-primary-foreground" : "bg-subtle text-foreground")}
        >
          <Icon className="w-5 h-5" />
        </span>
        {selected ? (
          <CheckCircle2 aria-hidden className="w-5 h-5 text-primary shrink-0" />
        ) : (
          <span aria-hidden className="w-5 h-5 shrink-0 rounded-full border-2 border-border" />
        )}
      </span>
      <span className="min-w-0 space-y-0.5">
        <span className="block text-base font-semibold text-foreground truncate">{title}</span>
        <span className="block text-sm text-muted-foreground">{line}</span>
      </span>
      {recommended && (
        <Badge tone="success" className="self-start">
          <Sparkles aria-hidden className="w-3 h-3" />
          Recommended
        </Badge>
      )}
    </button>
  );
}

function StepHeading({ n, id, children }: { n: number; id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="flex items-center gap-2.5 text-base font-semibold text-foreground">
      <span aria-hidden className="w-7 h-7 shrink-0 rounded-full bg-primary text-primary-foreground text-sm font-bold tabular-nums flex items-center justify-center">
        {n}
      </span>
      {children}
    </h2>
  );
}

function getReleaseForPlatform(catalog: DownloadsCatalog, id: DisplayPlatform, app: MobileApp): PlatformReleaseInfo | null {
  if (id === "ios") return null;
  if (id === "android") return app === "staff" ? catalog.androidStaff : catalog.android;
  return catalog[id];
}

function IosSteps() {
  return (
    <ol className="space-y-2">
      <li className="flex items-start gap-3 p-3 rounded-xl bg-subtle text-sm text-foreground">
        <span aria-hidden className="w-6 h-6 shrink-0 rounded-md bg-brand-100 dark:bg-brand-900 text-brand-800 dark:text-brand-100 text-xs font-bold tabular-nums flex items-center justify-center">
          1
        </span>
        <span className="min-w-0">
          Open this site in <strong>Safari</strong> and tap{" "}
          <strong className="inline-flex items-center gap-1">
            <Share2 aria-hidden className="w-3.5 h-3.5" /> Share
          </strong>{" "}
          in the toolbar.
        </span>
      </li>
      <li className="flex items-start gap-3 p-3 rounded-xl bg-subtle text-sm text-foreground">
        <span aria-hidden className="w-6 h-6 shrink-0 rounded-md bg-brand-100 dark:bg-brand-900 text-brand-800 dark:text-brand-100 text-xs font-bold tabular-nums flex items-center justify-center">
          2
        </span>
        <span className="min-w-0">
          Scroll down and choose{" "}
          <strong className="inline-flex items-center gap-1">
            <PlusSquare aria-hidden className="w-3.5 h-3.5" /> Add to Home Screen
          </strong>
          .
        </span>
      </li>
      <li className="flex items-start gap-3 p-3 rounded-xl bg-subtle text-sm text-foreground">
        <span aria-hidden className="w-6 h-6 shrink-0 rounded-md bg-brand-100 dark:bg-brand-900 text-brand-800 dark:text-brand-100 text-xs font-bold tabular-nums flex items-center justify-center">
          3
        </span>
        <span className="min-w-0">
          Tap <strong>Add</strong> in the top right to put CampusFleet on your home screen.
        </span>
      </li>
    </ol>
  );
}

function PlatformActions({
  platform,
  release,
  testFlightUrl,
  featured,
}: {
  platform: PlatformMeta;
  release: PlatformReleaseInfo | null;
  testFlightUrl: string | null;
  featured: boolean;
}) {
  if (platform.id === "ios") {
    return (
      <div className="space-y-3">
        {testFlightUrl ? (
          <a
            href={testFlightUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonClasses({ variant: featured ? "primary" : "secondary", size: featured ? "lg" : "md", block: true })}
          >
            <Download aria-hidden className="w-4 h-4 shrink-0" />
            <span>Open in TestFlight (iPhone & iPad)</span>
          </a>
        ) : null}
        <IosSteps />
      </div>
    );
  }

  if (!release || release.assets.length === 0) {
    return (
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge tone="warning">
            <Clock aria-hidden className="w-3 h-3" />
            Pending release
          </Badge>
          <span>Installer is not published yet on GitHub Releases.</span>
        </div>
        <a
          href={release?.fallbackUrl ?? DESKTOP_RELEASES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClasses({ variant: featured ? "primary" : "secondary", size: featured ? "lg" : "md", block: featured })}
        >
          <span>Check GitHub Releases</span>
          <ExternalLink aria-hidden className="w-4 h-4" />
        </a>
      </div>
    );
  }

  const published = formatDate(release.publishedAt);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {release.tagName && <Badge tone="success">{release.tagName}</Badge>}
        {published && <span>Released {published}</span>}
      </div>

      <div className="flex flex-col gap-2">
        {release.assets.map((asset, idx) => {
          const size = formatBytes(asset.sizeBytes);
          return (
            <a
              key={asset.url}
              href={asset.url}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonClasses({
                variant: featured && idx === 0 ? "primary" : "secondary",
                size: featured && idx === 0 ? "lg" : "md",
                block: true,
              })}
            >
              <Download aria-hidden className="w-4 h-4 shrink-0" />
              <span className="truncate">{asset.label}</span>
              {size && <span className="text-xs opacity-80 shrink-0 tabular-nums">({size})</span>}
            </a>
          );
        })}
      </div>

      <p className="text-xs text-muted-foreground break-words">
        File: <span className="font-mono">{release.assets.map((a) => a.name).join(" · ")}</span>
      </p>
    </div>
  );
}

export function DownloadAppView({ catalog, account = null }: { catalog: DownloadsCatalog; account?: { role: string } | null }) {
  const router = useRouter();
  const { canInstallNative, isInstalled, promptInstall } = usePWAInstall();
  const [detectedOs, setDetectedOs] = useState<PlatformOs>("unknown");
  const [os, setOs] = useState<DisplayPlatform | null>(null);
  const [pwaInstalling, setPwaInstalling] = useState(false);
  const [pwaDone, setPwaDone] = useState(false);
  const roleApp = recommendedMobileApp(account?.role);
  // `?app=staff` comes from the "wrong app" screen in the phone apps; else the signed-in role decides.
  const [linkApp, setLinkApp] = useState<MobileApp | null>(null);
  const [app, setApp] = useState<MobileApp>(roleApp ?? "student");

  useEffect(() => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    const found = detectOs(nav.userAgent, nav.userAgentData?.platform ?? null, nav.maxTouchPoints ?? 0);
    setDetectedOs(found);
    if (found !== "unknown") setOs(found);
    const fromLink = new URLSearchParams(window.location.search).get("app");
    if (fromLink) {
      const parsed = parseMobileApp(fromLink);
      setLinkApp(parsed);
      setApp(parsed);
    }
  }, []);
  const recommendedApp = linkApp ?? roleApp;

  const chooseApp = (next: MobileApp) => {
    setApp(next);
    const url = new URL(window.location.href);
    if (next === "staff") url.searchParams.set("app", "staff");
    else url.searchParams.delete("app");
    window.history.replaceState(null, "", url.toString());
  };
  const testFlightUrl = app === "staff" ? catalog.iosTestFlightUrlStaff : catalog.iosTestFlightUrl;

  const handleBack = () => {
    if (window.history.length > 1) router.back();
    else router.push("/");
  };

  const handlePwaFallback = async () => {
    setPwaInstalling(true);
    const res = await promptInstall();
    setPwaInstalling(false);
    if (res === "accepted") setPwaDone(true);
  };

  const platform = os ? PLATFORMS.find((p) => p.id === os) ?? null : null;
  const phone = os ? isPhoneOs(os) : false;
  const appMeta = MOBILE_APPS.find((a) => a.id === app)!;
  const downloadTitle = platform
    ? phone
      ? `${appMeta.name} for ${platform.name}`
      : `CampusFleet for ${platform.name}`
    : null;

  return (
    <div className="min-h-dvh bg-background text-foreground flex flex-col">
      <PublicHeader account={account} />

      <main id="main" className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-8">
        <PageHeader
          back={
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors mb-1"
            >
              <ArrowLeft aria-hidden className="w-4 h-4" />
              Back
            </button>
          }
          title="Get CampusFleet"
          description="Pick your device, then download."
        />

        <section aria-labelledby="step-device" className="space-y-3">
          <StepHeading n={1} id="step-device">
            Choose your device
          </StepHeading>
          <div role="radiogroup" aria-labelledby="step-device" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {PLATFORMS.map((p) => (
              <ChoiceCard
                key={p.id}
                selected={os === p.id}
                recommended={detectedOs === p.id}
                icon={p.icon}
                title={p.name}
                line={p.kind}
                onSelect={() => setOs(p.id)}
              />
            ))}
          </div>
        </section>

        {phone && (
          <section aria-labelledby="step-app" className="space-y-3">
            <StepHeading n={2} id="step-app">
              Choose your app
            </StepHeading>
            <div role="radiogroup" aria-labelledby="step-app" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {MOBILE_APPS.map((a) => (
                <ChoiceCard
                  key={a.id}
                  selected={app === a.id}
                  recommended={recommendedApp === a.id}
                  icon={a.icon}
                  title={a.name}
                  line={a.who}
                  onSelect={() => chooseApp(a.id)}
                />
              ))}
            </div>
          </section>
        )}

        <section aria-labelledby="step-download" className="space-y-3">
          <StepHeading n={phone ? 3 : 2} id="step-download">
            Download
          </StepHeading>
          {platform && downloadTitle ? (
            <Card className="space-y-4">
              <div className="flex items-center gap-3 min-w-0">
                <span aria-hidden className="w-11 h-11 shrink-0 rounded-xl bg-primary text-primary-foreground flex items-center justify-center">
                  <platform.icon className="w-5 h-5" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-lg font-bold text-foreground truncate">{downloadTitle}</h3>
                  <p className="text-sm text-muted-foreground">{phone ? appMeta.who : "One desktop app for every role"}</p>
                </div>
              </div>
              <PlatformActions platform={platform} release={getReleaseForPlatform(catalog, platform.id, app)} testFlightUrl={testFlightUrl} featured />
              <p className="text-sm text-muted-foreground">{platform.hint}</p>
            </Card>
          ) : (
            <Card>
              <p className="text-sm text-muted-foreground">Choose your device above to see the download.</p>
            </Card>
          )}
        </section>

        {(pwaDone || (canInstallNative && !isInstalled)) && (
          <Card className="space-y-3">
            {pwaDone ? (
              <Alert tone="success" title="Web app installed">
                You can now launch CampusFleet from your home screen or desktop.
              </Alert>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-foreground">Prefer the browser web app?</h2>
                  <p className="text-xs text-muted-foreground">
                    Install the lightweight web shortcut directly from this browser instead of downloading an installer.
                  </p>
                </div>
                <Button variant="secondary" onClick={handlePwaFallback} loading={pwaInstalling} className="shrink-0">
                  {!pwaInstalling && <CheckCircle2 aria-hidden className="w-4 h-4" />}
                  {pwaInstalling ? "Opening…" : "Install web app"}
                </Button>
              </div>
            )}
          </Card>
        )}

        <div className="flex items-start gap-2.5 rounded-xl border border-border bg-subtle/60 p-3.5 text-xs text-muted-foreground">
          <ShieldCheck aria-hidden className="w-4 h-4 shrink-0 mt-0.5 text-success" />
          <p className="min-w-0">
            Official CampusFleet builds are published directly from GitHub Releases:{" "}
            <a
              href={MOBILE_RELEASES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-foreground"
            >
              mobile releases
            </a>{" "}
            and{" "}
            <a
              href={DESKTOP_RELEASES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-foreground"
            >
              desktop releases
            </a>
            . Only download installers from those verified links.
          </p>
        </div>
      </main>
    </div>
  );
}
