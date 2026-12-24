"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeftRight,
  ArrowRight,
  Bus as BusIcon,
  Calendar,
  Check,
  Clock,
  GraduationCap,
  MapPin,
  Plus,
  Route as RouteIcon,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Segmented,
  Select,
  Sheet,
  Stat,
  Textarea,
  cn,
  useConfirm,
  useToast,
} from "@/components/ui";
import { formatDate, formatTime } from "@/lib/utils";
import { getTodayIST } from "@/lib/time-manager";
import {
  addDaysToDate,
  defaultKeepBusBetweenDays,
  diffDays,
  MAX_INTER_CAMPUS_SPAN_DAYS,
  type OverrideMode,
} from "@/lib/super-admin/inter-campus-allocator";
import type {
  AllocationPreviewResult,
  InterCampusTripView,
  InterCampusWorkspaceData,
} from "@/lib/super-admin/inter-campus-trips";
import { guideHref } from "@/lib/guides/guide-href";

const STATUS_BADGE: Record<string, { label: string; tone: "neutral" | "blue" | "green" | "amber" | "red"; dot?: boolean }> = {
  SCHEDULED: { label: "Scheduled", tone: "blue" },
  IN_PROGRESS: { label: "In progress", tone: "green", dot: true },
  COMPLETED: { label: "Completed", tone: "neutral" },
  CANCELLED: { label: "Cancelled", tone: "red" },
  DELAYED: { label: "Delayed", tone: "amber" },
};

type RiderRoleFilter = "ALL" | "STUDENT" | "TEACHER";

interface RiderOption {
  kind: "STUDENT" | "TEACHER";
  id: string;
  fullName: string;
  disambiguator: string | null;
  subtitle: string;
  campusId: string | null;
}

export function SuperAdminInterCampusTripsView({ initial }: { initial: InterCampusWorkspaceData }) {
  const toast = useToast();
  const confirmDialog = useConfirm();
  const [data, setData] = useState<InterCampusWorkspaceData>(initial);

  const [statusFilter, setStatusFilter] = useState<"ALL" | "UPCOMING" | "COMPLETED" | "CANCELLED">("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  // Schedule trip sheet state
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [tripDate, setTripDate] = useState(() => getTodayIST());
  const [departureTime, setDepartureTime] = useState("09:30");
  const [originCampusId, setOriginCampusId] = useState(() => initial.campuses[0]?.id || "");
  const [destinationCampusId, setDestinationCampusId] = useState(() => initial.campuses[1]?.id || "");
  const [addReturnTrip, setAddReturnTrip] = useState(false);
  const [returnDate, setReturnDate] = useState(() => getTodayIST());
  const [returnDepartureTime, setReturnDepartureTime] = useState("15:30");
  const [overrideMode, setOverrideMode] = useState<OverrideMode>("SMART");
  const [keepBusBetweenDays, setKeepBusBetweenDays] = useState(true);
  const [keepBusTouched, setKeepBusTouched] = useState(false);
  const [rsvpRequired, setRsvpRequired] = useState(true);
  const [notes, setNotes] = useState("");
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [selectedTeacherIds, setSelectedTeacherIds] = useState<string[]>([]);

  // Shared rider picker filters
  const [riderSearch, setRiderSearch] = useState("");
  const [riderRoleFilter, setRiderRoleFilter] = useState<RiderRoleFilter>("ALL");
  const [originOnlyFilter, setOriginOnlyFilter] = useState(true);

  // Live auto-allocation preview
  const [preview, setPreview] = useState<AllocationPreviewResult | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Edit riders drawer
  const [editingTrip, setEditingTrip] = useState<InterCampusTripView | null>(null);
  const [editStudentIds, setEditStudentIds] = useState<string[]>([]);
  const [editTeacherIds, setEditTeacherIds] = useState<string[]>([]);
  const [editApplyPaired, setEditApplyPaired] = useState(true);
  const [editSearch, setEditSearch] = useState("");
  const [editRoleFilter, setEditRoleFilter] = useState<RiderRoleFilter>("ALL");
  const [isSavingRiders, setIsSavingRiders] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const returnSpanDays = addReturnTrip && returnDate >= tripDate ? diffDays(tripDate, returnDate) : 0;
  const effectiveReturnDate = addReturnTrip ? returnDate || tripDate : null;
  const maxReturnDate = useMemo(() => addDaysToDate(tripDate || getTodayIST(), MAX_INTER_CAMPUS_SPAN_DAYS), [tripDate]);

  const campusNameMap = useMemo(
    () => new Map(data.campuses.map((c) => [c.id, c.name])),
    [data.campuses]
  );

  const allRiders = useMemo<RiderOption[]>(() => {
    const out: RiderOption[] = [];
    for (const s of data.students) {
      const parts = [
        s.code ? `ID ${s.code}` : null,
        s.department || null,
        s.semester ? `Sem ${s.semester}` : null,
        s.campusId ? campusNameMap.get(s.campusId) : null,
      ].filter(Boolean);
      out.push({
        kind: "STUDENT",
        id: s.id,
        fullName: s.fullName,
        disambiguator: s.code || s.id.slice(-4),
        subtitle: parts.join(" · ") || s.email || "Student",
        campusId: s.campusId,
      });
    }
    for (const t of data.teachers) {
      const parts = ["Teacher", t.campusId ? campusNameMap.get(t.campusId) : null, t.email].filter(Boolean);
      out.push({
        kind: "TEACHER",
        id: t.id,
        fullName: t.fullName,
        disambiguator: t.email ? t.email.split("@")[0] : t.id.slice(-4),
        subtitle: parts.join(" · "),
        campusId: t.campusId,
      });
    }
    return out;
  }, [data.students, data.teachers, campusNameMap]);

  const totalCreateRiders = selectedStudentIds.length + selectedTeacherIds.length;

  const selectedNameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const id of selectedStudentIds) {
      const r = allRiders.find((x) => x.kind === "STUDENT" && x.id === id);
      if (r) counts.set(r.fullName.toLowerCase(), (counts.get(r.fullName.toLowerCase()) || 0) + 1);
    }
    for (const id of selectedTeacherIds) {
      const r = allRiders.find((x) => x.kind === "TEACHER" && x.id === id);
      if (r) counts.set(r.fullName.toLowerCase(), (counts.get(r.fullName.toLowerCase()) || 0) + 1);
    }
    return counts;
  }, [allRiders, selectedStudentIds, selectedTeacherIds]);

  const filteredCreateRiders = useMemo(() => {
    const q = riderSearch.trim().toLowerCase();
    return allRiders.filter((r) => {
      if (riderRoleFilter !== "ALL" && r.kind !== riderRoleFilter) return false;
      if (originOnlyFilter && originCampusId && r.campusId && r.campusId !== originCampusId) return false;
      if (q && !r.fullName.toLowerCase().includes(q) && !r.subtitle.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allRiders, riderRoleFilter, originOnlyFilter, originCampusId, riderSearch]);

  const filteredEditRiders = useMemo(() => {
    const q = editSearch.trim().toLowerCase();
    return allRiders.filter((r) => {
      if (editRoleFilter !== "ALL" && r.kind !== editRoleFilter) return false;
      if (q && !r.fullName.toLowerCase().includes(q) && !r.subtitle.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allRiders, editRoleFilter, editSearch]);

  // Trigger live route + multi-bus convoy + crew + daily-ride override preview AFTER riders are selected
  useEffect(() => {
    if (!isCreateOpen || !data.ready) return;
    if (
      totalCreateRiders < 1 ||
      !originCampusId ||
      !destinationCampusId ||
      originCampusId === destinationCampusId ||
      !tripDate ||
      !departureTime
    ) {
      setPreview(null);
      setIsPreviewLoading(false);
      return;
    }
    if (addReturnTrip && (!returnDepartureTime || !returnDate)) {
      setPreview(null);
      setIsPreviewLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsPreviewLoading(true);
      try {
        const res = await fetch("/api/super-admin/trips?preview=1", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          cache: "no-store",
          body: JSON.stringify({
            tripDate,
            departureTime,
            originCampusId,
            destinationCampusId,
            riderCount: totalCreateRiders,
            studentIds: selectedStudentIds,
            teacherIds: selectedTeacherIds,
            addReturnTrip,
            returnDate: addReturnTrip ? returnDate : null,
            returnDepartureTime: addReturnTrip ? returnDepartureTime : null,
            overrideMode,
            keepBusBetweenDays: addReturnTrip ? keepBusBetweenDays : true,
          }),
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.success && json.preview) {
          setPreview(json.preview as AllocationPreviewResult);
        } else if (json?.error) {
          setPreview({
            route: { id: null, name: "Inter-campus corridor", mode: "AUTO_CREATE", distanceKm: null, durationMins: 45 },
            outboundWindow: { tripDate, departureTime, arrivalTime: "--:--" },
            returnWindow: null,
            spanDays: returnSpanDays,
            keepBusBetweenDays,
            overrideMode,
            overridePlan: [],
            overrideSummary: null,
            requiredBusCount: 0,
            totalCampusActiveBuses: 0,
            freeBusCount: 0,
            totalFreeCapacity: 0,
            cutoffMinutes: 30,
            convoy: [],
            returnConvoy: [],
            warnings: [],
            allocation: null,
            returnAllocation: null,
            error: json.error,
          });
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") setPreview(null);
      } finally {
        setIsPreviewLoading(false);
      }
    }, 240);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    isCreateOpen,
    data.ready,
    originCampusId,
    destinationCampusId,
    tripDate,
    departureTime,
    totalCreateRiders,
    selectedStudentIds,
    selectedTeacherIds,
    addReturnTrip,
    returnDate,
    returnDepartureTime,
    overrideMode,
    keepBusBetweenDays,
    returnSpanDays,
  ]);

  const stats = useMemo(() => {
    const active = data.trips.filter((t) => t.status !== "CANCELLED");
    const upcoming = active.filter((t) => t.status === "SCHEDULED" || t.status === "DELAYED" || t.status === "IN_PROGRESS").length;
    const totalRiders = active.reduce((acc, t) => acc + t.totalRiders, 0);
    const activeBuses = new Set(active.filter((t) => t.status === "SCHEDULED" || t.status === "IN_PROGRESS").map((t) => t.busId).filter(Boolean)).size;
    return { upcoming, totalRiders, activeBuses };
  }, [data.trips]);

  const filteredTrips = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.trips.filter((t) => {
      if (statusFilter === "UPCOMING" && !["SCHEDULED", "DELAYED", "IN_PROGRESS"].includes(t.status)) return false;
      if (statusFilter === "COMPLETED" && t.status !== "COMPLETED") return false;
      if (statusFilter === "CANCELLED" && t.status !== "CANCELLED") return false;
      if (q) {
        const hay = [
          t.title,
          t.originCampusName,
          t.destinationCampusName,
          t.routeName,
          t.busNumber ? `bus ${t.busNumber}` : "",
          ...t.studentNames,
          ...t.teacherNames,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data.trips, statusFilter, searchQuery]);

  const openCreateSheet = () => {
    const today = getTodayIST();
    setTitle("");
    setTripDate(today);
    setDepartureTime("09:30");
    const first = data.campuses[0]?.id || "";
    const second = data.campuses.find((c) => c.id !== first)?.id || "";
    setOriginCampusId(first);
    setDestinationCampusId(second);
    setAddReturnTrip(false);
    setReturnDate(today);
    setReturnDepartureTime("15:30");
    setOverrideMode("SMART");
    setKeepBusBetweenDays(true);
    setKeepBusTouched(false);
    setRsvpRequired(true);
    setNotes("");
    setSelectedStudentIds([]);
    setSelectedTeacherIds([]);
    setRiderSearch("");
    setRiderRoleFilter("ALL");
    setOriginOnlyFilter(true);
    setPreview(null);
    setIsCreateOpen(true);
  };

  const handleTripDateChange = (nextDate: string) => {
    setTripDate(nextDate);
    if (nextDate && returnDate < nextDate) {
      setReturnDate(nextDate);
      if (!keepBusTouched) setKeepBusBetweenDays(defaultKeepBusBetweenDays(nextDate, nextDate));
    } else if (nextDate && returnDate && !keepBusTouched) {
      setKeepBusBetweenDays(defaultKeepBusBetweenDays(nextDate, returnDate));
    }
  };

  const handleReturnDateChange = (nextDate: string) => {
    setReturnDate(nextDate);
    if (tripDate && nextDate && !keepBusTouched) {
      setKeepBusBetweenDays(defaultKeepBusBetweenDays(tripDate, nextDate));
    }
  };

  const toggleCreateRider = (rider: RiderOption) => {
    if (rider.kind === "STUDENT") {
      setSelectedStudentIds((prev) =>
        prev.includes(rider.id) ? prev.filter((x) => x !== rider.id) : [...prev, rider.id]
      );
    } else {
      setSelectedTeacherIds((prev) =>
        prev.includes(rider.id) ? prev.filter((x) => x !== rider.id) : [...prev, rider.id]
      );
    }
  };

  const toggleEditRider = (rider: RiderOption) => {
    if (rider.kind === "STUDENT") {
      setEditStudentIds((prev) =>
        prev.includes(rider.id) ? prev.filter((x) => x !== rider.id) : [...prev, rider.id]
      );
    } else {
      setEditTeacherIds((prev) =>
        prev.includes(rider.id) ? prev.filter((x) => x !== rider.id) : [...prev, rider.id]
      );
    }
  };

  const handleOriginChange = (nextOrigin: string) => {
    setOriginCampusId(nextOrigin);
    if (nextOrigin === destinationCampusId) {
      const other = data.campuses.find((c) => c.id !== nextOrigin)?.id || "";
      setDestinationCampusId(other);
    }
  };

  const handleCreateTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      toast("Enter a title for this inter-campus trip.", { tone: "error" });
      return;
    }
    if (!originCampusId || !destinationCampusId || originCampusId === destinationCampusId) {
      toast("Select two different campuses.", { tone: "error" });
      return;
    }
    if (totalCreateRiders < 1) {
      toast("Assign at least one student or teacher.", { tone: "error" });
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/super-admin/trips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          tripDate,
          departureTime,
          originCampusId,
          destinationCampusId,
          studentIds: selectedStudentIds,
          teacherIds: selectedTeacherIds,
          notes: notes.trim() || null,
          addReturnTrip,
          returnDate: addReturnTrip ? returnDate : null,
          returnDepartureTime: addReturnTrip ? returnDepartureTime : null,
          overrideMode,
          keepBusBetweenDays: addReturnTrip ? keepBusBetweenDays : true,
          rsvpRequired,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Could not schedule trip.");
      }

      setData({
        ready: json.ready,
        campuses: json.campuses,
        students: json.students,
        teachers: json.teachers,
        routes: json.routes,
        trips: json.trips,
      });
      setIsCreateOpen(false);
      const busNums: number[] = Array.isArray(json.created?.busNumbers) && json.created.busNumbers.length
        ? json.created.busNumbers
        : json.created?.busNumber != null
          ? [json.created.busNumber]
          : [];
      const busText = busNums.length > 1 ? `Buses ${busNums.join(", ")}` : `Bus ${busNums[0] ?? "assigned"}`;
      const retNums: number[] = Array.isArray(json.created?.returnBusNumbers) ? json.created.returnBusNumbers : [];
      const returnBusNote =
        retNums.length > 0 && retNums.join(",") !== busNums.join(",")
          ? ` / Return on ${retNums.length > 1 ? `Buses ${retNums.join(", ")}` : `Bus ${retNums[0]}`}`
          : "";
      const pausedTotal =
        (json.created?.overrides?.studentsCancelled ?? 0) + (json.created?.overrides?.teachersCancelled ?? 0);
      toast(
        json.created?.rsvpRequired
          ? `Invitations sent! ${json.created?.emailsQueued ?? 0} email(s) queued; locks 30 min before departure. Allocated ${busNums.length > 1 ? `${busNums.length} buses (${busText})` : busText} will optimize at cutoff.`
          : `Allocated ${busNums.length > 1 ? `${busNums.length} buses (${busText})` : busText}${returnBusNote}.${pausedTotal > 0 ? ` Paused ${pausedTotal} regular daily ride(s).` : ""} Riders and crew notified.`,
        { tone: "success" }
      );
    } catch (err) {
      toast((err as Error).message, { tone: "error" });
    } finally {
      setIsSubmitting(false);
    }
  };

  const openEditRiders = (trip: InterCampusTripView) => {
    setEditingTrip(trip);
    setEditStudentIds(trip.studentIds);
    setEditTeacherIds(trip.teacherIds);
    setEditApplyPaired(trip.tripLeg !== "SINGLE");
    setEditSearch("");
    setEditRoleFilter("ALL");
  };

  const handleSaveRiders = async () => {
    if (!editingTrip) return;
    const total = editStudentIds.length + editTeacherIds.length;
    if (total < 1) {
      toast("At least one student or teacher must remain on this trip.", { tone: "error" });
      return;
    }
    if (editingTrip.busCapacity && total > editingTrip.busCapacity) {
      toast(`Bus ${editingTrip.busNumber} fits ${editingTrip.busCapacity} riders; remove ${total - editingTrip.busCapacity} before saving.`, { tone: "error" });
      return;
    }

    setIsSavingRiders(true);
    try {
      const res = await fetch(`/api/super-admin/trips/${encodeURIComponent(editingTrip.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentIds: editStudentIds,
          teacherIds: editTeacherIds,
          applyToPairedLeg: editingTrip.tripLeg !== "SINGLE" ? editApplyPaired : true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error || "Could not update riders.");
      setData({
        ready: json.ready,
        campuses: json.campuses,
        students: json.students,
        teachers: json.teachers,
        routes: json.routes,
        trips: json.trips,
      });
      setEditingTrip(null);
      const emailPart =
        json.emailsQueued > 0
          ? ` ${json.emailsQueued} email(s) queued (+${json.addedCount ?? 0} invited, −${json.removedCount ?? 0} removed).`
          : "";
      toast(`Assigned students and teachers updated.${emailPart}`, { tone: "success" });
    } catch (err) {
      toast((err as Error).message, { tone: "error" });
    } finally {
      setIsSavingRiders(false);
    }
  };

  const handleCancelTrip = async (trip: InterCampusTripView) => {
    const isPaired = trip.tripLeg !== "SINGLE" && Boolean(trip.pairedTripDate);
    const ok = await confirmDialog({
      title: isPaired ? `Cancel round trip "${trip.title}"?` : `Cancel "${trip.title}"?`,
      message: isPaired
        ? `Both the outbound and return legs will be cancelled, eligible regular daily rides whose booking cutoff hasn't passed will be restored, and riders/crew will be notified.`
        : `${trip.totalRiders} assigned rider(s) and the crew will be notified, eligible regular daily rides will be restored, and Bus ${trip.busNumber ?? ""} will return to available fleet.`,
      confirmLabel: isPaired ? "Cancel round trip" : "Cancel trip",
      cancelLabel: "Keep trip",
      destructive: true,
    });
    if (!ok) return;

    setCancellingId(trip.id);
    try {
      const res = await fetch(`/api/super-admin/trips/${encodeURIComponent(trip.id)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Cancelled by Super Admin", applyToPairedLeg: isPaired }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error || "Could not cancel trip.");
      setData({
        ready: json.ready,
        campuses: json.campuses,
        students: json.students,
        teachers: json.teachers,
        routes: json.routes,
        trips: json.trips,
      });
      const restoredCount =
        (json.restored?.studentsRestored ?? 0) + (json.restored?.teachersRestored ?? 0);
      const emailPart = json.emailsQueued > 0 ? ` ${json.emailsQueued} cancellation email(s) queued.` : "";
      toast(
        restoredCount > 0
          ? `Inter-campus trip cancelled. Restored ${restoredCount} eligible regular daily ride(s).${emailPart}`
          : `Inter-campus trip cancelled.${emailPart}`,
        { tone: "success" }
      );
    } catch (err) {
      toast((err as Error).message, { tone: "error" });
    } finally {
      setCancellingId(null);
    }
  };

  const notEnoughCampuses = data.campuses.length < 2;

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-16">
      <PageHeader
        title="Inter-campus trips"
        description="Shuttles between campuses for students and teachers."
        info={{ text: "The app picks the best route, bus and crew for each trip.", href: guideHref("super_admin") }}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/super-admin/routes"
              className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RouteIcon aria-hidden className="w-4 h-4" />
              Inter-campus routes
            </Link>
            <Button onClick={openCreateSheet} disabled={!data.ready || notEnoughCampuses} data-tour="super-admin-schedule-trip">
              <Plus aria-hidden className="w-4 h-4" />
              Schedule trip
            </Button>
          </div>
        }
      />

      {!data.ready && (
        <Alert tone="warning" title="Database update needed">
          Inter-campus trip scheduling requires migrations{" "}
          <code className="font-mono">20270122_super_admin_inter_campus_trips.sql</code>,{" "}
          <code className="font-mono">20270123_inter_campus_return_date_and_overrides.sql</code>, and{" "}
          <code className="font-mono">20270125_inter_campus_convoy.sql</code>.
        </Alert>
      )}

      {data.ready && notEnoughCampuses && (
        <Alert tone="info" title="Add a second campus first">
          Campus-to-campus trips connect two different campuses. Add another campus under{" "}
          <Link href="/super-admin/campuses" className="underline font-semibold">
            Campuses
          </Link>{" "}
          to get started.
        </Alert>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Stat label="Upcoming trips" value={stats.upcoming} hint="scheduled or active" />
        <Stat label="Assigned riders" value={stats.totalRiders} hint="students & faculty" />
        <Stat label="Fleet buses used" value={stats.activeBuses} hint="upcoming shuttles" />
      </div>

      <Card className="flex flex-col md:flex-row md:items-end justify-between gap-3">
        <Segmented
          label="Filter inter-campus trips by status"
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: "ALL", label: `All (${data.trips.length})` },
            { value: "UPCOMING", label: "Upcoming" },
            { value: "COMPLETED", label: "Completed" },
            { value: "CANCELLED", label: "Cancelled" },
          ]}
          className="min-w-0"
        />
        <Field label="Search trips" className="w-full md:max-w-xs">
          <div className="relative">
            <Search aria-hidden className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Title, campus, bus or person"
              autoComplete="off"
              className="pl-9"
            />
          </div>
        </Field>
      </Card>

      {filteredTrips.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ArrowLeftRight className="w-6 h-6" />}
            title={data.trips.length === 0 ? "No inter-campus trips yet" : "No trips match"}
            action={
              !notEnoughCampuses && data.ready ? (
                <Button onClick={openCreateSheet}>
                  <Plus aria-hidden className="w-4 h-4" />
                  Schedule trip
                </Button>
              ) : undefined
            }
          >
            {data.trips.length === 0
              ? "Schedule an occasional shuttle to move students and teachers between two campuses."
              : "Try clearing the search query or switching status filter."}
          </EmptyState>
        </Card>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-4" data-tour="super-admin-trips-list">
          {filteredTrips.map((trip) => {
            const st = STATUS_BADGE[trip.status] || { label: trip.status, tone: "neutral" as const };
            const canModify = trip.status === "SCHEDULED" || trip.status === "DELAYED";
            return (
              <li key={trip.id} className="min-w-0">
                <Card className="h-full flex flex-col justify-between gap-4">
                  <div className="space-y-3 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge tone={st.tone} dot={st.dot}>
                        {st.label}
                      </Badge>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {trip.tripLeg === "OUTBOUND" && <Badge tone="blue">Round trip · Outbound</Badge>}
                        {trip.tripLeg === "RETURN" && <Badge tone="blue">Return leg</Badge>}
                        {trip.convoySize > 1 && (
                          <Badge tone="neutral">Bus {trip.convoyIndex} of {trip.convoySize}</Badge>
                        )}
                        {trip.holdFleetUntilDate && trip.holdFleetUntilDate > trip.tripDate && (
                          <Badge tone="amber">Bus held to {formatDate(trip.holdFleetUntilDate)}</Badge>
                        )}
                        <Badge tone="neutral">{formatDate(trip.tripDate)}</Badge>
                      </div>
                    </div>

                    <div className="min-w-0">
                      <h2 className="text-base font-semibold text-foreground break-words">{trip.title}</h2>
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                        <span className="font-medium text-foreground">{trip.originCampusName}</span>
                        <ArrowRight aria-hidden className="w-3.5 h-3.5 shrink-0" />
                        <span className="font-medium text-foreground">{trip.destinationCampusName}</span>
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="p-3 rounded-xl bg-subtle min-w-0">
                        <p className="text-xs text-muted-foreground">Window</p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold tabular-nums text-foreground">
                          <Clock aria-hidden className="w-3.5 h-3.5 text-primary shrink-0" />
                          {trip.departureTime ? formatTime(trip.departureTime) : "Not set"}
                          {trip.arrivalTime ? ` → ${formatTime(trip.arrivalTime)}` : ""}
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-subtle min-w-0">
                        <p className="text-xs text-muted-foreground">Allocated bus</p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold text-foreground truncate">
                          <BusIcon aria-hidden className="w-3.5 h-3.5 text-primary shrink-0" />
                          {trip.busNumber ? `Bus ${trip.busNumber}` : "Unassigned"}
                          {trip.busCapacity ? ` (${trip.totalRiders}/${trip.busCapacity})` : ""}
                        </p>
                      </div>
                    </div>

                    <dl className="grid grid-cols-2 gap-2 text-xs">
                      <div className="p-2.5 rounded-xl border border-border min-w-0">
                        <dt className="text-muted-foreground">Auto route</dt>
                        <dd className="font-medium text-foreground truncate mt-0.5">{trip.routeName}</dd>
                      </div>
                      <div className="p-2.5 rounded-xl border border-border min-w-0">
                        <dt className="text-muted-foreground">Crew</dt>
                        <dd className="font-medium text-foreground truncate mt-0.5">
                          {trip.driverName || "Driver not set"}
                          {trip.conductorName ? ` · ${trip.conductorName}` : ""}
                        </dd>
                      </div>
                    </dl>

                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-muted-foreground flex flex-wrap items-center gap-3">
                        <span className="inline-flex items-center gap-1">
                          <GraduationCap aria-hidden className="w-3.5 h-3.5" />
                          {trip.studentIds.length} student(s)
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Users aria-hidden className="w-3.5 h-3.5" />
                          {trip.teacherIds.length} teacher(s)
                        </span>
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {trip.teacherNames.slice(0, 3).map((name, i) => (
                          <Badge key={`t-${i}`} tone="blue">
                            {name} (Teacher)
                          </Badge>
                        ))}
                        {trip.studentNames.slice(0, 3).map((name, i) => (
                          <Badge key={`s-${i}`} tone="neutral">
                            {name}
                          </Badge>
                        ))}
                        {trip.totalRiders > 6 && (
                          <Badge tone="neutral">+{trip.totalRiders - 6} more</Badge>
                        )}
                      </div>
                    </div>

                    {trip.rsvpRequired && (
                      <div className="p-2.5 rounded-xl bg-subtle border border-border text-xs space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone="green">{trip.rsvpCounts.accepted} accepted</Badge>
                          <Badge tone="blue">{trip.rsvpCounts.invited} pending</Badge>
                          {trip.rsvpCounts.declined > 0 && <Badge tone="red">{trip.rsvpCounts.declined} declined</Badge>}
                          {trip.rsvpCounts.expired > 0 && <Badge tone="neutral">{trip.rsvpCounts.expired} expired</Badge>}
                        </div>
                        {trip.rsvpCutoffAt && !trip.rsvpOptimizedAt && (
                          <p className="text-muted-foreground">
                            RSVP cutoff:{" "}
                            <span className="font-medium text-foreground">
                              {new Date(trip.rsvpCutoffAt).toLocaleString("en-IN", {
                                timeZone: "Asia/Kolkata",
                                day: "numeric",
                                month: "short",
                                hour: "numeric",
                                minute: "2-digit",
                                hour12: true,
                              })}{" "}
                              IST
                            </span>
                          </p>
                        )}
                        {trip.rsvpOptimizationNote && (
                          <p className="text-foreground font-medium">{trip.rsvpOptimizationNote}</p>
                        )}
                        {(trip.emailCounts.sent > 0 || trip.emailCounts.pending > 0 || trip.emailCounts.failed > 0) && (
                          <p className="text-muted-foreground">
                            Emails: {trip.emailCounts.sent} sent
                            {trip.emailCounts.pending > 0 ? ` · ${trip.emailCounts.pending} queued` : ""}
                            {trip.emailCounts.failed > 0 ? (
                              <span className="text-danger font-semibold"> · {trip.emailCounts.failed} failed (can still reply in-app)</span>
                            ) : null}
                          </p>
                        )}
                      </div>
                    )}

                    {trip.notes && <p className="text-xs text-muted-foreground break-words">{trip.notes}</p>}
                  </div>

                  {canModify && (
                    <div className="pt-3 border-t border-border flex flex-wrap items-center gap-2">
                      <Button variant="secondary" className="flex-1 h-11" onClick={() => openEditRiders(trip)}>
                        <UserCheck aria-hidden className="w-4 h-4" />
                        Edit riders
                      </Button>
                      <Button
                        variant="secondary"
                        className="h-11 text-danger hover:bg-danger-soft"
                        loading={cancellingId === trip.id}
                        onClick={() => handleCancelTrip(trip)}
                      >
                        <Trash2 aria-hidden className="w-4 h-4" />
                        Cancel
                      </Button>
                    </div>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {/* Schedule Inter-Campus Trip Sheet */}
      <Sheet
        open={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        title="Schedule inter-campus trip"
        className="sm:max-w-3xl"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => setIsCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="super-admin-inter-campus-form"
              loading={isSubmitting}
              disabled={
                isSubmitting ||
                !title.trim() ||
                totalCreateRiders < 1 ||
                !originCampusId ||
                !destinationCampusId ||
                originCampusId === destinationCampusId ||
                Boolean(preview?.error)
              }
            >
              {!isSubmitting && <Sparkles aria-hidden className="w-4 h-4" />}
              {isSubmitting ? "Allocating…" : "Schedule & auto-allocate"}
            </Button>
          </div>
        }
      >
        <form id="super-admin-inter-campus-form" onSubmit={handleCreateTrip} className="space-y-5">
          <p className="text-sm text-muted-foreground">
            Pick the campuses, departure time, and riders. Route, idle bus, and crew are assigned automatically.
          </p>

          <Field label="Trip title" required>
            <Input
              type="text"
              required
              autoComplete="off"
              maxLength={120}
              placeholder="Inter-campus science seminar"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Origin campus" required>
              <Select value={originCampusId} onChange={(e) => handleOriginChange(e.target.value)}>
                {data.campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Destination campus" required>
              <Select value={destinationCampusId} onChange={(e) => setDestinationCampusId(e.target.value)}>
                {data.campuses
                  .filter((c) => c.id !== originCampusId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Trip date" required>
              <Input
                type="date"
                required
                min={getTodayIST()}
                value={tripDate}
                onChange={(e) => handleTripDateChange(e.target.value)}
              />
            </Field>
            <Field label="Departure time" required>
              <Input
                type="time"
                required
                value={departureTime}
                onChange={(e) => setDepartureTime(e.target.value)}
                className="tabular-nums"
              />
            </Field>
          </div>

          <div className="p-3 rounded-xl bg-subtle border border-border space-y-3">
            <label className="flex items-start gap-3 cursor-pointer min-h-11">
              <input
                type="checkbox"
                checked={addReturnTrip}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setAddReturnTrip(checked);
                  if (checked) {
                    const nextRet = returnDate >= tripDate ? returnDate : tripDate;
                    setReturnDate(nextRet);
                    if (!keepBusTouched) setKeepBusBetweenDays(defaultKeepBusBetweenDays(tripDate, nextRet));
                  }
                }}
                className="mt-0.5 w-5 h-5 rounded accent-primary shrink-0"
              />
              <span className="min-w-0">
                <span className="text-sm font-medium text-foreground block">Also schedule return trip</span>
                <span className="text-xs text-muted-foreground block">
                  Schedule the return run back to {campusNameMap.get(originCampusId) || "origin campus"} (same day or multi-day).
                </span>
              </span>
            </label>

            {addReturnTrip && (
              <div className="pt-3 border-t border-border space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label="Return trip date" required>
                    <Input
                      type="date"
                      required
                      min={tripDate || getTodayIST()}
                      max={maxReturnDate}
                      value={returnDate}
                      onChange={(e) => handleReturnDateChange(e.target.value)}
                    />
                  </Field>
                  <Field label="Return departure time" required>
                    <Input
                      type="time"
                      required
                      value={returnDepartureTime}
                      onChange={(e) => setReturnDepartureTime(e.target.value)}
                      className="tabular-nums"
                    />
                  </Field>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <Badge tone={returnSpanDays === 0 ? "neutral" : "blue"}>
                    {returnSpanDays === 0
                      ? "Same day return"
                      : returnSpanDays === 1
                        ? "Overnight (1 day away)"
                        : `${returnSpanDays} days away`}
                  </Badge>
                  <span>Max {MAX_INTER_CAMPUS_SPAN_DAYS} days between legs</span>
                </div>

                {returnSpanDays > 0 && (
                  <label className="flex items-start gap-3 cursor-pointer min-h-11 pt-2 border-t border-border">
                    <input
                      type="checkbox"
                      checked={keepBusBetweenDays}
                      onChange={(e) => {
                        setKeepBusTouched(true);
                        setKeepBusBetweenDays(e.target.checked);
                      }}
                      className="mt-0.5 w-5 h-5 rounded accent-primary shrink-0"
                    />
                    <span className="min-w-0">
                      <span className="text-sm font-medium text-foreground block">
                        Keep same bus & crew until return
                      </span>
                      <span className="text-xs text-muted-foreground block">
                        {keepBusBetweenDays
                          ? `Bus and crew stay reserved for this trip through ${formatDate(returnDate)} (excluded from daily campus routes).`
                          : "Allocates a separate free bus and crew for the return run so the daily campus fleet stays available."}
                      </span>
                    </span>
                  </label>
                )}
              </div>
            )}
          </div>

          <div className="p-3 rounded-xl bg-subtle border border-border space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">Regular daily trip override</p>
                <p className="text-xs text-muted-foreground">
                  {overrideMode === "SMART"
                    ? "Keeps non-conflicting morning pickup (departure day) and afternoon drop (return day); pauses conflicting and away days."
                    : "Pauses both morning and evening regular daily buses on every covered date."}
                </p>
              </div>
              <Segmented
                label="Daily commute override mode"
                value={overrideMode}
                onChange={setOverrideMode}
                options={[
                  { value: "SMART", label: "Smart" },
                  { value: "FULL_DAY", label: "Full day" },
                ]}
              />
            </div>
          </div>

          <div className="p-3 rounded-xl bg-subtle border border-border space-y-3">
            <label className="flex items-start gap-3 cursor-pointer min-h-11">
              <input
                type="checkbox"
                checked={rsvpRequired}
                onChange={(e) => setRsvpRequired(e.target.checked)}
                className="mt-0.5 w-5 h-5 rounded accent-primary shrink-0"
              />
              <span className="min-w-0">
                <span className="text-sm font-medium text-foreground block">
                  Ask riders to accept or decline before cutoff (Email + App)
                </span>
                <span className="text-xs text-muted-foreground block">
                  {rsvpRequired
                    ? "Sends an invitation email and in-app alert. Regular daily buses stay safe until each rider accepts, and the bus automatically right-sizes (or cancels if 0 accept) at cutoff."
                    : "Mandatory trip: overrides regular daily rides immediately with no RSVP cutoff."}
                </span>
              </span>
            </label>

            {rsvpRequired && (
              <p className="pt-2 border-t border-border text-xs text-muted-foreground flex items-center gap-1.5">
                <Clock aria-hidden className="w-3.5 h-3.5 shrink-0 text-primary" />
                Locks and optimizes <strong className="text-foreground">30 min before departure</strong> (same as regular trips).
              </p>
            )}
          </div>

          {/* Step 2: Select Students & Teachers FIRST */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">
                Assign students & teachers ({totalCreateRiders} selected)
              </span>
              <span className="text-xs text-muted-foreground">
                {selectedStudentIds.length} student(s) · {selectedTeacherIds.length} teacher(s)
              </span>
            </div>

            {totalCreateRiders > 0 && (
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-2 rounded-xl bg-subtle">
                {selectedTeacherIds.map((id) => {
                  const r = allRiders.find((x) => x.kind === "TEACHER" && x.id === id);
                  if (!r) return null;
                  const dup = (selectedNameCounts.get(r.fullName.toLowerCase()) || 0) > 1;
                  return (
                    <button
                      key={`sel-t-${id}`}
                      type="button"
                      onClick={() => toggleCreateRider(r)}
                      className="inline-flex items-center gap-1 min-h-8 px-2.5 rounded-lg bg-card border border-border text-xs font-medium text-foreground hover:bg-danger-soft"
                    >
                      {r.fullName} (Teacher{dup && r.disambiguator ? ` · ${r.disambiguator}` : ""})
                      <X aria-hidden className="w-3 h-3" />
                    </button>
                  );
                })}
                {selectedStudentIds.map((id) => {
                  const r = allRiders.find((x) => x.kind === "STUDENT" && x.id === id);
                  if (!r) return null;
                  const dup = (selectedNameCounts.get(r.fullName.toLowerCase()) || 0) > 1;
                  return (
                    <button
                      key={`sel-s-${id}`}
                      type="button"
                      onClick={() => toggleCreateRider(r)}
                      className="inline-flex items-center gap-1 min-h-8 px-2.5 rounded-lg bg-card border border-border text-xs font-medium text-foreground hover:bg-danger-soft"
                    >
                      {r.fullName}{dup && r.disambiguator ? ` · ${r.disambiguator}` : ""}
                      <X aria-hidden className="w-3 h-3" />
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <Segmented
                label="Filter rider role"
                value={riderRoleFilter}
                onChange={setRiderRoleFilter}
                options={[
                  { value: "ALL", label: "All" },
                  { value: "STUDENT", label: "Students" },
                  { value: "TEACHER", label: "Teachers" },
                ]}
              />
              <Button
                type="button"
                size="sm"
                variant={originOnlyFilter ? "primary" : "secondary"}
                aria-pressed={originOnlyFilter}
                onClick={() => setOriginOnlyFilter((v) => !v)}
              >
                <MapPin aria-hidden className="w-3.5 h-3.5" />
                {originOnlyFilter ? `${campusNameMap.get(originCampusId) || "Origin"} only` : "All campuses"}
              </Button>
            </div>

            <div className="relative">
              <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                type="search"
                placeholder="Search students or teachers by name, ID or department"
                value={riderSearch}
                onChange={(e) => setRiderSearch(e.target.value)}
                autoComplete="off"
                className="pl-9"
              />
            </div>

            <ul className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
              {filteredCreateRiders.slice(0, 60).map((rider) => {
                const checked =
                  rider.kind === "STUDENT"
                    ? selectedStudentIds.includes(rider.id)
                    : selectedTeacherIds.includes(rider.id);
                return (
                  <li key={`${rider.kind}-${rider.id}`}>
                    <button
                      type="button"
                      onClick={() => toggleCreateRider(rider)}
                      className={cn(
                        "w-full min-h-11 p-2.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        checked ? "bg-brand-50 dark:bg-brand-950/60 border-primary" : "bg-card border-border hover:bg-subtle"
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-foreground flex flex-wrap items-center gap-1.5">
                          <span className="truncate">{rider.fullName}</span>
                          <Badge tone={rider.kind === "TEACHER" ? "blue" : "neutral"}>
                            {rider.kind === "TEACHER" ? "Teacher" : "Student"}
                          </Badge>
                        </p>
                        <p className="text-xs text-muted-foreground truncate">{rider.subtitle}</p>
                      </div>
                      <span
                        aria-hidden
                        className={cn(
                          "w-5 h-5 rounded-md border flex items-center justify-center shrink-0",
                          checked ? "bg-primary border-primary text-primary-foreground" : "border-border bg-background"
                        )}
                      >
                        {checked && <Check className="w-3.5 h-3.5" />}
                      </span>
                    </button>
                  </li>
                );
              })}
              {filteredCreateRiders.length === 0 && (
                <li className="p-4 text-center text-xs text-muted-foreground">
                  No students or teachers match that filter.
                </li>
              )}
              {filteredCreateRiders.length > 60 && (
                <li className="p-2 text-center text-xs text-muted-foreground">
                  Showing first 60 matches — search to narrow the list.
                </li>
              )}
            </ul>
          </div>

          {/* Step 3: Automatic Route & Multi-Bus Allocation Preview */}
          <div className="p-3.5 rounded-xl border border-border bg-card space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-primary flex items-center gap-1.5">
                <Sparkles aria-hidden className="w-3.5 h-3.5" />
                Automatic route & multi-bus allocation
              </span>
              {isPreviewLoading ? (
                <span className="text-xs text-muted-foreground">Checking fleet…</span>
              ) : preview && totalCreateRiders > 0 && preview.totalCampusActiveBuses > 0 ? (
                <Badge tone={preview.error ? "red" : preview.requiredBusCount > 1 ? "amber" : "green"}>
                  Needs {preview.requiredBusCount || "—"} bus{preview.requiredBusCount === 1 ? "" : "es"} · {preview.freeBusCount} of {preview.totalCampusActiveBuses} active free
                </Badge>
              ) : null}
            </div>

            {totalCreateRiders < 1 ? (
              <p className="text-xs text-muted-foreground">
                Select students and teachers above — we&apos;ll calculate how many buses are needed and which free buses to allocate.
              </p>
            ) : preview?.error ? (
              <Alert tone="danger">{preview.error}</Alert>
            ) : preview && preview.convoy.length > 0 ? (
              <div className="space-y-2.5">
                <div className="p-2.5 rounded-lg bg-subtle min-w-0 text-xs">
                  <p className="text-muted-foreground">Route</p>
                  <p className="font-semibold text-foreground truncate mt-0.5">{preview.route.name}</p>
                  <p className="text-muted-foreground mt-0.5">
                    {preview.route.distanceKm != null ? `${preview.route.distanceKm} km · ` : ""}~{preview.route.durationMins} min
                    {preview.route.mode === "AUTO_CREATE"
                      ? " · direct route created automatically"
                      : preview.route.mode === "REVERSED"
                        ? " · reverse corridor"
                        : ""}
                    {` · ${preview.totalFreeCapacity} free seats at origin`}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {preview.convoy.map((bus) => (
                    <div key={`convoy-out-${bus.busId}`} className="p-2.5 rounded-lg bg-subtle border border-border min-w-0 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-semibold text-foreground truncate">
                          {preview.convoy.length > 1 ? `Bus ${bus.convoyIndex}: ` : ""}Bus {bus.busNumber}
                        </p>
                        <Badge tone="blue">{bus.assignedTotal}/{bus.capacity} seats</Badge>
                      </div>
                      <p className="text-muted-foreground">
                        {bus.assignedTeacherCount} teacher(s) · {bus.assignedStudentCount} student(s) · {bus.unusedSeats} spare
                      </p>
                      <p className="text-muted-foreground truncate">
                        {bus.driverName || "No free driver"}
                        {bus.conductorName ? ` · ${bus.conductorName}` : ""}
                      </p>
                    </div>
                  ))}
                </div>

                <p className="text-xs text-muted-foreground tabular-nums">
                  <Calendar aria-hidden className="w-3.5 h-3.5 inline mr-1" />
                  Outbound ({formatDate(preview.outboundWindow.tripDate)}): {formatTime(preview.outboundWindow.departureTime)} → {formatTime(preview.outboundWindow.arrivalTime)}
                  {preview.returnWindow
                    ? ` · Return (${formatDate(preview.returnWindow.tripDate)}): ${formatTime(preview.returnWindow.departureTime)} → ${formatTime(preview.returnWindow.arrivalTime)}`
                    : ""}
                </p>

                {preview.returnConvoy.length > 0 && !preview.keepBusBetweenDays && (
                  <div className="text-xs text-muted-foreground space-y-1">
                    <p className="font-medium text-foreground">Separate return allocation:</p>
                    <div className="flex flex-wrap gap-1.5">
                      {preview.returnConvoy.map((rb) => (
                        <Badge key={`convoy-ret-${rb.busId}`} tone="neutral">
                          Bus {rb.busNumber} ({rb.assignedTotal}/{rb.capacity}){rb.driverName ? ` · ${rb.driverName}` : ""}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {preview.overrideSummary && (
                  <div className="p-2.5 rounded-lg bg-brand-50 dark:bg-brand-950/40 border border-primary/20 text-xs space-y-1">
                    <p className="font-medium text-foreground">
                      Daily override: {preview.overridePlan.length} day(s) covered
                      {preview.overrideSummary.regularRidesToPause > 0
                        ? ` · will pause ${preview.overrideSummary.regularRidesToPause} scheduled regular ride(s)`
                        : " · future regular rides on these dates will be paused automatically"}
                      {preview.overrideSummary.walletHoldReleasePaise > 0
                        ? ` (auto-releases ₹${(preview.overrideSummary.walletHoldReleasePaise / 100).toFixed(0)} in wallet holds)`
                        : ""}
                      .
                    </p>
                    {preview.overrideSummary.alreadyBoardedCount > 0 && (
                      <p className="text-warning">
                        {preview.overrideSummary.alreadyBoardedCount} rider(s) already boarded a regular bus today (kept intact).
                      </p>
                    )}
                  </div>
                )}

                {preview.warnings.length > 0 && (
                  <Alert tone="warning">{preview.warnings.join(" ")}</Alert>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Calculating best buses and crew…</p>
            )}
          </div>

          <Field label="Notes (optional)">
            <Textarea
              maxLength={300}
              rows={2}
              placeholder="Gate instructions or coordinator contact"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
        </form>
      </Sheet>

      {/* Edit Riders Sheet */}
      <Sheet
        open={editingTrip != null}
        onClose={() => setEditingTrip(null)}
        title={editingTrip ? `Riders · ${editingTrip.title}` : ""}
        className="sm:max-w-2xl"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditingTrip(null)}>
              Cancel
            </Button>
            <Button onClick={handleSaveRiders} loading={isSavingRiders}>
              {!isSavingRiders && <Check aria-hidden className="w-4 h-4" />}
              {isSavingRiders ? "Saving…" : "Save riders"}
            </Button>
          </div>
        }
      >
        {editingTrip && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-muted-foreground">
                Bus {editingTrip.busNumber ?? "unassigned"} · Capacity:{" "}
                <strong className="text-foreground">{editingTrip.busCapacity ?? "—"} seats</strong>
              </span>
              <Badge
                tone={
                  editingTrip.busCapacity && editStudentIds.length + editTeacherIds.length > editingTrip.busCapacity
                    ? "red"
                    : "blue"
                }
              >
                {editStudentIds.length + editTeacherIds.length} selected
              </Badge>
            </div>

            {editingTrip.tripLeg !== "SINGLE" && (
              <label className="flex items-start gap-3 p-2.5 rounded-xl bg-subtle border border-border cursor-pointer min-h-11">
                <input
                  type="checkbox"
                  checked={editApplyPaired}
                  onChange={(e) => setEditApplyPaired(e.target.checked)}
                  className="mt-0.5 w-5 h-5 rounded accent-primary shrink-0"
                />
                <span className="text-xs text-muted-foreground">
                  <span className="text-sm font-medium text-foreground block">
                    Sync with paired {editingTrip.tripLeg === "OUTBOUND" ? "return" : "outbound"} leg
                  </span>
                  Updates both legs and restores eligible regular daily rides for removed riders.
                </span>
              </label>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <Segmented
                label="Filter rider type"
                value={editRoleFilter}
                onChange={setEditRoleFilter}
                options={[
                  { value: "ALL", label: "All" },
                  { value: "STUDENT", label: "Students" },
                  { value: "TEACHER", label: "Teachers" },
                ]}
              />
              <div className="relative flex-1">
                <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  type="search"
                  placeholder="Search people"
                  value={editSearch}
                  onChange={(e) => setEditSearch(e.target.value)}
                  className="pl-9"
                />
              </div>
            </div>

            <ul className="max-h-96 overflow-y-auto space-y-1.5 pr-1">
              {filteredEditRiders.slice(0, 60).map((rider) => {
                const checked =
                  rider.kind === "STUDENT"
                    ? editStudentIds.includes(rider.id)
                    : editTeacherIds.includes(rider.id);
                return (
                  <li key={`edit-${rider.kind}-${rider.id}`}>
                    <button
                      type="button"
                      onClick={() => toggleEditRider(rider)}
                      className={cn(
                        "w-full min-h-11 p-2.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors",
                        checked ? "bg-brand-50 dark:bg-brand-950/60 border-primary" : "bg-card border-border hover:bg-subtle"
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-foreground flex items-center gap-1.5">
                          <span className="truncate">{rider.fullName}</span>
                          <Badge tone={rider.kind === "TEACHER" ? "blue" : "neutral"}>
                            {rider.kind === "TEACHER" ? "Teacher" : "Student"}
                          </Badge>
                        </p>
                        <p className="text-xs text-muted-foreground truncate">{rider.subtitle}</p>
                      </div>
                      <span
                        aria-hidden
                        className={cn(
                          "w-5 h-5 rounded-md border flex items-center justify-center shrink-0",
                          checked ? "bg-primary border-primary text-primary-foreground" : "border-border bg-background"
                        )}
                      >
                        {checked && <Check className="w-3.5 h-3.5" />}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </Sheet>
    </div>
  );
}
