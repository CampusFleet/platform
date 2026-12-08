"use client";

import React, { useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { Card, CardHeader } from "@/components/ui";
import { useTranslation } from "@/components/common/LanguageProvider";
import { Divider, SettingRow, Toggle } from "./SettingRow";
import { PushNotificationsRow } from "./PushNotificationsRow";

/** Push on this phone (PushNotificationsRow) + email preferences: cached in localStorage, loaded from and saved to /api/users/notifications. */
export function NotificationsSection({ currentUser, email }: { currentUser: unknown; email: string | null }) {
  const { t } = useTranslation();
  const [allEmails, setAllEmails] = useState(true);
  const [notifDefault, setNotifDefault] = useState(true);
  const [notifTrip, setNotifTrip] = useState(true);
  const [notifBilling, setNotifBilling] = useState(true);
  const [notifGeneral, setNotifGeneral] = useState(true);
  const [notifLoading, setNotifLoading] = useState(true);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("campusfleet_notif_prefs");
      if (saved) {
        const prefs = JSON.parse(saved);
        setAllEmails(prefs.allEmails ?? true);
        setNotifDefault(prefs.notifDefault ?? true);
        setNotifTrip(prefs.notifTrip ?? true);
        setNotifBilling(prefs.notifBilling ?? true);
        setNotifGeneral(prefs.notifGeneral ?? true);
      }
    } catch {}

    const fetchPrefs = async () => {
      try {
        const res = await fetch("/api/users/notifications");
        const data = await res.json();
        if (data.success && data.preferences && Object.keys(data.preferences).length > 0) {
          const p = data.preferences;
          if (p.allEmails !== undefined) setAllEmails(p.allEmails);
          if (p.notifDefault !== undefined) setNotifDefault(p.notifDefault);
          if (p.notifTrip !== undefined) setNotifTrip(p.notifTrip);
          if (p.notifBilling !== undefined) setNotifBilling(p.notifBilling);
          if (p.notifGeneral !== undefined) setNotifGeneral(p.notifGeneral);

          localStorage.setItem("campusfleet_notif_prefs", JSON.stringify(p));
        }
      } catch (err) {
        console.error("Failed to load notif prefs", err);
      } finally {
        setNotifLoading(false);
      }
    };

    if (currentUser) {
      fetchPrefs();
    } else {
      setNotifLoading(false);
    }
  }, [currentUser]);

  const saveNotifPrefs = async (prefs: any) => {
    localStorage.setItem("campusfleet_notif_prefs", JSON.stringify(prefs));
    try {
      await fetch("/api/users/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(prefs),
      });
    } catch (err) {
      console.error("Failed to save notif prefs", err);
    }
  };

  const handleAllEmailsToggle = (checked: boolean) => {
    setAllEmails(checked);
    setNotifDefault(checked);
    setNotifTrip(checked);
    setNotifBilling(checked);
    setNotifGeneral(checked);
    saveNotifPrefs({
      allEmails: checked,
      notifDefault: checked,
      notifTrip: checked,
      notifBilling: checked,
      notifGeneral: checked,
    });
  };

  const handleSingleToggle = (key: string, checked: boolean) => {
    const newPrefs = {
      allEmails,
      notifDefault,
      notifTrip,
      notifBilling,
      notifGeneral,
      [key]: checked,
    };

    if (key === "notifDefault") setNotifDefault(checked);
    if (key === "notifTrip") setNotifTrip(checked);
    if (key === "notifBilling") setNotifBilling(checked);
    if (key === "notifGeneral") setNotifGeneral(checked);

    saveNotifPrefs(newPrefs);
  };

  const categoriesDisabled = !allEmails || notifLoading;
  const categories: { key: string; label: string; value: boolean }[] = [
    { key: "notifDefault", label: t("default"), value: notifDefault },
    { key: "notifTrip", label: t("tripUpdates"), value: notifTrip },
    { key: "notifBilling", label: t("billingAlerts"), value: notifBilling },
    { key: "notifGeneral", label: t("generalNotice"), value: notifGeneral },
  ];

  return (
    <Card>
      <CardHeader title={t("notifications")} icon={<Bell className="w-5 h-5" />} />
      <div className="space-y-5">
        <PushNotificationsRow />
        <Divider />
        <SettingRow
          title={t("emailNotifications")}
          description={email ? `Manage which emails you receive at ${email}.` : "Manage which emails you receive."}
        >
          <Toggle label={t("emailNotifications")} checked={allEmails} onChange={() => handleAllEmailsToggle(!allEmails)} />
        </SettingRow>

        <Divider />

        <div aria-busy={notifLoading || undefined}>
          <h3 className="text-sm font-semibold text-foreground">{t("emailCategories")}</h3>
          <p className="text-sm text-muted-foreground mt-0.5 mb-3">
            {allEmails
              ? "Turn off a category to stop those emails while keeping the others."
              : "Turn on email notifications above to choose categories."}
          </p>
          <ul className="divide-y divide-border">
            {categories.map((c) => (
              <li key={c.key} className="flex items-center justify-between gap-3 py-1 min-w-0">
                <span className="text-sm text-foreground min-w-0 truncate">{c.label}</span>
                <Toggle label={c.label} checked={c.value} disabled={categoriesDisabled} onChange={() => handleSingleToggle(c.key, !c.value)} />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Card>
  );
}
