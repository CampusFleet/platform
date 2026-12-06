"use client";

import React from "react";
import { AlertTriangle, Building2, Bus, Pencil, RefreshCw, Search, Send, ShieldCheck, Smartphone, Sparkles, Users, X } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Field, IconButton, Input, Select, Skeleton, cn } from "@/components/ui";
import type { RoleSalaryDefault, StaffPayrollRecord } from "../StaffSalaryManagementView";
import { RoleBadge, StaffAvatar, freqLabel, inr, payoutDestination } from "./shared";

export interface RosterActions {
  onOpen: (s: StaffPayrollRecord) => void;
  onEditSalary: (s: StaffPayrollRecord) => void;
  onBonus: (s: StaffPayrollRecord) => void;
  onPay: (s: StaffPayrollRecord) => void;
  onPayout: (s: StaffPayrollRecord) => void;
  onSync: (ids: string[]) => void;
}

export function SalaryRoster({
  loading,
  filteredStaff,
  roleDefaultsMap,
  outOfSyncStaffList,
  searchQuery,
  onSearch,
  roleFilter,
  onRoleFilter,
  freqFilter,
  onFreqFilter,
  viewMode,
  selectedStaffIds,
  selectedCount,
  selectedTotalNet,
  onToggleAll,
  onToggleRow,
  onClearSelection,
  onBulkBonus,
  onPaySelected,
  actions,
}: {
  loading: boolean;
  filteredStaff: StaffPayrollRecord[];
  roleDefaultsMap: Map<string, RoleSalaryDefault>;
  outOfSyncStaffList: StaffPayrollRecord[];
  searchQuery: string;
  onSearch: (q: string) => void;
  roleFilter: string;
  onRoleFilter: (v: string) => void;
  freqFilter: string;
  onFreqFilter: (v: string) => void;
  viewMode: "GRID" | "TABLE";
  selectedStaffIds: string[];
  selectedCount: number;
  selectedTotalNet: number;
  onToggleAll: () => void;
  onToggleRow: (id: string) => void;
  onClearSelection: () => void;
  onBulkBonus: () => void;
  onPaySelected: () => void;
  actions: RosterActions;
}) {
  const allSelected = filteredStaff.length > 0 && selectedStaffIds.length === filteredStaff.length;
  const thClass = "p-3 text-xs font-medium text-muted-foreground";

  return (
    <div className={cn("space-y-4", selectedCount > 0 && "pb-28")}>
      {outOfSyncStaffList.length > 0 && (
        <Alert
          tone="warning"
          title={`${outOfSyncStaffList.length} staff paid differently from their role rate`}
          action={
            <Button size="sm" variant="secondary" className="h-11 sm:h-9" onClick={() => actions.onSync(outOfSyncStaffList.map((s) => s.staffId))}>
              <RefreshCw aria-hidden className="w-4 h-4" />
              Match all
            </Button>
          }
        >
          Their base salary does not match the current role rate.
        </Alert>
      )}

      <Card className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_11rem_11rem]">
        <Field label="Search staff">
          <div className="relative">
            <Search aria-hidden className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearch(e.target.value)}
              placeholder="Name, code, licence or phone"
              autoComplete="off"
              className="pl-9"
            />
          </div>
        </Field>
        <Field label="Role">
          <Select value={roleFilter} onChange={(e) => onRoleFilter(e.target.value)}>
            <option value="ALL">All roles</option>
            <option value="driver">Drivers</option>
            <option value="conductor">Conductors</option>
            <option value="transport_manager">Managers</option>
            <option value="transport_admin">Admins</option>
          </Select>
        </Field>
        <Field label="Pay cycle">
          <Select value={freqFilter} onChange={(e) => onFreqFilter(e.target.value)}>
            <option value="ALL">All cycles</option>
            <option value="MONTHLY">Monthly</option>
            <option value="WEEKLY">Weekly</option>
            <option value="DAILY">Daily</option>
          </Select>
        </Field>
      </Card>

      {loading && filteredStaff.length === 0 ? (
        <div className="space-y-3" aria-busy>
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      ) : filteredStaff.length === 0 ? (
        <Card>
          <EmptyState icon={<Users className="w-6 h-6" />} title="No staff found">Try another search, role or pay cycle.</EmptyState>
        </Card>
      ) : (
        <>
          <label className="flex items-center gap-3 min-h-11 px-1 text-sm text-foreground cursor-pointer w-fit">
            <input type="checkbox" checked={allSelected} onChange={onToggleAll} className="w-5 h-5 rounded accent-primary" />
            Select all {filteredStaff.length}
          </label>

          {/* Cards: always below lg; on lg+ only in card view */}
          <ul className={cn("grid grid-cols-1 md:grid-cols-2 gap-4", viewMode === "TABLE" ? "lg:hidden" : "lg:grid-cols-3")}>
            {filteredStaff.map((staff) => (
              <li key={staff.staffId}>
                <StaffCard
                  staff={staff}
                  selected={selectedStaffIds.includes(staff.staffId)}
                  onToggle={() => onToggleRow(staff.staffId)}
                  actions={actions}
                />
              </li>
            ))}
          </ul>

          {viewMode === "TABLE" && (
            <Card className="hidden lg:block p-0 sm:p-0 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-subtle border-b border-border">
                    <tr>
                      <th className="p-3 w-12">
                        <span className="sr-only">Select</span>
                      </th>
                      <th className={thClass}>Staff</th>
                      <th className={thClass}>Role</th>
                      <th className={`${thClass} text-right`}>Base pay</th>
                      <th className={thClass}>Cycle</th>
                      <th className={thClass}>Paid to</th>
                      <th className={`${thClass} text-center`}>Trips this month</th>
                      <th className={`${thClass} text-right`}>Net payable</th>
                      <th className={`${thClass} text-right`}>Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredStaff.map((staff) => {
                      const isSelected = selectedStaffIds.includes(staff.staffId);
                      const rd = roleDefaultsMap.get(staff.role.toLowerCase());
                      return (
                        <tr key={staff.staffId} className={isSelected ? "bg-brand-50/60 dark:bg-brand-950/30" : "hover:bg-subtle/50"}>
                          <td className="p-3 text-center">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => onToggleRow(staff.staffId)}
                              aria-label={`Select ${staff.fullName}`}
                              className="w-5 h-5 rounded accent-primary"
                            />
                          </td>
                          <td className="p-3">
                            <button
                              type="button"
                              onClick={() => actions.onOpen(staff)}
                              className="flex items-center gap-3 text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <StaffAvatar staff={staff} size="sm" />
                              <span className="min-w-0">
                                <span className="flex items-center gap-1.5 font-semibold text-foreground">
                                  {staff.fullName}
                                  {staff.isVerified && (
                                    <>
                                      <ShieldCheck aria-hidden className="w-4 h-4 text-success" />
                                      <span className="sr-only">(payout details verified)</span>
                                    </>
                                  )}
                                </span>
                                <span className="block text-xs text-muted-foreground font-mono">
                                  {staff.employeeCode}
                                  {staff.licenseNo && ` · DL ${staff.licenseNo}`}
                                </span>
                              </span>
                            </button>
                          </td>
                          <td className="p-3"><RoleBadge role={staff.role} /></td>
                          <td className="p-3 text-right">
                            <div className="font-semibold tabular-nums">{inr(staff.baseSalary)}</div>
                            {rd && staff.baseSalary < rd.base_salary && <Badge tone="amber">Below {inr(rd.base_salary)}</Badge>}
                          </td>
                          <td className="p-3"><Badge>{freqLabel(staff.paymentFrequency)}</Badge></td>
                          <td className="p-3">
                            <PayoutButton staff={staff} onClick={() => actions.onPayout(staff)} dense />
                          </td>
                          <td className="p-3 text-center tabular-nums">
                            {staff.completedTripsMonth > 0 ? staff.completedTripsMonth : <span className="text-muted-foreground">None</span>}
                          </td>
                          <td className="p-3 text-right">
                            <div className="font-bold tabular-nums">{inr(staff.netPayable)}</div>
                            {staff.activeBonusAmount > 0 && (
                              <div className="text-xs text-success">+{inr(staff.activeBonusAmount)} bonus</div>
                            )}
                          </td>
                          <td className="p-3">
                            <div className="flex items-center justify-end gap-1.5">
                              {rd && staff.baseSalary !== rd.base_salary && (
                                <Button size="sm" variant="secondary" onClick={() => actions.onSync([staff.staffId])} title={`Match role rate (${inr(rd.base_salary)})`}>
                                  <RefreshCw aria-hidden className="w-4 h-4" />
                                  Match
                                </Button>
                              )}
                              <Button size="sm" variant="secondary" onClick={() => actions.onEditSalary(staff)}>Edit</Button>
                              <Button size="sm" variant="secondary" onClick={() => actions.onBonus(staff)}>Bonus</Button>
                              <Button size="sm" onClick={() => actions.onPay(staff)}>
                                <Send aria-hidden className="w-4 h-4" />
                                Pay
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}

      {selectedCount > 0 && (
        <div
          role="region"
          aria-label="Selected staff actions"
          className="fixed z-40 left-1/2 -translate-x-1/2 bottom-[calc(env(safe-area-inset-bottom)+5rem)] sm:bottom-6 w-[calc(100vw-2rem)] max-w-3xl p-3 rounded-2xl bg-card border border-border shadow-lg flex flex-col sm:flex-row sm:items-center gap-3"
        >
          <p className="text-sm text-foreground min-w-0 flex-1">
            <span className="font-semibold">{selectedCount} selected</span>
            <span className="text-muted-foreground"> · total </span>
            <span className="font-semibold tabular-nums">{inr(selectedTotalNet)}</span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" className="h-11 sm:h-9" onClick={() => actions.onSync(selectedStaffIds)}>
              <RefreshCw aria-hidden className="w-4 h-4" />
              Match role rate
            </Button>
            <Button size="sm" variant="secondary" className="h-11 sm:h-9" onClick={onBulkBonus}>
              <Sparkles aria-hidden className="w-4 h-4" />
              Bonus
            </Button>
            <Button size="sm" className="h-11 sm:h-9" onClick={onPaySelected}>
              <Send aria-hidden className="w-4 h-4" />
              Pay {selectedCount}
            </Button>
            <IconButton label="Clear selection" icon={<X className="w-4 h-4" />} onClick={onClearSelection} />
          </div>
        </div>
      )}
    </div>
  );
}

function PayoutButton({ staff, onClick, dense }: { staff: StaffPayrollRecord; onClick: () => void; dense?: boolean }) {
  const notSet = !staff.isPayoutConfigured;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Payout details for ${staff.fullName}: ${notSet ? "not set" : payoutDestination(staff)}. Edit`}
      className={cn(
        "w-full inline-flex items-center gap-2 rounded-xl border text-left font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        dense ? "min-h-9 px-2" : "min-h-11 px-3",
        notSet ? "border-warning/40 bg-warning-soft text-warning" : "border-border bg-subtle text-foreground hover:bg-subtle/70"
      )}
    >
      {notSet ? (
        <AlertTriangle aria-hidden className="w-4 h-4 shrink-0" />
      ) : staff.payoutMethod === "UPI" ? (
        <Smartphone aria-hidden className="w-4 h-4 shrink-0 text-muted-foreground" />
      ) : (
        <Building2 aria-hidden className="w-4 h-4 shrink-0 text-muted-foreground" />
      )}
      <span className="truncate font-sans">{notSet ? "Payout details not set" : payoutDestination(staff)}</span>
      <Pencil aria-hidden className="w-3.5 h-3.5 shrink-0 ml-auto text-muted-foreground" />
    </button>
  );
}

function StaffCard({
  staff,
  selected,
  onToggle,
  actions,
}: {
  staff: StaffPayrollRecord;
  selected: boolean;
  onToggle: () => void;
  actions: RosterActions;
}) {
  return (
    <Card className={cn("space-y-3 h-full", selected && "border-primary")}>
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={() => actions.onOpen(staff)}
          className="flex items-center gap-3 min-w-0 flex-1 text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <StaffAvatar staff={staff} />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <span className="truncate">{staff.fullName}</span>
              {staff.isVerified && (
                <>
                  <ShieldCheck aria-hidden className="w-4 h-4 text-success shrink-0" />
                  <span className="sr-only">(payout details verified)</span>
                </>
              )}
            </span>
            <span className="block text-xs text-muted-foreground font-mono truncate">
              {staff.employeeCode}
              {staff.phone ? ` · ${staff.phone}` : ""}
            </span>
          </span>
        </button>
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggle}
          aria-label={`Select ${staff.fullName}`}
          className="w-5 h-5 mt-3 rounded accent-primary shrink-0"
        />
      </div>

      <div className="flex items-center gap-1.5 flex-wrap">
        <RoleBadge role={staff.role} />
        <Badge>{freqLabel(staff.paymentFrequency)}</Badge>
        {staff.licenseNo && <Badge className="font-mono">DL {staff.licenseNo}</Badge>}
        {staff.completedTripsMonth > 0 && (
          <Badge tone="blue">
            <Bus aria-hidden className="w-3 h-3" />
            {staff.completedTripsMonth} trips
          </Badge>
        )}
      </div>

      <PayoutButton staff={staff} onClick={() => actions.onPayout(staff)} />

      <div className="pt-3 border-t border-border flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">Net payable</div>
          <div className="text-2xl font-bold tabular-nums text-foreground">{inr(staff.netPayable)}</div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={() => actions.onBonus(staff)}>Bonus</Button>
          <Button onClick={() => actions.onPay(staff)}>
            <Send aria-hidden className="w-4 h-4" />
            Pay
          </Button>
        </div>
      </div>
    </Card>
  );
}
