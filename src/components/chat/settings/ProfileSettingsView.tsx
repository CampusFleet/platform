"use client";

import React, { useState } from "react";
import { Check } from "lucide-react";
import { Button, Field, Input } from "@/components/ui";
import { SettingsHeader } from "./SettingsHeader";
import { getInitials } from "@/types/chat";

interface ProfileSettingsViewProps {
  fullName: string;
  about: string;
  onSave: (updates: { about: string }) => Promise<boolean | void>;
  onBack: () => void;
}

export function ProfileSettingsView({
  fullName,
  about: initialAbout,
  onSave,
  onBack,
}: ProfileSettingsViewProps) {
  const [about, setAbout] = useState(
    initialAbout || "Hey there! I am using CampusFleet Chat."
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);

  const maxChars = 140;

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSave({ about: about.trim() });
      setIsSaved(true);
      setTimeout(() => setIsSaved(false), 2000);
    } finally {
      setIsSaving(false);
    }
  };

  const initials = getInitials(fullName || "Your name");

  return (
    <div className="flex flex-col h-full bg-card overflow-y-auto">
      <SettingsHeader title="Profile" onBack={onBack} />

      <div className="p-4 sm:p-6 flex flex-col items-center flex-1 max-w-sm w-full mx-auto">
        <span aria-hidden className="w-20 h-20 rounded-full bg-brand-100 dark:bg-brand-900 text-primary flex items-center justify-center font-bold text-2xl mb-3">
          {initials}
        </span>
        <p className="text-base font-semibold text-foreground mb-6 text-center break-words">{fullName || "Your name"}</p>

        <Field label="About" hint={`${about.length}/${maxChars}`} className="w-full mb-6">
          <Input type="text" autoComplete="off" maxLength={maxChars} value={about} onChange={(e) => setAbout(e.target.value)} />
        </Field>

        <div className="w-full mt-auto pt-4">
          <Button block loading={isSaving} onClick={handleSave} variant={isSaved ? "success" : "primary"}>
            {isSaving ? "Saving…" : isSaved ? (
              <>
                <Check aria-hidden className="w-4 h-4" /> Saved
              </>
            ) : (
              "Save"
            )}
          </Button>
          <p role="status" className="sr-only">{isSaved ? "Profile saved" : ""}</p>
        </div>
      </div>
    </div>
  );
}
