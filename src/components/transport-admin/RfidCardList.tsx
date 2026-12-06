"use client";

import React from "react";
import { Radio, Search, Trash2, UserPlus } from "lucide-react";
import type { Stop, Student } from "@/lib/types";
import { Badge, Button, Card, EmptyState, Field, IconButton, Input, Segmented } from "@/components/ui";
import { StudentPhotoBadge } from "./RfidCardSheets";
import type { DetectedCard } from "./RfidCardIssuanceView";

type Tab = "ALL" | "DETECTED" | "ASSIGNED";

/** Card list: stacked cards on phones, table from `sm`. New taps first, then assigned cards. */
export function RfidCardList({
  activeTab,
  setActiveTab,
  unmappedCount,
  assignedCount,
  filterQuery,
  setFilterQuery,
  filteredUnmapped,
  filteredAssigned,
  stops,
  tapTime,
  onAssign,
  onDismissTap,
  onUnlink,
}: {
  activeTab: Tab;
  setActiveTab: (t: Tab) => void;
  unmappedCount: number;
  assignedCount: number;
  filterQuery: string;
  setFilterQuery: (v: string) => void;
  filteredUnmapped: DetectedCard[];
  filteredAssigned: Student[];
  stops: Stop[];
  tapTime: (card: DetectedCard) => string;
  onAssign: (cardUid: string, studentId?: string) => void;
  onDismissTap: (cardUid: string) => void;
  onUnlink: (student: Student) => void;
}) {
  const showUnmapped = activeTab === "ALL" || activeTab === "DETECTED";
  const showAssigned = activeTab === "ALL" || activeTab === "ASSIGNED";
  const nothing = filteredUnmapped.length === 0 && filteredAssigned.length === 0;

  return (
      <Card className="p-0 sm:p-0 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-border flex flex-col md:flex-row md:items-end justify-between gap-3">
          <Segmented
            label="Card filter"
            value={activeTab}
            onChange={setActiveTab}
            options={[
              { value: "ALL", label: `All (${unmappedCount + assignedCount})` },
              { value: "DETECTED", label: `New taps (${unmappedCount})` },
              { value: "ASSIGNED", label: `Assigned (${assignedCount})` },
            ]}
          />
          <Field label="Search cards" className="w-full md:max-w-xs">
            <div className="relative">
              <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                type="search"
                autoComplete="off"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder="UID, name, email, student ID"
                className="pl-9"
              />
            </div>
          </Field>
        </div>

        {nothing ? (
          <EmptyState icon={<Radio className="w-6 h-6" />} title="No cards to show">
            Nothing matches the search. Tap a card on the reader and it appears here.
          </EmptyState>
        ) : (
          <>
            {/* Phones: stacked cards */}
            <ul className="sm:hidden divide-y divide-border">
              {showUnmapped &&
                filteredUnmapped.map((card) => (
                  <li key={card.rfidCardId} className="p-4 space-y-3 bg-warning-soft/40">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono text-sm font-semibold text-foreground break-all">{card.rfidCardId}</p>
                        <p className="text-xs text-muted-foreground" suppressHydrationWarning>
                          Bus {card.busNumber || card.busId} · {tapTime(card)}
                          {card.deviceId && <span className="font-mono"> ({card.deviceId})</span>}
                        </p>
                      </div>
                      <Badge tone="amber">New tap</Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button className="flex-1" onClick={() => onAssign(card.rfidCardId)}>
                        <UserPlus aria-hidden className="w-4 h-4" />
                        Assign student
                      </Button>
                      <IconButton
                        label={`Dismiss tap ${card.rfidCardId}`}
                        icon={<Trash2 className="w-4 h-4" />}
                        variant="secondary"
                        className="text-danger"
                        onClick={() => onDismissTap(card.rfidCardId)}
                      />
                    </div>
                  </li>
                ))}
              {showAssigned &&
                filteredAssigned.map((student) => {
                  const stop = stops.find((st) => st.id === student.primaryStopId);
                  return (
                    <li key={student.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <StudentPhotoBadge photoUrl={student.photoUrl} name={student.fullName} className="w-10 h-10 rounded-xl" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-foreground truncate">{student.fullName}</p>
                            <p className="text-xs font-mono text-muted-foreground truncate">{student.rfidCardId}</p>
                          </div>
                        </div>
                        <Badge tone={student.transportAccessSuspended ? "red" : "green"}>{student.transportAccessSuspended ? "Suspended" : "Active"}</Badge>
                      </div>
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                        <dt className="text-muted-foreground">Student ID</dt>
                        <dd className="text-foreground font-mono truncate">{student.studentIdCode || "Not set"}</dd>
                        <dt className="text-muted-foreground">Class</dt>
                        <dd className="text-foreground truncate">{student.className || "Not set"}</dd>
                        <dt className="text-muted-foreground">Stop</dt>
                        <dd className="text-foreground truncate">{stop?.name || "Not set"}</dd>
                      </dl>
                      <div className="flex items-center gap-2">
                        <Button variant="secondary" className="flex-1" onClick={() => onAssign(student.rfidCardId!, student.id)}>
                          Reassign
                        </Button>
                        <IconButton
                          label={`Unlink card from ${student.fullName}`}
                          icon={<Trash2 className="w-4 h-4" />}
                          variant="secondary"
                          className="text-danger"
                          onClick={() => onUnlink(student)}
                        />
                      </div>
                    </li>
                  );
                })}
            </ul>

            {/* sm and up: table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-subtle text-xs text-muted-foreground border-b border-border">
                  <tr>
                    <th scope="col" className="p-3 font-medium">Card UID</th>
                    <th scope="col" className="p-3 font-medium">Status</th>
                    <th scope="col" className="p-3 font-medium">Student</th>
                    <th scope="col" className="p-3 font-medium">Student ID</th>
                    <th scope="col" className="p-3 font-medium">Class and department</th>
                    <th scope="col" className="p-3 font-medium">Stop</th>
                    <th scope="col" className="p-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {showUnmapped &&
                    filteredUnmapped.map((card) => (
                      <tr key={card.rfidCardId} className="bg-warning-soft/40">
                        <td className="p-3 font-mono font-semibold">{card.rfidCardId}</td>
                        <td className="p-3">
                          <Badge tone="amber">New tap</Badge>
                          <div className="text-xs text-muted-foreground mt-1" suppressHydrationWarning>
                            Bus {card.busNumber || card.busId} · {tapTime(card)}
                            {card.deviceId && <span className="font-mono"> ({card.deviceId})</span>}
                          </div>
                        </td>
                        <td className="p-3 text-muted-foreground">Not assigned yet</td>
                        <td className="p-3 text-muted-foreground">—</td>
                        <td className="p-3 text-muted-foreground">—</td>
                        <td className="p-3 text-muted-foreground">—</td>
                        <td className="p-3">
                          <div className="flex items-center justify-end gap-2">
                            <Button size="sm" onClick={() => onAssign(card.rfidCardId)}>
                              <UserPlus aria-hidden className="w-4 h-4" />
                              Assign student
                            </Button>
                            <IconButton
                              size="sm"
                              label={`Dismiss tap ${card.rfidCardId}`}
                              icon={<Trash2 className="w-4 h-4" />}
                              className="text-danger hover:bg-danger-soft"
                              onClick={() => onDismissTap(card.rfidCardId)}
                            />
                          </div>
                        </td>
                      </tr>
                    ))}
                  {showAssigned &&
                    filteredAssigned.map((student) => {
                      const stop = stops.find((st) => st.id === student.primaryStopId);
                      return (
                        <tr key={student.id} className="hover:bg-subtle/60 transition-colors">
                          <td className="p-3 font-mono font-semibold">{student.rfidCardId}</td>
                          <td className="p-3">
                            <Badge tone={student.transportAccessSuspended ? "red" : "green"}>{student.transportAccessSuspended ? "Suspended" : "Active"}</Badge>
                          </td>
                          <td className="p-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <StudentPhotoBadge photoUrl={student.photoUrl} name={student.fullName} className="w-8 h-8 rounded-xl" />
                              <div className="min-w-0">
                                <div className="font-medium text-foreground truncate">{student.fullName}</div>
                                <div className="text-xs text-muted-foreground truncate">{student.email}</div>
                              </div>
                            </div>
                          </td>
                          <td className="p-3 font-mono">{student.studentIdCode || "—"}</td>
                          <td className="p-3 text-muted-foreground">
                            <div className="text-foreground">{student.className || "Not set"}</div>
                            <div className="text-xs">{student.department}</div>
                          </td>
                          <td className="p-3 text-muted-foreground">{stop?.name || "Not set"}</td>
                          <td className="p-3">
                            <div className="flex items-center justify-end gap-2">
                              <Button size="sm" variant="secondary" onClick={() => onAssign(student.rfidCardId!, student.id)}>
                                Reassign
                              </Button>
                              <IconButton
                                size="sm"
                                label={`Unlink card from ${student.fullName}`}
                                icon={<Trash2 className="w-4 h-4" />}
                                className="text-danger hover:bg-danger-soft"
                                onClick={() => onUnlink(student)}
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
  );
}
