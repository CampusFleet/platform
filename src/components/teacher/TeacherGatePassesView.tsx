"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, BusFront, Check, CheckCircle2, Clock, Phone, ShieldCheck, X, XCircle, MinusCircle } from "lucide-react";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";
import { Alert, Badge, Button, Card, EmptyState, Field, IconButton, Input, PageHeader, Segmented, Select } from "@/components/ui";
import { getSafePhotoUrl } from "@/lib/image-utils";
import type { GatePassItem } from "@/lib/teachers/gate-passes";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TEACHER_GATE_PASSES_TOUR_ID, teacherGatePassesTourSteps } from "@/lib/tours/teacher";
import { guideHref } from "@/lib/guides/guide-href";

/**
 * Teacher review of leave-early requests. Approving books the student on the bus they picked
 * (review_early_departure); the server re-checks that this teacher teaches the student's class.
 */
type Filter = "PENDING" | "APPROVED" | "REJECTED" | "ALL";

const STATUS_TONE: Record<GatePassItem["status"], "amber" | "green" | "red" | "neutral"> = {
  PENDING: "amber",
  APPROVED: "green",
  REJECTED: "red",
  WITHDRAWN: "neutral",
  EXPIRED: "neutral",
};
const STATUS_LABEL: Record<GatePassItem["status"], string> = {
  PENDING: "Waiting",
  APPROVED: "Approved",
  REJECTED: "Not approved",
  WITHDRAWN: "Withdrawn",
  EXPIRED: "Expired",
};

export default function TeacherGatePassesView({
  initialRequests,
  classes,
}: {
  initialRequests: GatePassItem[];
  classes: { id: string; name: string }[];
}) {
  const [requests, setRequests] = useState(initialRequests);
  const [filter, setFilter] = useState<Filter>("PENDING");
  const [classId, setClassId] = useState("ALL");
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  // Request steps point at the first card shown (same data-tour on every card; the tour uses the first).
  useAutoTour(TEACHER_GATE_PASSES_TOUR_ID, teacherGatePassesTourSteps);

  const counts = useMemo(
    () => ({
      PENDING: requests.filter((r) => r.status === "PENDING").length,
      APPROVED: requests.filter((r) => r.status === "APPROVED").length,
      REJECTED: requests.filter((r) => r.status === "REJECTED").length,
      ALL: requests.length,
    }),
    [requests]
  );
  const shown = requests.filter((r) => (filter === "ALL" || r.status === filter) && (classId === "ALL" || r.classId === classId));

  const reload = async () => {
    const res = await fetch("/api/teacher/early-departures", { credentials: "include", cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) setRequests(data.requests);
  };

  const decide = async (r: GatePassItem, approve: boolean) => {
    setBusy(r.id);
    setMessage(null);
    try {
      const res = await fetch("/api/teacher/early-departures", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: r.id, status: approve ? "APPROVED" : "REJECTED", remarks: remarks[r.id] || "" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Could not save the decision.");
      setMessage({
        ok: true,
        text: approve
          ? `${r.studentName || "The student"} is booked on the earlier bus and has been told.`
          : `${r.studentName || "The student"} has been told. Their usual bus home is unchanged.`,
      });
      await reload();
    } catch (e) {
      setMessage({ ok: false, text: (e as Error).message });
      await reload();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="min-h-dvh bg-background text-foreground pb-24">
      <UnifiedAppHeader
        portalTitle="CampusFleet"
        portalSubtitle="Teacher"
        navLinks={[
          { href: "/teacher", label: "Teacher desk" },
          { href: "/teacher/attendance", label: "Attendance" },
          { href: "/teacher/schedule", label: "Timetable" },
          { href: "/teacher/gate-passes", label: "Gate passes" },
          { href: "/teacher/commute", label: "My commute" },
        ]}
      />
      <main id="main" className="w-full max-w-3xl mx-auto px-4 py-4 sm:py-6 space-y-4">
        <PageHeader
          back={
            <Link
              href="/teacher"
              className="inline-flex items-center gap-1.5 h-11 -ml-2 px-2 rounded-xl text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeft aria-hidden className="w-4 h-4" /> Teacher desk
            </Link>
          }
          title="Gate passes"
          description="Students asking to leave early today."
          info={{
            text: "Students in your classes can ask to go home on an earlier bus. Approving books them on the bus they picked and frees their usual seat.",
            href: guideHref("teacher"),
          }}
        />
        {message && (
          <Alert
            tone={message.ok ? "success" : "danger"}
            action={<IconButton size="sm" label="Dismiss" icon={<X className="w-4 h-4" />} onClick={() => setMessage(null)} />}
          >
            <span className="break-words">{message.text}</span>
          </Alert>
        )}
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
          <div data-tour="teacher-gate-filter" className="min-w-0">
            <Segmented<Filter>
              label="Request status"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "PENDING", label: `Waiting (${counts.PENDING})` },
                { value: "APPROVED", label: `Approved (${counts.APPROVED})` },
                { value: "REJECTED", label: `Not approved (${counts.REJECTED})` },
                { value: "ALL", label: `All (${counts.ALL})` },
              ]}
            />
          </div>
          {classes.length > 1 && (
            <Select value={classId} onChange={(e) => setClassId(e.target.value)} className="sm:max-w-[14rem] sm:ml-auto" aria-label="Class">
              <option value="ALL">All classes</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          )}
        </div>

        {shown.length === 0 ? (
          <EmptyState icon={<ShieldCheck className="w-5 h-5" />} title={filter === "PENDING" ? "Nothing waiting" : "No requests here"}>
            {filter === "PENDING" ? "New leave-early requests from your classes show up here." : "Try another filter."}
          </EmptyState>
        ) : (
          <div className="space-y-3">
            {shown.map((r) => (
              <Card key={r.id} data-tour="teacher-gate-request" className="space-y-3">
                <div className="flex items-start gap-3 min-w-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={getSafePhotoUrl(r.studentPhoto || undefined)}
                    alt=""
                    className="w-10 h-10 rounded-full object-cover bg-subtle shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">{r.studentName || "Name not set"}</div>
                        <div className="text-xs text-muted-foreground truncate">{r.className || "Class not set"}{r.requestDate ? ` · ${r.requestDate}` : ""}</div>
                      </div>
                      <Badge tone={STATUS_TONE[r.status]}>
                        <StatusIcon status={r.status} />
                        {STATUS_LABEL[r.status] ?? r.status}
                      </Badge>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-sm text-foreground min-w-0">
                  <BusFront aria-hidden className="w-4 h-4 shrink-0 text-primary" />
                  <span className="truncate">
                    Wants: {r.shiftName || "Earlier bus"}{r.departs ? `, ${r.departs}` : ""}
                    {r.status === "APPROVED" && r.busNumber != null ? ` · booked on Bus ${r.busNumber}` : ""}
                  </span>
                </div>

                <p className="p-3 rounded-xl bg-subtle text-sm break-words">{r.reason}</p>
                {r.teacherRemarks && <p className="text-xs text-muted-foreground break-words">Your note: {r.teacherRemarks}</p>}

                {r.status === "PENDING" && (
                  <div className="space-y-2">
                    <Field label="Note for the student (optional)">
                      <Input
                        data-tour="teacher-gate-note"
                        type="text"
                        autoComplete="off"
                        value={remarks[r.id] || ""}
                        onChange={(e) => setRemarks((p) => ({ ...p, [r.id]: e.target.value }))}
                        maxLength={300}
                      />
                    </Field>
                    <div className="grid grid-cols-2 gap-2">
                      <Button data-tour="teacher-gate-approve" variant="success" loading={busy === r.id} onClick={() => decide(r, true)}>
                        <Check aria-hidden className="w-4 h-4" /> Approve
                      </Button>
                      <Button data-tour="teacher-gate-decline" variant="secondary" disabled={busy === r.id} onClick={() => decide(r, false)}>
                        <X aria-hidden className="w-4 h-4" /> Don&apos;t approve
                      </Button>
                    </div>
                  </div>
                )}
                {r.studentPhone && (
                  <a
                    href={`tel:${r.studentPhone}`}
                    className="inline-flex items-center gap-1.5 h-11 px-3 -ml-3 rounded-xl text-sm font-semibold text-primary hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Phone aria-hidden className="w-4 h-4" /> Call student
                  </a>
                )}
              </Card>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

function StatusIcon({ status }: { status: GatePassItem["status"] }) {
  const Icon = status === "APPROVED" ? CheckCircle2 : status === "REJECTED" ? XCircle : status === "PENDING" ? Clock : MinusCircle;
  return <Icon aria-hidden className="w-3.5 h-3.5" />;
}
