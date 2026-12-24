"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Cpu, Plus, Radio, Settings } from "lucide-react";
import type { Student, Stop, Route, Bus } from "@/lib/types";
import { Alert, Badge, Button, PageHeader, useConfirm, useToast } from "@/components/ui";
import { RfidCardList } from "./RfidCardList";
import { RfidAssignSheet, RfidDeviceSheet, RfidManualUidSheet, StudentPhotoBadge } from "./RfidCardSheets";
import { useAttendancePolicy, PolicyStandbyScreen } from "@/lib/attendance";
import { guideHref } from "@/lib/guides/guide-href";

export interface RfidCardIssuanceViewProps {
  initialStudents?: Student[];
  initialStops?: Stop[];
  initialRoutes?: Route[];
  initialBuses?: Bus[];
}

export interface DetectedCard {
  rfidCardId: string;
  busId: number;
  busNumber?: number;
  deviceId?: string;
  scannedAt: string;
}

interface HardwareStatus {
  deviceId: string;
  busId: number;
  busNumber: number;
  isMapped: boolean;
  lastSeen: string;
}

export default function RfidCardIssuanceView({
  initialStudents = [],
  initialStops = [],
  initialRoutes = [],
  initialBuses = [],
}: RfidCardIssuanceViewProps) {
  const helpHref = guideHref((usePathname() || "").split("/")[1] || "");
  const [students, setStudents] = useState<Student[]>(initialStudents);
  const [stops] = useState<Stop[]>(initialStops);
  const [routes] = useState<Route[]>(initialRoutes);
  const [buses, setBuses] = useState<Bus[]>(initialBuses);
  const { mode: policyMode, rules: policyRules } = useAttendancePolicy();
  // Transit settings are in the engineer portal only (one role, one portal).
  const transitHref = (usePathname() || "").startsWith("/engineer") ? "/engineer/transit" : null;

  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  // Unassigned cards detected by ESP32 (newest first)
  const [unmappedCards, setUnmappedCards] = useState<DetectedCard[]>([]);
  const [hardwareStatus, setHardwareStatus] = useState<HardwareStatus | null>(null);
  const [isPolling, setIsPolling] = useState(true);
  const [lastPollTime, setLastPollTime] = useState<Date>(new Date());

  // Search & Filter state
  const [filterQuery, setFilterQuery] = useState("");
  const [activeTab, setActiveTab] = useState<"ALL" | "DETECTED" | "ASSIGNED">("ALL");

  // Assignment Modal State
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [activeCardToAssign, setActiveCardToAssign] = useState<string>("");
  const [selectedStudentForAssign, setSelectedStudentForAssign] = useState<Student | null>(null);
  const [studentSearchInput, setStudentSearchInput] = useState("");
  const [studentIdInput, setStudentIdInput] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Manual Add Card Modal State
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [manualUidInput, setManualUidInput] = useState("");

  // Device-to-Bus Pairing Modal State
  const [deviceModalOpen, setDeviceModalOpen] = useState(false);
  const [selectedBusForDevice, setSelectedBusForDevice] = useState<number>(-1);
  const [deviceIdInput, setDeviceIdInput] = useState<string>("");
  const [isSavingDevice, setIsSavingDevice] = useState(false);

  // Toast notification
  const toast = useToast();
  const confirmDialog = useConfirm();

  const showToast = (type: "success" | "error" | "info", message: string) => {
    toast(message.replace(/^✓\s*/, ""), { tone: type });
  };

function formatTimeAgo(isoString?: string | null): string {
  if (!isoString) return "";
  const sec = Math.max(0, Math.floor((Date.now() - new Date(isoString).getTime()) / 1000));
  if (sec < 10) return "just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  return `${hr}h ago`;
}

  const isHardwareActive = useMemo(() => {
    if (!hardwareStatus?.lastSeen) return false;
    const diffMs = Date.now() - new Date(hardwareStatus.lastSeen).getTime();
    return diffMs < 45 * 1000; // Active if packet received within 45 seconds
  }, [hardwareStatus, lastPollTime]);

  // Poll for newly tapped cards from ESP32 every 1.5 seconds with zero caching
  useEffect(() => {
    let interval: NodeJS.Timeout;
    const fetchLatestTaps = async () => {
      try {
        const res = await fetch(`/api/telematics/rfid/latest-tap?_t=${Date.now()}`, {
          cache: "no-store",
          headers: { "Cache-Control": "no-cache" },
        });
        const data = await res.json();
        if (data.success) {
          if (Array.isArray(data.unmappedList)) {
            setUnmappedCards(data.unmappedList);
          }
          setHardwareStatus(data.hardwareStatus || null);
          setLastPollTime(new Date());
        }
      } catch (err) {
        // silent fallback
      }
    };

    fetchLatestTaps();
    if (isPolling) {
      interval = setInterval(fetchLatestTaps, 1500);
    }
    return () => clearInterval(interval);
  }, [isPolling]);

  // Open modal to assign student to a specific card UID
  const handleOpenAssignModal = (cardUid: string, preselectedStudentId?: string) => {
    setActiveCardToAssign(cardUid);
    const existingStudent = preselectedStudentId
      ? students.find((s) => s.id === preselectedStudentId)
      : students.find((s) => s.rfidCardId === cardUid);

    setSelectedStudentForAssign(existingStudent || null);
    setStudentSearchInput(existingStudent ? existingStudent.fullName : "");
    setStudentIdInput(existingStudent?.studentIdCode || "");
    setAssignModalOpen(true);
  };

  // Submit student assignment to card
  const handleConfirmAssign = async () => {
    if (!selectedStudentForAssign) {
      showToast("error", "Please select a student to assign this card to.");
      return;
    }
    if (!activeCardToAssign.trim()) {
      showToast("error", "Missing card UID.");
      return;
    }

    try {
      setIsSubmitting(true);
      const cleanRfid = activeCardToAssign.trim().toUpperCase();
      const res = await fetch("/api/telematics/rfid/map", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId: selectedStudentForAssign.id,
          rfidCardId: cleanRfid,
          studentIdCode: studentIdInput.trim() || undefined,
          forceReassign: true,
        }),
      });

      const data = await res.json();
      if (!data.success) {
        showToast("error", data.error || data.message || "Failed to assign card.");
        return;
      }

      // Update student in local state across all matching student rows
      setStudents((prev) =>
        prev.map((s) => {
          if (
            s.id === selectedStudentForAssign.id ||
            (selectedStudentForAssign.userId && s.userId === selectedStudentForAssign.userId)
          ) {
            return {
              ...s,
              rfidCardId: cleanRfid,
              studentIdCode: studentIdInput.trim() || s.studentIdCode,
            };
          }
          if (
            s.rfidCardId === cleanRfid &&
            s.id !== selectedStudentForAssign.id &&
            (!selectedStudentForAssign.userId || s.userId !== selectedStudentForAssign.userId)
          ) {
            return { ...s, rfidCardId: undefined };
          }
          return s;
        })
      );

      // Remove from unmapped detected list
      setUnmappedCards((prev) => prev.filter((c) => c.rfidCardId !== cleanRfid));

      setAssignModalOpen(false);
      showToast("success", `✓ Card ${cleanRfid} assigned to ${selectedStudentForAssign.fullName}!`);
    } catch (err: any) {
      showToast("error", err.message || "Network error occurred.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Delete card from student (Unlink)
  const handleDeleteStudentCard = async (student: Student) => {
    if (!student.rfidCardId) return;
    const ok = await confirmDialog({
      title: `Unlink card ${student.rfidCardId}?`,
      message: `${student.fullName} will no longer be able to board with this card.`,
      confirmLabel: "Unlink card",
      destructive: true,
    });
    if (!ok) return;

    const oldCard = student.rfidCardId;
    // Optimistic instant UI update
    setStudents((prev) =>
      prev.map((s) => (s.id === student.id ? { ...s, rfidCardId: undefined } : s))
    );

    try {
      setIsSubmitting(true);
      const res = await fetch("/api/telematics/rfid/map", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId: student.id,
          rfidCardId: null,
        }),
      });

      const data = await res.json();
      if (data.success) {
        showToast("success", `✓ Card ${oldCard} deleted from ${student.fullName}.`);
      } else {
        // Rollback on failure
        setStudents((prev) =>
          prev.map((s) => (s.id === student.id ? { ...s, rfidCardId: oldCard } : s))
        );
        showToast("error", data.error || "Failed to delete card.");
      }
    } catch (e: any) {
      setStudents((prev) =>
        prev.map((s) => (s.id === student.id ? { ...s, rfidCardId: oldCard } : s))
      );
      showToast("error", e.message || "Failed to delete card.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Dismiss/delete an unassigned card from the detected list
  const handleDeleteUnmappedCard = async (rfidCardId: string) => {
    // Optimistic instant UI update
    setUnmappedCards((prev) => prev.filter((c) => c.rfidCardId !== rfidCardId));
    try {
      const res = await fetch(`/api/telematics/rfid/latest-tap?rfidCardId=${rfidCardId}&_t=${Date.now()}`, {
        method: "DELETE",
        cache: "no-store",
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.unmappedList)) {
        setUnmappedCards(data.unmappedList);
      }
      showToast("info", `Card ${rfidCardId} deleted.`);
    } catch (_) {}
  };

  // Submit manually entered card
  const handleConfirmManualCard = () => {
    const clean = manualUidInput.trim().toUpperCase();
    if (!clean) {
      showToast("error", "Please enter a valid Hexadecimal Card UID.");
      return;
    }
    setManualModalOpen(false);
    setManualUidInput("");
    handleOpenAssignModal(clean);
  };

  // Save or update ESP32 device-to-bus mapping
  const handleSaveDeviceMapping = async () => {
    if (selectedBusForDevice <= 0) {
      showToast("error", "Please select a bus asset.");
      return;
    }

    try {
      setIsSavingDevice(true);
      const cleanDevice = deviceIdInput.trim();
      const res = await fetch("/api/telematics/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          busId: selectedBusForDevice,
          deviceId: cleanDevice || null,
        }),
      });

      const data = await res.json();
      if (!data.success) {
        showToast("error", data.error || "Failed to pair ESP32 reader.");
        return;
      }

      // Update local buses state
      setBuses((prev) =>
        prev.map((b) => {
          if (b.id === selectedBusForDevice) {
            return { ...b, rfidDeviceId: cleanDevice || undefined };
          }
          if (cleanDevice && b.rfidDeviceId === cleanDevice && b.id !== selectedBusForDevice) {
            return { ...b, rfidDeviceId: undefined };
          }
          return b;
        })
      );

      // If mapped bus matches active hardwareStatus, update it
      if (hardwareStatus && (hardwareStatus.deviceId === cleanDevice || hardwareStatus.busId === selectedBusForDevice)) {
        setHardwareStatus({
          ...hardwareStatus,
          busId: selectedBusForDevice,
          busNumber: Number(data.bus?.bus_number) || selectedBusForDevice,
          isMapped: Boolean(cleanDevice),
        });
      }

      setDeviceModalOpen(false);
      showToast("success", data.message || "✓ ESP32 reader paired successfully!");
    } catch (err: any) {
      showToast("error", err.message || "An error occurred.");
    } finally {
      setIsSavingDevice(false);
    }
  };

  // Filtered student search inside the assignment modal
  const searchResultsForModal = useMemo(() => {
    if (!studentSearchInput.trim()) return students.slice(0, 10);
    const q = studentSearchInput.toLowerCase().trim();
    return students.filter(
      (s) =>
        s.fullName?.toLowerCase().includes(q) ||
        s.studentIdCode?.toLowerCase().includes(q) ||
        s.email?.toLowerCase().includes(q) ||
        s.className?.toLowerCase().includes(q) ||
        s.department?.toLowerCase().includes(q) ||
        s.courseName?.toLowerCase().includes(q) ||
        s.courseCode?.toLowerCase().includes(q) ||
        s.branchName?.toLowerCase().includes(q) ||
        (s as any).course?.toLowerCase().includes(q) ||
        (s as any).branch?.toLowerCase().includes(q)
    ).slice(0, 10);
  }, [students, studentSearchInput]);

  // Combined Unified List:
  // 1. Newly detected unassigned cards appear FIRST at the top of the list!
  // 2. Then all assigned student cards!
  const assignedCardsList = useMemo(() => {
    const seen = new Set<string>();
    const list: Student[] = [];
    for (const s of students) {
      if (!s.rfidCardId) continue;
      const key = `${s.rfidCardId}:${s.userId || s.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        list.push(s);
      }
    }
    return list;
  }, [students]);

  const filteredUnmapped = useMemo(() => {
    if (!filterQuery.trim()) return unmappedCards;
    const q = filterQuery.toLowerCase().trim();
    return unmappedCards.filter((c) => c.rfidCardId.toLowerCase().includes(q) || String(c.busId).includes(q));
  }, [unmappedCards, filterQuery]);

  const filteredAssigned = useMemo(() => {
    if (!filterQuery.trim()) return assignedCardsList;
    const q = filterQuery.toLowerCase().trim();
    return assignedCardsList.filter(
      (s) =>
        s.rfidCardId?.toLowerCase().includes(q) ||
        s.fullName?.toLowerCase().includes(q) ||
        s.email?.toLowerCase().includes(q) ||
        s.studentIdCode?.toLowerCase().includes(q) ||
        s.className?.toLowerCase().includes(q) ||
        s.department?.toLowerCase().includes(q) ||
        s.courseName?.toLowerCase().includes(q) ||
        (s as any).course?.toLowerCase().includes(q)
    );
  }, [assignedCardsList, filterQuery]);

  if (!policyRules.isRfidIssuancePrimary) {
    return (
      <div className="py-8 max-w-7xl mx-auto">
        <PolicyStandbyScreen
          pageTitle="RFID Smart Card Desk"
          pageFeature="Physical contactless Mifare/NFC smart card pairing and issuance"
          requiredModeDescription="Physical smart card issuance is active when institutional attendance is set to Contactless RFID Smart Cards or Hybrid Multi-Modal."
          activeMode={policyRules.mode}
          returnHref={transitHref ?? "/transport-admin"}
          returnLabel={transitHref ? "Open Transit settings" : "Back to the hub"}
        />
      </div>
    );
  }

  const openDeviceSheet = () => {
    const defaultBus = hardwareStatus?.busId && hardwareStatus.busId > 0 ? hardwareStatus.busId : buses.length > 0 ? buses[0].id : -1;
    setSelectedBusForDevice(defaultBus);
    const matchedBus = buses.find((b) => b.id === defaultBus);
    setDeviceIdInput(matchedBus?.rfidDeviceId || hardwareStatus?.deviceId || "");
    setDeviceModalOpen(true);
  };

  const hardwareLabel = isHardwareActive
    ? hardwareStatus?.isMapped && hardwareStatus?.busNumber && hardwareStatus?.busId > 0
      ? `Reader online · Bus ${hardwareStatus.busNumber}`
      : `Reader online (${hardwareStatus?.deviceId || "connected"})`
    : hardwareStatus?.isMapped && hardwareStatus?.busNumber && hardwareStatus?.busId > 0
    ? `Reader offline · Bus ${hardwareStatus.busNumber}`
    : "Reader offline";
  const hardwareSub = hardwareStatus?.deviceId
    ? `${hardwareStatus.deviceId} · ${isHardwareActive ? "active now" : `last seen ${formatTimeAgo(hardwareStatus.lastSeen)}`}`
    : "Tap to pair readers";

  const tapTime = (card: DetectedCard) =>
    mounted && card.scannedAt ? new Date(card.scannedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "--:--";

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {!policyRules.isRfidIssuancePrimary && (
        <Alert
          tone="warning"
          title={`Attendance is set to ${policyRules.modeLabel}`}
          action={
            transitHref ? (
              <Link href={transitHref} className="inline-flex items-center h-11 px-3 rounded-xl bg-card border border-border text-sm font-semibold text-foreground hover:bg-subtle">
                Change policy
              </Link>
            ) : undefined
          }
        >
          Card issuance is on standby. Cards you pair here are stored for later.
        </Alert>
      )}

      <nav aria-label="Hardware desk" className="flex gap-2">
        <span aria-current="page" className="inline-flex items-center gap-2 h-10 px-3.5 rounded-xl bg-primary text-primary-foreground text-sm font-medium">
          <Radio aria-hidden className="w-4 h-4" />
          RFID cards
          {unmappedCards.length > 0 && <span className="px-1.5 rounded-full bg-white/20 text-xs tabular-nums">{unmappedCards.length} new</span>}
        </span>
        <Link
          href="/transport-admin/esp32"
          className="inline-flex items-center gap-2 h-10 px-3.5 rounded-xl bg-card border border-border text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Cpu aria-hidden className="w-4 h-4" />
          ESP32 readers
        </Link>
      </nav>

      <PageHeader
        title="RFID cards"
        description="Assign each card to a student."
        info={{ text: "New taps from the reader appear at the top of the list. Assign a card to a student, or remove it.", href: helpHref }}
        actions={
          <>
            <button
              type="button"
              onClick={openDeviceSheet}
              className="flex items-center gap-2.5 min-h-11 px-3 py-1.5 rounded-xl border border-border bg-card hover:bg-subtle text-left transition-colors min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Badge tone={isHardwareActive ? "green" : "neutral"} dot={isHardwareActive}>
                {isHardwareActive ? "Online" : "Offline"}
              </Badge>
              <span className="min-w-0">
                <span className="block text-sm font-medium text-foreground truncate">{hardwareLabel}</span>
                <span className="block text-xs text-muted-foreground font-mono truncate">{hardwareSub}</span>
              </span>
              <Settings aria-hidden className="w-4 h-4 text-muted-foreground shrink-0" />
            </button>
            <Button onClick={() => setManualModalOpen(true)}>
              <Plus aria-hidden className="w-4 h-4" />
              Enter UID
            </Button>
          </>
        }
      />

      <RfidCardList
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        unmappedCount={unmappedCards.length}
        assignedCount={assignedCardsList.length}
        filterQuery={filterQuery}
        setFilterQuery={setFilterQuery}
        filteredUnmapped={filteredUnmapped}
        filteredAssigned={filteredAssigned}
        stops={stops}
        tapTime={tapTime}
        onAssign={handleOpenAssignModal}
        onDismissTap={handleDeleteUnmappedCard}
        onUnlink={handleDeleteStudentCard}
      />

      <RfidAssignSheet
        open={assignModalOpen}
        cardUid={activeCardToAssign}
        results={searchResultsForModal}
        selected={selectedStudentForAssign}
        onSelect={(stu) => {
          setSelectedStudentForAssign(stu);
          setStudentIdInput(stu.studentIdCode || "");
        }}
        search={studentSearchInput}
        setSearch={setStudentSearchInput}
        studentIdInput={studentIdInput}
        setStudentIdInput={setStudentIdInput}
        isSubmitting={isSubmitting}
        onConfirm={handleConfirmAssign}
        onClose={() => setAssignModalOpen(false)}
      />

      <RfidManualUidSheet
        open={manualModalOpen}
        value={manualUidInput}
        setValue={setManualUidInput}
        onNext={handleConfirmManualCard}
        onClose={() => setManualModalOpen(false)}
      />

      <RfidDeviceSheet
        open={deviceModalOpen}
        hardwareStatus={hardwareStatus}
        isHardwareActive={isHardwareActive}
        buses={buses}
        selectedBus={selectedBusForDevice}
        onSelectBus={(busId) => {
          setSelectedBusForDevice(busId);
          const matched = buses.find((b) => b.id === busId);
          setDeviceIdInput(matched?.rfidDeviceId || "");
        }}
        deviceIdInput={deviceIdInput}
        setDeviceIdInput={setDeviceIdInput}
        isSaving={isSavingDevice}
        onSave={handleSaveDeviceMapping}
        onClose={() => setDeviceModalOpen(false)}
      />
    </div>
  );
}
