"use client";

import React, { useState } from "react";
import { AlertTriangle, Check, Download, Trash } from "lucide-react";
import { Alert, Button, Card, CardHeader, Field, Input, Sheet, useToast } from "@/components/ui";
import { store } from "@/lib/client-store";
import { clearClientUserData } from "@/lib/clear-user-data";
import { useTranslation } from "@/components/common/LanguageProvider";
import { Divider, SettingRow } from "./SettingRow";

/** Data export and permanent account deletion (typed "DELETE" confirmation, DELETE /api/auth/delete-account). */
export function DangerZoneSection({ currentUser }: { currentUser: any }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isExportingData, setIsExportingData] = useState(false);

  const confirmed = deleteConfirmation.trim().toUpperCase() === "DELETE";

  const handleExportData = () => {
    setIsExportingData(true);
    try {
      const activeStudent = store.getStudents().find((s) => s.userId === currentUser?.id || s.id === currentUser?.id);
      const userBookings = store.getBookings().filter((b) => b.studentId === activeStudent?.id || (b as any).userId === currentUser?.id);
      const exportPayload = {
        exportedAt: new Date().toISOString(),
        institution: "CampusFleet Transit Network",
        user: {
          id: currentUser?.id,
          name: currentUser?.fullName || (currentUser as any)?.name,
          email: currentUser?.email,
          role: currentUser?.role,
        },
        studentProfile: activeStudent || null,
        recentBookings: userBookings,
      };

      const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(exportPayload, null, 2));
      const downloadAnchor = document.createElement("a");
      downloadAnchor.setAttribute("href", dataStr);
      downloadAnchor.setAttribute("download", `campusfleet_transit_archive_${currentUser?.id || "user"}.json`);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();

      toast("Your data archive has been downloaded.", { tone: "success" });
    } catch (err: any) {
      toast(err?.message || "Failed to export transit archive", { tone: "error" });
    } finally {
      setIsExportingData(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!confirmed) {
      toast("Type DELETE to confirm account deletion.", { tone: "info" });
      return;
    }

    setIsDeleting(true);
    try {
      const res = await fetch("/api/auth/delete-account", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to delete account");

      store.wipeAllData();
      await clearClientUserData();

      toast("Your account and all transit data have been permanently deleted.", { tone: "success" });

      // Short delay to let the user see the success feedback before redirecting
      setTimeout(() => {
        window.location.replace("/account-deleted");
      }, 500);
    } catch (err: any) {
      console.error(err);
      toast(err?.message || "An error occurred while deleting your account.", { tone: "error" });
      setIsDeleting(false);
    }
  };

  return (
    <Card className="border-danger/40">
      <CardHeader
        title={t("dangerZone")}
        subtitle="Actions here can't be undone"
        icon={<AlertTriangle className="w-5 h-5" />}
      />
      <div className="space-y-5">
        <SettingRow
          title="Export your data"
          description="Download a JSON file with your profile, passes and bookings. Do this before deleting your account."
        >
          <Button variant="secondary" onClick={handleExportData} loading={isExportingData}>
            {!isExportingData && <Download aria-hidden className="w-4 h-4" />}
            Download archive
          </Button>
        </SettingRow>

        <Divider />

        <SettingRow
          tone="danger"
          title={t("deleteAccount")}
          description="Permanently erase your identity, transit allocations, seat reservations and boarding pass. There is no recovery once deleted."
        >
          <Button
            variant="danger"
            onClick={() => {
              setDeleteConfirmation("");
              setShowDeleteModal(true);
            }}
          >
            <Trash aria-hidden className="w-4 h-4" />
            {t("deleteAccount")}…
          </Button>
        </SettingRow>
      </div>

      <Sheet
        open={showDeleteModal}
        onClose={() => !isDeleting && setShowDeleteModal(false)}
        title="Delete your account permanently?"
        role="alertdialog"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => setShowDeleteModal(false)} disabled={isDeleting}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleDeleteAccount} disabled={!confirmed} loading={isDeleting}>
              {!isDeleting && <Trash aria-hidden className="w-4 h-4" />}
              {isDeleting ? t("deleting") : t("permanentlyDelete")}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Alert tone="danger" title="This can't be undone. These will be erased:">
            <ul className="list-disc pl-4 space-y-1 mt-1">
              <li>Student and staff identity, credentials and guardian details</li>
              <li>Bus reservations, QR passes and seat allocations</li>
              <li>Boarding history, stop preferences and RFID card links</li>
              <li>You will be signed out on all devices</li>
            </ul>
          </Alert>
          <Field
            label="To confirm, type DELETE"
            hint={
              confirmed ? (
                <span className="inline-flex items-center gap-1 text-success font-medium">
                  <Check aria-hidden className="w-4 h-4" /> Confirmed
                </span>
              ) : undefined
            }
          >
            <Input
              type="text"
              value={deleteConfirmation}
              onChange={(e) => setDeleteConfirmation(e.target.value)}
              placeholder="DELETE"
              disabled={isDeleting}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              autoFocus
            />
          </Field>
        </div>
      </Sheet>
    </Card>
  );
}
