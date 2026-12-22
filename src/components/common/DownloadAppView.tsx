"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Apple,
  ArrowLeft,
  BusFront,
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
  type LucideIcon,
} from "lucide-react";
import { Alert, Badge, Button, Card, LinkButton, PageHeader, buttonClasses, cn } from "@/components/ui";
import { ThemeToggle } from "@/components/common/ThemeToggle";
import { usePWAInstall } from "@/lib/usePWAInstall";
import {
  DESKTOP_RELEASES_URL,
  MOBILE_RELEASES_URL,
  detectOs,
  formatBytes,
  type DownloadsCatalog,
  type PlatformOs,
  type PlatformReleaseInfo,
} from "@/lib/downloads";

type DisplayPlatform = Exclude<PlatformOs, "unknown">;

interface PlatformMeta {
  id: DisplayPlatform;
  name: string;
  subtitle: string;
  hint: string;
  icon: LucideIcon;
}

const PLATFORMS: PlatformMeta[] = [
  {
    id: "android",
    name: "Android (Phone & Tablet)",
    subtitle: "Mobile app · APK installer",
    hint: "Works on both Android phones and tablets. Open the downloaded APK and allow installs from your browser if prompted. Updates appear inside the app.",
    icon: Smartphone,
  },
  {
    id: "windows",
    name: "Windows",
    subtitle: "Desktop app · Windows 10/11",
    hint: "Run the .exe installer to add CampusFleet to your Start menu. Auto-updates via GitHub Releases.",
    icon: Monitor,
  },
  {
    id: "macos",
    name: "macOS",
    subtitle: "Desktop app · Apple Silicon & Intel",
    hint: "Choose Apple Silicon (M1–M4) or Intel Mac, drag CampusFleet to Applications. Because builds are ad-hoc signed, right-click → Open (or System Settings → Privacy & Security → Open Anyway) on first launch.",
    icon: Laptop,
  },
  {
    id: "linux",
    name: "Linux",
    subtitle: "Desktop app · AppImage",
    hint: "Allow the file to run as a program (or run chmod +x) and launch the AppImage directly.",
    icon: Terminal,
  },
  {
    id: "ios",
    name: "iPhone & iPad",
    subtitle: "Native iOS/iPadOS · TestFlight & Web app",
    hint: "iPhone and iPad responsive layouts (including Split View) are ready. While awaiting Apple Developer / TestFlight publishing, install CampusFleet from Safari for full-screen access and alerts (iOS 16.4+).",
    icon: Apple,
  },
];

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" }).format(new Date(parsed));
}

function getReleaseForPlatform(catalog: DownloadsCatalog, id: DisplayPlatform): PlatformReleaseInfo | null {
  if (id === "ios") return null;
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

export function DownloadAppView({ catalog }: { catalog: DownloadsCatalog }) {
  const router = useRouter();
  const { canInstallNative, isInstalled, promptInstall } = usePWAInstall();
  const [detectedOs, setDetectedOs] = useState<PlatformOs>("unknown");
  const [pwaInstalling, setPwaInstalling] = useState(false);
  const [pwaDone, setPwaDone] = useState(false);

  useEffect(() => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    setDetectedOs(detectOs(nav.userAgent, nav.userAgentData?.platform ?? null, nav.maxTouchPoints ?? 0));
  }, []);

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

  const featuredMeta = detectedOs === "unknown" ? null : PLATFORMS.find((p) => p.id === detectedOs) ?? null;
  const otherPlatforms = featuredMeta ? PLATFORMS.filter((p) => p.id !== featuredMeta.id) : PLATFORMS;

  return (
    <div className="min-h-dvh bg-background text-foreground flex flex-col">
      <header className="sticky top-0 z-30 border-b border-border bg-card/85 backdrop-blur-md pt-[env(safe-area-inset-top)]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-2">
          <Link href="/" className="inline-flex items-center gap-2 min-w-0 font-bold text-foreground">
            <span aria-hidden className="w-8 h-8 rounded-lg bg-primary text-primary-foreground flex items-center justify-center shrink-0">
              <BusFront className="w-4 h-4" />
            </span>
            <span className="truncate">CampusFleet</span>
          </Link>
          <div className="flex items-center gap-2 shrink-0">
            <LinkButton href="/login" variant="ghost" size="sm">
              Sign in
            </LinkButton>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main id="main" className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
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
          title="Get the CampusFleet app"
          description="Install the mobile or desktop app for faster access, bus alerts, and your digital pass."
        />

        {featuredMeta && (
          <Card className="border-primary/40 bg-brand-50/40 dark:bg-brand-950/30 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div aria-hidden className="w-11 h-11 shrink-0 rounded-xl bg-primary text-primary-foreground flex items-center justify-center">
                  <featuredMeta.icon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <Badge tone="brand" dot className="mb-1.5">
                    Recommended for your device
                  </Badge>
                  <h2 className="text-lg font-bold text-foreground">{featuredMeta.name}</h2>
                  <p className="text-sm text-muted-foreground">{featuredMeta.subtitle}</p>
                </div>
              </div>
            </div>

            <PlatformActions
              platform={featuredMeta}
              release={getReleaseForPlatform(catalog, featuredMeta.id)}
              testFlightUrl={catalog.iosTestFlightUrl}
              featured
            />

            <p className="text-xs text-muted-foreground">{featuredMeta.hint}</p>
          </Card>
        )}

        <section aria-labelledby="all-platforms-heading" className="space-y-3">
          <h2 id="all-platforms-heading" className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            {featuredMeta ? "Other platforms" : "Choose your platform"}
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {otherPlatforms.map((platform) => {
              const Icon = platform.icon;
              return (
                <Card key={platform.id} className={cn("flex flex-col gap-4", platform.id === "ios" && "md:col-span-2")}>
                  <div className="flex items-start gap-3 min-w-0">
                    <div aria-hidden className="w-10 h-10 shrink-0 rounded-xl bg-subtle text-foreground flex items-center justify-center">
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-foreground">{platform.name}</h3>
                      <p className="text-xs text-muted-foreground">{platform.subtitle}</p>
                    </div>
                  </div>

                  <PlatformActions
                    platform={platform}
                    release={getReleaseForPlatform(catalog, platform.id)}
                    testFlightUrl={catalog.iosTestFlightUrl}
                    featured={false}
                  />

                  <p className="text-xs text-muted-foreground mt-auto">{platform.hint}</p>
                </Card>
              );
            })}
          </div>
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
