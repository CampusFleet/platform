"use client";

import React from "react";
import { Database, Download, RefreshCw, Trash } from "lucide-react";
import { Badge, Button, Card, CardHeader, LinkButton, useConfirm } from "@/components/ui";
import { useTranslation } from "@/components/common/LanguageProvider";
import { Divider, SettingRow } from "./SettingRow";

/** Install, update, and local cache controls. */
export function DataSection() {
  const { t } = useTranslation();
  const confirm = useConfirm();

  const handleClearCache = async () => {
    const ok = await confirm({
      title: "Clear local data?",
      message: "This removes everything CampusFleet saved on this device. You will need to sign in again.",
      confirmLabel: "Clear and sign out",
      destructive: true,
    });
    if (!ok) return;
    localStorage.clear();
    sessionStorage.clear();
    window.location.href = "/";
  };

  return (
    <Card>
      <CardHeader title={t("dataStorage")} icon={<Database className="w-5 h-5" />} />
      <div className="space-y-5">
        <SettingRow
          tour="settings-install-why"
          title={t("installApp")}
          description="Download CampusFleet for Android, Windows, macOS, or Linux, or add it on iPhone."
        >
          <LinkButton href="/download" variant="secondary" data-tour="settings-install-button">
            <Download aria-hidden className="w-4 h-4" />
            {t("installApp")}
          </LinkButton>
        </SettingRow>

        <Divider />

        <SettingRow title="Get latest update" description="Reload the app and fetch the newest version">
          <Button variant="secondary" onClick={() => window.location.reload()}>
            <RefreshCw aria-hidden className="w-4 h-4" />
            {t("updateNow")}
          </Button>
        </SettingRow>

        <Divider />

        <SettingRow title="Clear chat cache" description="Remove local search index, previews, and decrypted caches on this device">
          <Badge>Not available yet</Badge>
        </SettingRow>

        <Divider />

        <SettingRow title={t("clearCache")} description="Clear all cached data on this device. You will be signed out.">
          <Button variant="secondary" onClick={handleClearCache} className="text-danger">
            <Trash aria-hidden className="w-4 h-4" />
            {t("clearCache")}
          </Button>
        </SettingRow>
      </div>
    </Card>
  );
}
