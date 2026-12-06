"use client";

import React from "react";
import { Shield } from "lucide-react";
import { Button, Card, CardHeader, useToast } from "@/components/ui";
import { useTranslation } from "@/components/common/LanguageProvider";
import { Divider, SettingRow } from "./SettingRow";

/** Two-factor and data privacy are not built yet; the buttons say so instead of doing nothing. */
export function PrivacySection() {
  const { t } = useTranslation();
  const toast = useToast();
  const handleNotImplemented = (feature: string) => {
    toast(`${feature} is not currently available for your account type.`, { tone: "info" });
  };

  return (
    <Card>
      <CardHeader title={t("privacySecurity")} icon={<Shield className="w-5 h-5" />} />
      <div className="space-y-5">
        <SettingRow title={t("twoFactorAuth")} description="Add an extra layer of security">
          <Button variant="secondary" onClick={() => handleNotImplemented("Advanced Security")} aria-label={`${t("twoFactorAuth")}: manage`}>
            Manage
          </Button>
        </SettingRow>
        <Divider />
        <SettingRow title={t("dataPrivacy")} description="Manage your data privacy settings">
          <Button variant="secondary" onClick={() => handleNotImplemented("Advanced Security")} aria-label={`${t("dataPrivacy")}: manage`}>
            Manage
          </Button>
        </SettingRow>
      </div>
    </Card>
  );
}
