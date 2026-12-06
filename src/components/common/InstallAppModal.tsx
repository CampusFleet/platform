"use client";

import React, { useState, useEffect } from "react";
import { Download, Monitor, MoreVertical, PlusSquare, Share2, Smartphone } from "lucide-react";
import { Alert, Button, Segmented, Sheet } from "@/components/ui";

interface InstallAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  canInstallNative?: boolean;
  onPromptInstall?: () => Promise<"accepted" | "dismissed" | "modal_needed">;
  isIOS?: boolean;
  isAndroid?: boolean;
}

type Tab = "ios" | "android" | "desktop";

const STEPS: Record<Tab, { heading: string; steps: React.ReactNode[] }> = {
  ios: {
    heading: "On iPhone or iPad (Safari)",
    steps: [
      <>
        Open <strong>Safari</strong> and tap <strong className="inline-flex items-center gap-1"><Share2 aria-hidden className="w-4 h-4" /> Share</strong> in the bottom bar.
      </>,
      <>
        Scroll down and tap <strong className="inline-flex items-center gap-1"><PlusSquare aria-hidden className="w-4 h-4" /> Add to Home Screen</strong>.
      </>,
      <>
        Tap <strong>Add</strong> in the top right. The CampusFleet icon appears on your home screen.
      </>,
    ],
  },
  android: {
    heading: "On Android (Chrome)",
    steps: [
      <>
        Tap the <strong className="inline-flex items-center gap-1"><MoreVertical aria-hidden className="w-4 h-4" /> menu</strong> in the top right of Chrome.
      </>,
      <>
        Choose <strong className="inline-flex items-center gap-1"><Download aria-hidden className="w-4 h-4" /> Install app</strong> or <strong>Add to Home screen</strong>.
      </>,
      <>
        Tap <strong>Install</strong> to confirm.
      </>,
    ],
  },
  desktop: {
    heading: "On a computer (Chrome, Edge, Brave)",
    steps: [
      <>Look at the right end of the address bar.</>,
      <>
        Click the <strong className="inline-flex items-center gap-1"><Download aria-hidden className="w-4 h-4" /> Install CampusFleet</strong> icon.
      </>,
      <>
        Click <strong>Install</strong>. CampusFleet opens in its own window.
      </>,
    ],
  },
};

export function InstallAppModal({
  isOpen,
  onClose,
  canInstallNative = false,
  onPromptInstall,
  isIOS = false,
  isAndroid = false,
}: InstallAppModalProps) {
  // Default tab based on device detection
  const [selectedTab, setSelectedTab] = useState<Tab>(isIOS ? "ios" : isAndroid ? "android" : "desktop");
  const [isInstalling, setIsInstalling] = useState(false);
  const [installSuccess, setInstallSuccess] = useState(false);

  useEffect(() => {
    if (isIOS) setSelectedTab("ios");
    else if (isAndroid) setSelectedTab("android");
    else setSelectedTab("desktop");
  }, [isIOS, isAndroid]);

  const handleNativeInstall = async () => {
    if (!onPromptInstall) return;
    setIsInstalling(true);
    const result = await onPromptInstall();
    setIsInstalling(false);
    if (result === "accepted") {
      setInstallSuccess(true);
      setTimeout(() => {
        onClose();
      }, 2500);
    }
  };

  const current = STEPS[selectedTab];

  return (
    <Sheet
      open={isOpen}
      onClose={onClose}
      title="Install CampusFleet"
      className="sm:max-w-lg"
      footer={
        <div className="flex justify-end">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">Add CampusFleet to your home screen so your pass and bus are one tap away.</p>

        {canInstallNative && !installSuccess && (
          <Button block size="lg" onClick={handleNativeInstall} loading={isInstalling}>
            {!isInstalling && <Download aria-hidden className="w-5 h-5" />}
            {isInstalling ? "Opening install dialog…" : "Install now"}
          </Button>
        )}

        {installSuccess && (
          <Alert tone="success" title="Installed">
            You can now open CampusFleet from your home screen.
          </Alert>
        )}

        <Segmented<Tab>
          label="Device"
          value={selectedTab}
          onChange={setSelectedTab}
          options={[
            { value: "ios", label: <span className="inline-flex items-center gap-1.5"><Smartphone aria-hidden className="w-4 h-4" />iPhone</span> },
            { value: "android", label: <span className="inline-flex items-center gap-1.5"><Smartphone aria-hidden className="w-4 h-4" />Android</span> },
            { value: "desktop", label: <span className="inline-flex items-center gap-1.5"><Monitor aria-hidden className="w-4 h-4" />Computer</span> },
          ]}
        />

        <section aria-labelledby="install-steps-heading" className="space-y-2">
          <h3 id="install-steps-heading" className="text-sm font-semibold text-foreground">
            {current.heading}
          </h3>
          <ol className="space-y-2">
            {current.steps.map((step, i) => (
              <li key={i} className="flex items-start gap-3 p-3 rounded-xl bg-subtle text-sm text-foreground">
                <span aria-hidden className="w-7 h-7 shrink-0 rounded-lg bg-brand-100 dark:bg-brand-900 text-brand-800 dark:text-brand-100 text-xs font-bold tabular-nums flex items-center justify-center">
                  {i + 1}
                </span>
                <span className="pt-0.5 min-w-0">{step}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </Sheet>
  );
}
