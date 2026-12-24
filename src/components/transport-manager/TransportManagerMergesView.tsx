"use client";

import React, { useState, useEffect } from "react";
import { GitMerge, RefreshCw, Zap } from "lucide-react";
import { Alert, Button, Field, IconButton, Input, PageHeader, Segmented, Select, Sheet, Stat, Textarea, useConfirm, useToast } from "@/components/ui";
import { store } from "@/lib/client-store";
import type {
  DispatchBus,
  DispatchConfig,
  MergePoint,
  MergeSuggestion,
  ReconciliationRun,
  TransportManagerMergesProps,
} from "./merges-types";
import { DisassemblyList, StitchList } from "./MergesSuggestionCards";
import { MergesDispatchTab } from "./MergesDispatchTab";
import { MergeHistoryTab, MergePointsTab } from "./MergesRecordsTabs";
import { guideHref } from "@/lib/guides/guide-href";

export type {
  DispatchBus,
  DispatchConfig,
  MergePoint,
  MergeSuggestion,
  ReconciliationRun,
  TransportManagerMergesProps,
} from "./merges-types";

type MergesTab = "disassembly" | "stitching" | "dispatch" | "mergePoints" | "history";

export default function TransportManagerMergesView({
  initialSuggestions = [],
  initialMergePoints = [],
}: TransportManagerMergesProps = {}) {
  const confirm = useConfirm();
  const toast = useToast();
  const [savingPoint, setSavingPoint] = useState(false);
  const [suggestions, setSuggestions] = useState<MergeSuggestion[]>(initialSuggestions);
  const [mergePoints, setMergePoints] = useState<MergePoint[]>(initialMergePoints);
  const [latestRecon, setLatestRecon] = useState<ReconciliationRun | null>(null);
  const [dispatchConfig, setDispatchConfig] = useState<DispatchConfig>({
    min_occupancy_percent: 80,
    max_wait_minutes: 15,
    progressive_dispatch_enabled: true,
  });
  const [dispatchQueue, setDispatchQueue] = useState<DispatchBus[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isReconciling, setIsReconciling] = useState(false);
  const [isExecutingAll, setIsExecutingAll] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);

  // Active Tab
  const [activeTab, setActiveTab] = useState<MergesTab>("disassembly");

  // Reject Modal State
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [selectedSuggestionForReject, setSelectedSuggestionForReject] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");

  // Add Merge Point Modal
  const [addPointModalOpen, setAddPointModalOpen] = useState(false);
  const [newPointForm, setNewPointForm] = useState({
    routeId: "",
    stopId: "",
    name: "",
    code: "",
    description: "",
  });

  const fetchData = async () => {
    try {
      setIsLoading(true);

      const [sugRes, ptsRes, dispRes] = await Promise.all([
        fetch("/api/merges"),
        fetch("/api/merges/points"),
        fetch("/api/dispatch"),
      ]);

      const sugData = await sugRes.json();
      if (sugData.success) {
        setSuggestions(sugData.suggestions || []);
        if (sugData.latestReconciliation) setLatestRecon(sugData.latestReconciliation);
      }

      const ptsData = await ptsRes.json();
      if (ptsData.success) setMergePoints(ptsData.points || []);

      const dispData = await dispRes.json();
      if (dispData.success) {
        if (dispData.config) setDispatchConfig(dispData.config);
        if (dispData.queue) setDispatchQueue(dispData.queue);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  // Trigger Automatic Attendance Reconciliation & Opportunity Detection (Approach C)
  const handleReconcileAndDetect = async () => {
    try {
      setIsReconciling(true);
      setStatusMessage(null);
      const res = await fetch("/api/merges", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "RECONCILE_AND_DETECT",
        }),
      });
      const data = await res.json();

      if (data.success) {
        setStatusMessage({
          text: `Attendance checked: ${data.plan?.summary?.totalAbsentPruned || 0} absent students removed from the evening list. Found ${data.detectedCount} buses that can be merged.`,
          type: "success",
        });
        fetchData();
      } else {
        setStatusMessage({ text: data.message || "Reconciliation failed.", type: "error" });
      }
    } catch (err: any) {
      setStatusMessage({ text: err.message || "Network error.", type: "error" });
    } finally {
      setIsReconciling(false);
    }
  };

  // 1-Click Auto-Pilot: Execute All Pending Recommended Disassemblies & Stitches
  const handleExecuteAll = async () => {
    const ok = await confirm({
      title: `Merge all ${pendingSuggestions.length} suggested buses?`,
      message: "Riders move to the merged buses and the freed buses are taken off these runs. Their crews and riders are told.",
      confirmLabel: "Merge all",
      destructive: true,
    });
    if (!ok) return;
    try {
      setIsExecutingAll(true);
      setStatusMessage(null);
      const res = await fetch("/api/merges", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "EXECUTE_ALL_RECOMMENDED",
        }),
      });
      const data = await res.json();

      if (data.success) {
        setStatusMessage({ text: data.message, type: "success" });
        fetchData();
      } else {
        setStatusMessage({ text: data.message || "Execution failed.", type: "error" });
      }
    } catch (err: any) {
      setStatusMessage({ text: err.message || "Error running auto-pilot.", type: "error" });
    } finally {
      setIsExecutingAll(false);
    }
  };

  // Approve Single Suggestion
  const handleApprove = async (suggestionId: string) => {
    try {
      setStatusMessage(null);
      const res = await fetch("/api/merges", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "APPROVE",
          suggestionId,
        }),
      });
      const data = await res.json();

      if (data.success) {
        setStatusMessage({ text: data.message, type: "success" });
        fetchData();
      } else {
        setStatusMessage({ text: data.message, type: "error" });
      }
    } catch (err: any) {
      setStatusMessage({ text: err.message || "Error executing suggestion.", type: "error" });
    }
  };

  // Submit Rejection
  const handleSubmitReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSuggestionForReject) return;

    try {
      const res = await fetch("/api/merges", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REJECT",
          suggestionId: selectedSuggestionForReject,
          rejectionReason,
        }),
      });
      const data = await res.json();

      if (data.success) {
        setStatusMessage({ text: "Suggestion marked as rejected.", type: "success" });
        setRejectModalOpen(false);
        setSelectedSuggestionForReject(null);
        setRejectionReason("");
        fetchData();
      } else {
        setStatusMessage({ text: data.message, type: "error" });
      }
    } catch (err: any) {
      setStatusMessage({ text: err.message || "Error rejecting suggestion.", type: "error" });
    }
  };

  // Progressive Dispatch Configuration Save
  const handleSaveDispatchConfig = async () => {
    try {
      const res = await fetch("/api/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_CONFIG",
          minOccupancyPercent: dispatchConfig.min_occupancy_percent,
          maxWaitMinutes: dispatchConfig.max_wait_minutes,
          enabled: dispatchConfig.progressive_dispatch_enabled,
        }),
      });
      const data = await res.json();

      if (data.success) {
        setStatusMessage({ text: "Dispatch rule saved.", type: "success" });
        fetchData();
      }
    } catch (e) {
      console.error(e);
    }
  };

  // Filter lists
  // Routes of the manager's campuses (client store is campus-scoped) and the stops on the chosen route.
  const pointRoutes = store.getRoutes();
  const pointStops = pointRoutes.find((r) => r.id === newPointForm.routeId)?.stops || [];
  const handleAddPoint = async () => {
    const f = newPointForm;
    if (!f.routeId || !f.stopId || !f.name.trim() || !f.code.trim()) {
      toast("Choose a route and a stop, and enter a name and a code.", { tone: "error" });
      return;
    }
    setSavingPoint(true);
    try {
      const res = await fetch("/api/merges/points", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ routeId: f.routeId, stopId: f.stopId, name: f.name.trim(), code: f.code.trim(), description: f.description.trim() || undefined }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.message || d.error || "Could not add the merge stop.");
      toast(`Merge stop ${f.code.trim().toUpperCase()} added.`);
      setAddPointModalOpen(false);
      setNewPointForm({ routeId: "", stopId: "", name: "", code: "", description: "" });
      fetchData();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setSavingPoint(false);
    }
  };

  const pendingSuggestions = suggestions.filter((s) => s.status === "PENDING");
  const historySuggestions = suggestions.filter((s) => s.status !== "PENDING");

  const disassemblySuggestions = pendingSuggestions.filter(
    (s) => s.orchestrationType !== "ROUTE_STITCH_CONSOLIDATION"
  );
  const routeStitchSuggestions = pendingSuggestions.filter(
    (s) => s.orchestrationType === "ROUTE_STITCH_CONSOLIDATION"
  );

  const totalFuelSaved = suggestions
    .filter((s) => s.status === "APPROVED")
    .reduce((acc, curr) => acc + (curr.fuelSavedLiters || 0), 0);

  const openReject = (id: string) => {
    setSelectedSuggestionForReject(id);
    setRejectModalOpen(true);
  };

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <PageHeader
        title="Combine buses"
        description="Merge half-empty buses to save diesel."
        info={{ text: "When students are absent, merge half-empty buses at a merge stop, or join two quiet routes.", href: guideHref("transport_manager") }}
        actions={
          <>
            <Button onClick={handleReconcileAndDetect} loading={isReconciling}>
              {!isReconciling && <GitMerge aria-hidden className="w-4 h-4" />}
              {isReconciling ? "Checking attendance…" : "Check attendance"}
            </Button>
            {pendingSuggestions.length > 0 && (
              <Button variant="success" onClick={handleExecuteAll} loading={isExecutingAll}>
                {!isExecutingAll && <Zap aria-hidden className="w-4 h-4" />}
                {isExecutingAll ? "Merging…" : `Merge all (${pendingSuggestions.length})`}
              </Button>
            )}
            <IconButton variant="secondary" label="Refresh" onClick={fetchData} loading={isLoading} icon={<RefreshCw className="w-4 h-4" />} />
          </>
        }
      />

      {statusMessage && (
        <Alert
          tone={statusMessage.type === "success" ? "success" : "danger"}
          action={
            <Button variant="ghost" size="sm" onClick={() => setStatusMessage(null)}>
              Dismiss
            </Button>
          }
        >
          {statusMessage.text}
        </Alert>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat
          label="Incoming check-ins"
          value={latestRecon ? latestRecon.total_incoming_attendees : "Not checked"}
          hint="Students on campus"
        />
        <Stat
          label="Absent students removed"
          value={latestRecon ? latestRecon.total_absentees_pruned : "Not checked"}
          hint="From the outgoing list"
        />
        <Stat
          label="Possible merges"
          value={pendingSuggestions.length}
          hint={`${disassemblySuggestions.length} same route · ${routeStitchSuggestions.length} joined routes`}
        />
        <Stat
          label="Fuel saved"
          value={`${totalFuelSaved.toFixed(1)} L`}
          hint={`≈ ₹${(totalFuelSaved * 90).toLocaleString("en-IN")} of diesel`}
        />
      </div>

      <Segmented<MergesTab>
        label="Combine buses sections"
        value={activeTab}
        onChange={setActiveTab}
        options={[
          { value: "disassembly", label: `Same route (${disassemblySuggestions.length})` },
          { value: "stitching", label: `Join routes (${routeStitchSuggestions.length})` },
          { value: "dispatch", label: `Dispatch (${dispatchQueue.length})` },
          { value: "mergePoints", label: `Merge stops (${mergePoints.length})` },
          { value: "history", label: `History (${historySuggestions.length})` },
        ]}
      />

      {activeTab === "disassembly" && (
        <DisassemblyList suggestions={disassemblySuggestions} onApprove={handleApprove} onReject={openReject} />
      )}
      {activeTab === "stitching" && (
        <StitchList suggestions={routeStitchSuggestions} onApprove={handleApprove} onReject={openReject} />
      )}
      {activeTab === "dispatch" && (
        <MergesDispatchTab
          config={dispatchConfig}
          onConfigChange={setDispatchConfig}
          onSave={handleSaveDispatchConfig}
          queue={dispatchQueue}
        />
      )}
      {activeTab === "mergePoints" && <MergePointsTab points={mergePoints} onAdd={() => setAddPointModalOpen(true)} />}
      {activeTab === "history" && <MergeHistoryTab history={historySuggestions} />}

      <Sheet
        open={addPointModalOpen}
        onClose={() => setAddPointModalOpen(false)}
        title="Add a merge stop"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => setAddPointModalOpen(false)}>Cancel</Button>
            <Button onClick={handleAddPoint} loading={savingPoint}>Add merge stop</Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Field label="Route" required>
            <Select value={newPointForm.routeId} onChange={(e) => setNewPointForm({ ...newPointForm, routeId: e.target.value, stopId: "" })}>
              <option value="">Choose a route</option>
              {pointRoutes.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Stop on this route" required hint="Where the two buses meet.">
            <Select value={newPointForm.stopId} disabled={!newPointForm.routeId} onChange={(e) => {
              const st = pointStops.find((x) => x.stopId === e.target.value)?.stop;
              setNewPointForm({ ...newPointForm, stopId: e.target.value, name: newPointForm.name || st?.name || "" });
            }}>
              <option value="">{newPointForm.routeId ? "Choose a stop" : "Choose a route first"}</option>
              {pointStops.map((rs) => (
                <option key={rs.stopId} value={rs.stopId}>{rs.stop?.name || "Stop"}</option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Name" required>
              <Input value={newPointForm.name} maxLength={80} onChange={(e) => setNewPointForm({ ...newPointForm, name: e.target.value })} />
            </Field>
            <Field label="Code" required hint="Short and unique, for example MP-1.">
              <Input value={newPointForm.code} maxLength={20} onChange={(e) => setNewPointForm({ ...newPointForm, code: e.target.value.toUpperCase() })} />
            </Field>
          </div>
          <Field label="Notes (optional)">
            <Textarea rows={2} value={newPointForm.description} maxLength={200} onChange={(e) => setNewPointForm({ ...newPointForm, description: e.target.value })} />
          </Field>
        </div>
      </Sheet>

      <Sheet
        open={rejectModalOpen}
        onClose={() => setRejectModalOpen(false)}
        title="Reject this merge?"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => setRejectModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleSubmitReject}>
              Reject merge
            </Button>
          </div>
        }
      >
        <Field label="Reason" hint="For example: driver asked for this shift, campus event, maintenance.">
          <Textarea rows={3} value={rejectionReason} onChange={(e) => setRejectionReason(e.target.value)} />
        </Field>
      </Sheet>
    </div>
  );
}
