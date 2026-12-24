"use client";

import React, { useEffect, useState, useMemo } from "react";
import Link from "next/link";
import { store } from "@/lib/client-store";
import { Student } from "@/lib/types";
import { AlertTriangle, BookOpen, Camera, Lock, Pencil, Radio, Search, Upload, User, Users } from "lucide-react";
import type { Stop, Route, Guardian } from "@/lib/types";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { useAttendancePolicy } from "@/lib/attendance";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TA_STUDENTS_TOUR_ID, taStudentsTourSteps } from "@/lib/tours/transport-admin";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  IconButton,
  Input,
  PageHeader,
  Select,
  Sheet,
  useConfirm,
  useToast,
} from "@/components/ui";
import { guideHref } from "@/lib/guides/guide-href";

export interface StaffStudentsProps {
  initialStudents?: Student[];
  initialStops?: Stop[];
  initialRoutes?: Route[];
  initialGuardians?: Guardian[];
  initialClasses?: any[];
  /** students.id of accounts that are not students (suspended_reason = 'NOT_A_STUDENT'); never listed. */
  hiddenStudentIds?: string[];
}

export default function StaffStudentsView({
  initialStudents = [],
  initialStops = [],
  initialRoutes = [],
  initialGuardians = [],
  initialClasses = [],
  hiddenStudentIds = [],
}: StaffStudentsProps = {}) {
  const hidden = useMemo(() => new Set(hiddenStudentIds), [hiddenStudentIds]);
  const visible = (list: Student[]) => (hidden.size ? list.filter((s) => !hidden.has(s.id)) : list);
  const [students, setStudents] = useState<Student[]>(() => visible(initialStudents.length > 0 ? initialStudents : store.getStudents()));
  const [stops, setStops] = useState<Stop[]>(() => initialStops.length > 0 ? initialStops : store.getStops());
  const [routes, setRoutes] = useState<Route[]>(() => initialRoutes.length > 0 ? initialRoutes : store.getRoutes());
  const [guardians, setGuardians] = useState<Guardian[]>(() => initialGuardians.length > 0 ? initialGuardians : store.getGuardians());
  const [classesList, setClassesList] = useState<any[]>(() => initialClasses.length > 0 ? initialClasses : []);
  const [searchQuery, setSearchQuery] = useState("");
  const toast = useToast();
  useAutoTour(TA_STUDENTS_TOUR_ID, taStudentsTourSteps());

  // Class reassignment sheet
  const [reassignModalOpen, setReassignModalOpen] = useState(false);
  const [selectedStudentForClass, setSelectedStudentForClass] = useState<Student | null>(null);
  const [selectedNewClassId, setSelectedNewClassId] = useState("");
  const [isUpdatingClass, setIsUpdatingClass] = useState(false);

  // Staff pass photo update sheet
  const [photoModalOpen, setPhotoModalOpen] = useState(false);
  const [selectedStudentForPhoto, setSelectedStudentForPhoto] = useState<Student | null>(null);
  const [newStaffPhotoUrl, setNewStaffPhotoUrl] = useState("");
  const [isUpdatingPhoto, setIsUpdatingPhoto] = useState(false);

  // Kept for parity with the store subscription; not rendered here.
  void routes;
  void guardians;

  useEffect(() => {
    const unsub = store.subscribe(() => {
      setStudents(visible(store.getStudents()));
      setStops(store.getStops());
      setRoutes(store.getRoutes());
      setGuardians(store.getGuardians());
    });
    return unsub;
  }, []);

  // Fetch admin created classes from database
  useEffect(() => {
    const loadDbClasses = async () => {
      try {
        const res = await fetch("/api/classes");
        const data = await res.json();
        if (data.success) {
          setClassesList(data.classes || []);
        }
      } catch (e) {
        console.error(e);
      }
    };
    loadDbClasses();
  }, []);

  const confirm = useConfirm();
  const handleToggleSuspension = async (student: Student) => {
    const suspend = !student.transportAccessSuspended;
    if (
      suspend &&
      !(await confirm({
        title: `Suspend ${student.fullName}'s transport access?`,
        message: "Their bus pass and boarding checks stop working at the bus door until you restore access.",
        confirmLabel: "Suspend access",
        destructive: true,
      }))
    )
      return;
    try {
      const res = await fetch(`/api/transport-admin/students/${encodeURIComponent(student.id)}/access`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ suspended: suspend }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        toast(data.error || "Could not change transport access.", { tone: "error" });
        return;
      }
    } catch {
      toast("No connection. Transport access was not changed.", { tone: "error" });
      return;
    }
    student.transportAccessSuspended = suspend;
    store.setCurrentUser(store.getCurrentUser()); // trigger notify
    toast(`Transport access for ${student.fullName} ${suspend ? "suspended" : "restored"}.`, { tone: "success" });
  };

  const handleOpenReassignModal = (student: Student) => {
    setSelectedStudentForClass(student);
    setSelectedNewClassId(student.classId || "");
    setReassignModalOpen(true);
  };

  const handleSaveStudentClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudentForClass) return;

    try {
      setIsUpdatingClass(true);
      const res = await fetch(`/api/students/${selectedStudentForClass.id}/class`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ classId: selectedNewClassId }),
      });
      const data = await res.json();

      if (data.success) {
        const chosenClass = classesList.find((c) => c.id === selectedNewClassId);
        selectedStudentForClass.classId = chosenClass?.id;
        selectedStudentForClass.className = chosenClass?.name;

        toast(`${selectedStudentForClass.fullName} moved to ${chosenClass?.name || "no class"}.`, { tone: "success" });
        setReassignModalOpen(false);
      } else {
        toast(data.message || "Could not update the student's class.", { tone: "error" });
      }
    } catch (err: any) {
      toast(err.message || "Network error.", { tone: "error" });
    } finally {
      setIsUpdatingClass(false);
    }
  };

  const handleOpenPhotoModal = (student: Student) => {
    setSelectedStudentForPhoto(student);
    setNewStaffPhotoUrl(student.photoUrl || "");
    setPhotoModalOpen(true);
  };

  // Staff may replace a student's pass photo from a file. It is resized to a JPEG here and stored
  // privately through /api/students/[id]/portrait (never the public receipts store).
  const handleStaffPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUpdatingPhoto(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
          const scale = Math.min(1, 720 / Math.max(img.width, img.height));
          const c = document.createElement("canvas");
          c.width = Math.round(img.width * scale);
          c.height = Math.round(img.height * scale);
          c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
          URL.revokeObjectURL(url);
          resolve(c.toDataURL("image/jpeg", 0.85));
        };
        img.onerror = () => reject(new Error("That file is not an image."));
        img.src = url;
      });
      setNewStaffPhotoUrl(dataUrl);
    } catch (err: any) {
      toast(err.message || "Could not read the photo.", { tone: "error" });
    } finally {
      setIsUpdatingPhoto(false);
    }
  };

  const handleSaveStaffPhoto = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudentForPhoto || !newStaffPhotoUrl.startsWith("data:image/jpeg")) {
      toast("Choose a new photo first.", { tone: "error" });
      return;
    }
    try {
      setIsUpdatingPhoto(true);
      const res = await fetch(`/api/students/${encodeURIComponent(selectedStudentForPhoto.id)}/portrait`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ portrait: newStaffPhotoUrl }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to update the photo.");
      selectedStudentForPhoto.photoUrl = data.photoUrl;
      toast(`Pass photo for ${selectedStudentForPhoto.fullName} updated.`, { tone: "success" });
      setPhotoModalOpen(false);
    } catch (err: any) {
      toast(err.message || "Network error.", { tone: "error" });
    } finally {
      setIsUpdatingPhoto(false);
    }
  };

  const uniqueStudents = useMemo(() => {
    const map = new Map<string, Student>();
    for (const s of students) {
      if (s.id && !map.has(s.id)) {
        map.set(s.id, s);
      }
    }
    return Array.from(map.values());
  }, [students]);

  const filteredStudents = uniqueStudents.filter(
    (s) =>
      s.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.email?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.studentIdCode?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.department?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.className?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const thClass = "p-3 text-xs font-medium text-muted-foreground";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Students"
        description="Pickup stop, pass and access for each student."
        info={{ text: "Each student's class, pickup stop, emergency contact, pass photo and transport access in one place.", href: guideHref("transport_admin") }}
      />

      <Card>
        <Field label="Search students" className="sm:max-w-sm">
          <div className="relative">
            <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Name, email, student ID or class"
              data-tour="transport-admin-student-search"
              autoComplete="off"
              className="pl-9"
            />
          </div>
        </Field>
      </Card>

      <Card className="p-0 sm:p-0 overflow-hidden">
        {filteredStudents.length === 0 ? (
          <EmptyState icon={<Users className="w-6 h-6" />} title="No students found">
            {uniqueStudents.length === 0 ? "Students appear here after they register." : "Try another search."}
          </EmptyState>
        ) : (
          <>
            <ul className="lg:hidden divide-y divide-border">
              {filteredStudents.map((s) => {
                const stop = stops.find((st) => st.id === s.primaryStopId);
                return (
                  <li key={s.id} className="p-4 space-y-3 min-w-0" data-tour="transport-admin-student-row">
                    <div className="flex items-start gap-3 min-w-0">
                      <PhotoTile student={s} onUpload={() => handleOpenPhotoModal(s)} />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-sm font-semibold text-foreground truncate">{s.fullName}</p>
                        {s.studentIdCode && <p className="text-xs font-mono text-primary truncate">ID {s.studentIdCode}</p>}
                        {s.email && <p className="text-xs text-muted-foreground truncate">{s.email}</p>}
                        <StatusBadges student={s} />
                      </div>
                    </div>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                      <dt className="text-muted-foreground">Class</dt>
                      <dd className="text-foreground min-w-0 truncate">{s.className || "Not set"}</dd>
                      <dt className="text-muted-foreground">Stop</dt>
                      <dd className="text-foreground min-w-0 truncate">{stop?.name || "Not set"}</dd>
                      <dt className="text-muted-foreground">Emergency</dt>
                      <dd className="text-foreground min-w-0 truncate"><EmergencyText student={s} /></dd>
                    </dl>
                    <RowActions
                      student={s}
                      tour="transport-admin-student-suspend"
                      onClass={() => handleOpenReassignModal(s)}
                      onPhoto={() => handleOpenPhotoModal(s)}
                      onToggle={() => handleToggleSuspension(s)}
                    />
                  </li>
                );
              })}
            </ul>

            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-subtle border-b border-border">
                  <tr>
                    <th className={thClass}>Photo</th>
                    <th className={thClass}>Student</th>
                    <th className={thClass}>Class</th>
                    <th className={thClass}>Pickup stop</th>
                    <th className={thClass}>Emergency contact</th>
                    <th className={thClass}>Status</th>
                    <th className={`${thClass} text-right`}>Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredStudents.map((s) => {
                    const stop = stops.find((st) => st.id === s.primaryStopId);
                    return (
                      <tr key={s.id} className="hover:bg-subtle/50 align-top" data-tour="transport-admin-student-row-wide">
                        <td className="p-3"><PhotoTile student={s} onUpload={() => handleOpenPhotoModal(s)} /></td>
                        <td className="p-3">
                          <div className="font-semibold text-foreground">{s.fullName}</div>
                          {s.studentIdCode && <div className="text-xs font-mono text-primary">ID {s.studentIdCode}</div>}
                          {s.email && <div className="text-xs text-muted-foreground">{s.email}</div>}
                          {s.phone && <div className="text-xs text-muted-foreground font-mono">{s.phone}</div>}
                        </td>
                        <td className="p-3">
                          <div className="flex items-start gap-1">
                            <div className="min-w-0">
                              <div className="font-medium text-foreground">{s.className || "Not set"}</div>
                              {(s.department || s.semester) && (
                                <div className="text-xs text-muted-foreground">
                                  {[s.department, s.semester].filter(Boolean).join(" · ")}
                                </div>
                              )}
                            </div>
                            <IconButton
                              size="sm"
                              label={`Change class for ${s.fullName}`}
                              icon={<Pencil className="w-4 h-4" />}
                              onClick={() => handleOpenReassignModal(s)}
                            />
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="font-medium text-foreground">{stop?.name || "Not set"}</div>
                          {stop?.landmark && <div className="text-xs text-muted-foreground">{stop.landmark}</div>}
                        </td>
                        <td className="p-3"><EmergencyText student={s} /></td>
                        <td className="p-3"><StatusBadges student={s} /></td>
                        <td className="p-3">
                          <RowActions
                            student={s}
                            dense
                            tour="transport-admin-student-suspend-wide"
                            onClass={() => handleOpenReassignModal(s)}
                            onPhoto={() => handleOpenPhotoModal(s)}
                            onToggle={() => handleToggleSuspension(s)}
                          />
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

      {/* Reassign class */}
      <Sheet
        open={reassignModalOpen && !!selectedStudentForClass}
        onClose={() => setReassignModalOpen(false)}
        title="Assign class"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => setReassignModalOpen(false)}>Cancel</Button>
            <Button type="submit" form="student-class-form" loading={isUpdatingClass} disabled={!selectedNewClassId}>
              Save class
            </Button>
          </div>
        }
      >
        {selectedStudentForClass && (
          <form id="student-class-form" onSubmit={handleSaveStudentClass} className="space-y-4">
            <div className="p-3 rounded-xl bg-subtle text-sm min-w-0">
              <p className="font-semibold text-foreground truncate">{selectedStudentForClass.fullName}</p>
              {selectedStudentForClass.email && <p className="text-xs text-muted-foreground truncate">{selectedStudentForClass.email}</p>}
            </div>
            <Field label="Class" required>
              <Select value={selectedNewClassId} onChange={(e) => setSelectedNewClassId(e.target.value)}>
                <option value="">Choose a class</option>
                {classesList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {[c.course, c.year, c.section ? `Sec ${c.section}` : ""].filter(Boolean).length > 0
                      ? ` (${[c.course, c.year, c.section ? `Sec ${c.section}` : ""].filter(Boolean).join(" · ")})`
                      : ""}
                  </option>
                ))}
              </Select>
            </Field>
            <Alert tone="info">
              When the conductor scans this student&apos;s pass, boarding is checked against this class&apos;s timetable so students can&apos;t board during lectures.
            </Alert>
          </form>
        )}
      </Sheet>

      {/* Staff photo update */}
      <Sheet
        open={photoModalOpen && !!selectedStudentForPhoto}
        onClose={() => setPhotoModalOpen(false)}
        title="Update pass photo"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => setPhotoModalOpen(false)}>Cancel</Button>
            <Button type="submit" form="student-photo-form" loading={isUpdatingPhoto} disabled={!newStaffPhotoUrl}>
              Save photo
            </Button>
          </div>
        }
      >
        {selectedStudentForPhoto && (
          <form id="student-photo-form" onSubmit={handleSaveStaffPhoto} className="space-y-4">
            <div className="p-3 rounded-xl bg-subtle text-sm min-w-0">
              <p className="font-semibold text-foreground truncate">{selectedStudentForPhoto.fullName}</p>
              {selectedStudentForPhoto.email && <p className="text-xs text-muted-foreground truncate">{selectedStudentForPhoto.email}</p>}
            </div>
            <div className="flex flex-col items-center gap-3 p-4 border border-dashed border-border rounded-2xl">
              {newStaffPhotoUrl ? (
                <img
                  src={getSafePhotoUrl(newStaffPhotoUrl)}
                  alt={`New pass photo for ${selectedStudentForPhoto.fullName}`}
                  crossOrigin="anonymous"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    if (newStaffPhotoUrl && e.currentTarget.src !== newStaffPhotoUrl) {
                      e.currentTarget.src = newStaffPhotoUrl;
                    }
                  }}
                  className="w-24 h-32 object-cover rounded-xl border border-border bg-card"
                />
              ) : (
                <div className="w-24 h-32 rounded-xl border border-dashed border-border flex flex-col items-center justify-center text-muted-foreground p-2 text-center">
                  <User aria-hidden className="w-8 h-8 mb-1" />
                  <span className="text-xs font-medium">No photo chosen</span>
                </div>
              )}
              <label className="inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-subtle cursor-pointer focus-within:ring-2 focus-within:ring-ring">
                <Upload aria-hidden className="w-4 h-4" />
                Choose photo file
                <input type="file" accept="image/*" onChange={handleStaffPhotoUpload} className="sr-only" />
              </label>
            </div>
            <Alert tone="info" title="Only transport staff can change this photo">
              The pass photo is locked so students can&apos;t share passes or swap ID cards.
            </Alert>
          </form>
        )}
      </Sheet>
    </div>
  );
}

function PhotoTile({ student, onUpload }: { student: Student; onUpload: () => void }) {
  const hasValidPhoto = Boolean(student.photoUrl && student.photoUrl.trim() !== "");
  if (!hasValidPhoto) {
    return (
      <button
        type="button"
        onClick={onUpload}
        aria-label={`Photo missing for ${student.fullName}. Upload photo`}
        className="w-11 h-14 shrink-0 rounded-lg border border-danger/30 bg-danger-soft text-danger flex flex-col items-center justify-center gap-0.5 hover:bg-danger-soft/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <AlertTriangle aria-hidden className="w-4 h-4" />
        <span className="text-xs font-medium">None</span>
      </button>
    );
  }
  return (
    <div className="relative w-11 h-14 shrink-0 rounded-lg overflow-hidden border border-border bg-subtle">
      <img
        src={getSafePhotoUrl(student.photoUrl)}
        alt={`Pass photo of ${student.fullName}`}
        crossOrigin="anonymous"
        referrerPolicy="no-referrer"
        onError={(e) => {
          if (student?.photoUrl && e.currentTarget.src !== student.photoUrl) {
            e.currentTarget.src = student.photoUrl;
          }
        }}
        className="w-full h-full object-cover"
      />
      <span className="absolute bottom-0 right-0 bg-success text-white dark:text-black p-0.5 rounded-tl" title="Photo locked">
        <Lock aria-hidden className="w-2.5 h-2.5" />
        <span className="sr-only">Photo locked</span>
      </span>
    </div>
  );
}

function StatusBadges({ student }: { student: Student }) {
  // RFID card status only when RFID boarding is switched on (Transit settings).
  const { locks } = useAttendancePolicy();
  const hasValidPhoto = Boolean(student.photoUrl && student.photoUrl.trim() !== "");
  return (
    <div className="flex flex-wrap gap-1 pt-1">
      {student.transportAccessSuspended ? <Badge tone="red">Suspended</Badge> : <Badge tone="green">Active</Badge>}
      {locks.rfid &&
        (student.rfidCardId ? (
          <Badge tone="blue" className="font-mono">
            <Radio aria-hidden className="w-3 h-3" />
            {student.rfidCardId}
          </Badge>
        ) : (
          <Badge>No RFID card</Badge>
        ))}
      {!hasValidPhoto && (
        <Badge tone="red">
          <AlertTriangle aria-hidden className="w-3 h-3" />
          Photo missing
        </Badge>
      )}
    </div>
  );
}

function EmergencyText({ student }: { student: Student }) {
  const ec = student.emergencyContact;
  if (!ec?.name && !ec?.phone) return <span className="text-muted-foreground">Not set</span>;
  return (
    <span className="min-w-0">
      <span className="font-medium text-foreground">
        {ec?.name || "Name not set"}
        {ec?.relationship ? ` (${ec.relationship})` : ""}
      </span>
      {ec?.phone && <span className="block text-xs text-muted-foreground font-mono">{ec.phone}</span>}
    </span>
  );
}

function RowActions({
  student,
  dense,
  tour,
  onClass,
  onPhoto,
  onToggle,
}: {
  student: Student;
  dense?: boolean;
  /** data-tour on the Suspend/Restore button (coach-mark anchor). */
  tour?: string;
  onClass: () => void;
  onPhoto: () => void;
  onToggle: () => void;
}) {
  const hasValidPhoto = Boolean(student.photoUrl && student.photoUrl.trim() !== "");
  const size = dense ? "sm" : "md";
  const { locks } = useAttendancePolicy();
  return (
    <div className={dense ? "flex items-center justify-end gap-2" : "flex flex-wrap gap-2"}>
      {!dense && (
        <Button size={size} variant="secondary" onClick={onClass}>
          <BookOpen aria-hidden className="w-4 h-4" />
          Class
        </Button>
      )}
      {locks.rfid && (
      <Link
        href="/transport-admin/rfid"
        className={`inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card font-semibold text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${dense ? "h-9 px-3 text-xs" : "h-11 px-4 text-sm"}`}
      >
        <Radio aria-hidden className="w-4 h-4" />
        RFID
      </Link>
      )}
      <Button size={size} variant={hasValidPhoto ? "secondary" : "primary"} onClick={onPhoto}>
        <Camera aria-hidden className="w-4 h-4" />
        {hasValidPhoto ? "Photo" : "Upload photo"}
      </Button>
      <Button size={size} variant="secondary" className={student.transportAccessSuspended ? "text-success" : "text-danger"} onClick={onToggle} data-tour={tour}>
        {student.transportAccessSuspended ? "Restore" : "Suspend"}
      </Button>
    </div>
  );
}
