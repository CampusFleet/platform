"use client";

import React, { useState } from "react";
import { ArrowRight, Check, Search } from "lucide-react";
import type { Bus, Student } from "@/lib/types";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { Badge, Button, Field, Input, Select, Sheet, cn } from "@/components/ui";

export function StudentPhotoBadge({
  photoUrl,
  name,
  className = "w-7 h-7 rounded-lg",
}: {
  photoUrl?: string | null;
  name: string;
  className?: string;
}) {
  const [hasError, setHasError] = useState(false);
  const safeUrl = getSafePhotoUrl(photoUrl);

  const initials = (name || "S")
    .split(" ")
    .filter(Boolean)
    .map((n) => n[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  if (!safeUrl || hasError) {
    return (
      <div aria-hidden className={cn(className, "flex items-center justify-center bg-brand-50 dark:bg-brand-950/60 text-primary font-semibold text-xs select-none shrink-0")}>
        {initials || "S"}
      </div>
    );
  }

  // eslint-disable-next-line @next/next/no-img-element
  return <img src={safeUrl} alt="" onError={() => setHasError(true)} className={cn(className, "object-cover bg-subtle shrink-0 border border-border")} />;
}

export function RfidAssignSheet({
  open,
  cardUid,
  results,
  selected,
  onSelect,
  search,
  setSearch,
  studentIdInput,
  setStudentIdInput,
  isSubmitting,
  onConfirm,
  onClose,
}: {
  open: boolean;
  cardUid: string;
  results: Student[];
  selected: Student | null;
  onSelect: (s: Student) => void;
  search: string;
  setSearch: (v: string) => void;
  studentIdInput: string;
  setStudentIdInput: (v: string) => void;
  isSubmitting: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={
        <>
          Assign card <span className="font-mono text-primary">{cardUid}</span>
        </>
      }
      className="sm:max-w-lg"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onConfirm} loading={isSubmitting} disabled={!selected}>
            {!isSubmitting && <Check aria-hidden className="w-4 h-4" />}
            Assign card
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Search students" hint="Name, email, student ID or course">
          <div className="relative">
            <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input type="search" autoComplete="off" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Type to search" className="pl-9" />
          </div>
        </Field>

        <ul className="max-h-60 overflow-y-auto divide-y divide-border border border-border rounded-xl" aria-label="Students">
          {results.length === 0 && <li className="p-4 text-center text-sm text-muted-foreground">No students match.</li>}
          {results.map((stu) => {
            const isSelected = selected?.id === stu.id;
            return (
              <li key={stu.id}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelect(stu)}
                  className={cn(
                    "w-full min-h-11 p-2.5 flex items-center justify-between gap-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    isSelected ? "bg-brand-50 dark:bg-brand-950/60" : "hover:bg-subtle"
                  )}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <StudentPhotoBadge photoUrl={stu.photoUrl} name={stu.fullName} className="w-8 h-8 rounded-lg" />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-foreground truncate">{stu.fullName}</span>
                      <span className="block text-xs text-muted-foreground truncate">
                        ID: {stu.studentIdCode || "Not set"}
                        {stu.email ? ` · ${stu.email}` : ""}
                        {stu.className || stu.department ? ` · ${stu.className || stu.department}` : ""}
                      </span>
                    </span>
                  </span>
                  {isSelected && <Check aria-label="Selected" className="w-4 h-4 text-primary shrink-0" />}
                </button>
              </li>
            );
          })}
        </ul>

        {selected && (
          <Field label="Student ID">
            <Input type="text" autoComplete="off" value={studentIdInput} onChange={(e) => setStudentIdInput(e.target.value)} placeholder="230111075" />
          </Field>
        )}
      </div>
    </Sheet>
  );
}

export function RfidManualUidSheet({
  open,
  value,
  setValue,
  onNext,
  onClose,
}: {
  open: boolean;
  value: string;
  setValue: (v: string) => void;
  onNext: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Enter card UID"
      className="sm:max-w-sm"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="rfid-manual-uid-form">
            Next: choose student
            <ArrowRight aria-hidden className="w-4 h-4" />
          </Button>
        </div>
      }
    >
      <form
        id="rfid-manual-uid-form"
        onSubmit={(e) => {
          e.preventDefault();
          onNext();
        }}
      >
        <Field label="Card UID (hexadecimal)">
          <Input
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={value}
            onChange={(e) => setValue(e.target.value.toUpperCase())}
            placeholder="23BDEB2C"
            className="font-mono"
            autoFocus
          />
        </Field>
      </form>
    </Sheet>
  );
}

export function RfidDeviceSheet({
  open,
  hardwareStatus,
  isHardwareActive,
  buses,
  selectedBus,
  onSelectBus,
  deviceIdInput,
  setDeviceIdInput,
  isSaving,
  onSave,
  onClose,
}: {
  open: boolean;
  hardwareStatus: { deviceId: string; busId: number } | null;
  isHardwareActive: boolean;
  buses: Bus[];
  selectedBus: number;
  onSelectBus: (busId: number, fromList: boolean) => void;
  deviceIdInput: string;
  setDeviceIdInput: (v: string) => void;
  isSaving: boolean;
  onSave: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Reader to bus pairing" className="sm:max-w-xl">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">Pair ESP32 readers with buses without reflashing the firmware.</p>

        {hardwareStatus && (
          <div className="p-3 rounded-xl bg-subtle border border-border flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-foreground flex items-center gap-2 min-w-0">
              <Badge tone={isHardwareActive ? "green" : "amber"} dot={isHardwareActive}>
                {isHardwareActive ? "Online" : "Offline"}
              </Badge>
              <span className="truncate">
                Latest device: <span className="font-mono">{hardwareStatus.deviceId}</span>
              </span>
            </p>
            <Button size="sm" variant="secondary" className="h-11 sm:h-9" onClick={() => setDeviceIdInput(hardwareStatus.deviceId)}>
              Use this device ID
            </Button>
          </div>
        )}

        <div className="p-3 rounded-xl border border-border space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Bus">
              <Select value={selectedBus > 0 ? String(selectedBus) : ""} onChange={(e) => onSelectBus(e.target.value ? Number(e.target.value) : -1, false)}>
                <option value="">Choose a bus</option>
                {buses.map((b) => (
                  <option key={b.id} value={String(b.id)}>
                    Bus {b.busNumber} ({b.registrationNo}) · {b.rfidDeviceId ? b.rfidDeviceId : "Not paired"}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="ESP32 device ID / MAC">
              <Input
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={deviceIdInput}
                onChange={(e) => setDeviceIdInput(e.target.value)}
                placeholder="24:6F:28:AB:12:CD"
                className="font-mono"
              />
            </Field>
          </div>
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
            <Button variant="ghost" className="text-danger" onClick={() => setDeviceIdInput("")}>
              Clear reader
            </Button>
            <Button onClick={onSave} loading={isSaving} disabled={!selectedBus}>
              {!isSaving && <Check aria-hidden className="w-4 h-4" />}
              Save pairing
            </Button>
          </div>
        </div>

        <section aria-labelledby="rfid-reader-registry" className="space-y-2">
          <h3 id="rfid-reader-registry" className="text-sm font-semibold text-foreground">
            Readers by bus ({buses.length})
          </h3>
          <ul className="border border-border rounded-xl divide-y divide-border max-h-64 overflow-y-auto">
            {buses.map((b) => {
              const isLive = isHardwareActive && hardwareStatus?.busId === b.id;
              return (
                <li key={b.id} className="p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">
                      Bus {b.busNumber} <span className="text-xs text-muted-foreground font-normal">{b.registrationNo}</span>
                    </p>
                    <p className="text-xs flex flex-wrap items-center gap-1.5 mt-0.5">
                      {b.rfidDeviceId ? <span className="font-mono text-foreground">{b.rfidDeviceId}</span> : <span className="text-muted-foreground">Not paired</span>}
                      {isLive ? (
                        <Badge tone="green" dot>
                          Live now
                        </Badge>
                      ) : b.rfidDeviceId ? (
                        <Badge>Standby</Badge>
                      ) : null}
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" className="h-11 sm:h-9 shrink-0" onClick={() => onSelectBus(b.id, true)} aria-label={`Edit reader for bus ${b.busNumber}`}>
                    Edit
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </Sheet>
  );
}
