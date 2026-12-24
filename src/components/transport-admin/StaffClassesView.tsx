"use client";

import React, { useState, useEffect, useMemo } from "react";
import { Plus, X } from "lucide-react";
import type { DropdownOption } from "@/components/ui/SearchableDropdown";
import { Alert, Button, IconButton, PageHeader, useConfirm, useToast } from "@/components/ui";
import { store } from "@/lib/client-store";
import { ClassList } from "./classes/ClassList";
import { ClassDetail } from "./classes/ClassDetail";
import { AllocateTeacherSheet, CreateClassSheet, EditClassSheet } from "./classes/ClassForms";
import { guideHref } from "@/lib/guides/guide-href";

export interface ClassItem {
  id: string;
  name: string;
  course: string;
  department?: string;
  semester?: string;
  year: string;
  section: string;
  specialization?: string;
  isActive: boolean;
  createdAt?: string;
  studentCount?: number;
  assignedTeachers?: { id: string; fullName: string; email: string; isPrimary: boolean }[];
  shiftSchedule?: Record<string, { enabled?: boolean; days?: Record<string, boolean> }>;
}

interface TimetableSlot {
  id: string;
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  subject: string;
  teacherId?: string;
  teacherName?: string;
  roomNumber?: string;
}

interface StudentItem {
  id: string;
  full_name: string;
  email: string;
  phone?: string;
}

export interface StaffClassesProps {
  initialClasses?: ClassItem[];
  initialTeachers?: any[];
}

export default function StaffClassesView({
  initialClasses = [],
  initialTeachers = [],
}: StaffClassesProps = {}) {
  const [classes, setClasses] = useState<ClassItem[]>(initialClasses);
  const [teachersList, setTeachersList] = useState<any[]>(initialTeachers);
  const [isLoading, setIsLoading] = useState(initialClasses.length === 0);
  const [searchQuery, setSearchQuery] = useState("");
  const [programFilter, setProgramFilter] = useState<string>("ALL");
  const [semesterFilter, setSemesterFilter] = useState<string>("ALL");
  const [selectedClass, setSelectedClass] = useState<ClassItem | null>(initialClasses[0] || null);
  const [activeTab, setActiveTab] = useState<"overview" | "shifts" | "students">("overview");
  const [fleetShifts, setFleetShifts] = useState(store.getShifts());
  const [isSavingShiftSchedule, setIsSavingShiftSchedule] = useState(false);

  useEffect(() => {
    const unsub = store.subscribe(() => {
      setFleetShifts(store.getShifts());
    });
    return unsub;
  }, []);

  // Student roster state
  const [classStudents, setClassStudents] = useState<StudentItem[]>([]);
  const [isLoadingStudents, setIsLoadingStudents] = useState(false);

  // Modals
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isAllocateTeacherModalOpen, setIsAllocateTeacherModalOpen] = useState(false);

  // Form states with normalized structure
  const [formData, setFormData] = useState({
    course: "B.Tech CSE",
    semester: "3rd Sem",
    year: "2nd Year",
    section: "A",
    specialization: "Core",
    assignedTeacherId: "",
  });

  const [editFormData, setEditFormData] = useState({
    id: "",
    course: "B.Tech CSE",
    semester: "3rd Sem",
    year: "2nd Year",
    section: "A",
    specialization: "Core",
  });

  const [selectedTeacherToAllocate, setSelectedTeacherToAllocate] = useState("");
  const [isPrimaryTeacher, setIsPrimaryTeacher] = useState(false);
  const [actionError, setActionError] = useState("");
  const toast = useToast();
  const confirmDialog = useConfirm();
  // Success messages go to a toast; an empty string (reset) does nothing.
  const setActionSuccess = (message: string) => {
    if (message) toast(message, { tone: "success" });
  };
  const [isSubmitting, setIsSubmitting] = useState(false);

  const daysOfWeek = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  // Fetch all classes
  const fetchClasses = async () => {
    try {
      setIsLoading(true);
      const res = await fetch(`/api/classes?t=${Date.now()}`, { cache: "no-store" });
      const data = await res.json();
      if (data.success) {
        setClasses(data.classes || []);
        if (data.classes?.length > 0) {
          setSelectedClass((prev) => {
            if (!prev) return data.classes[0];
            const updated = data.classes.find((c: ClassItem) => c.id === prev.id);
            return updated || data.classes[0];
          });
        }
      }
    } catch (err) {
      console.error("Failed to load classes", err);
    } finally {
      setIsLoading(false);
    }
  };

  // Fetch teacher list for dropdowns
  const fetchTeachers = async () => {
    try {
      const res = await fetch(`/api/classes/teachers?t=${Date.now()}`, { cache: "no-store" });
      const data = await res.json();
      if (data.success && data.teachers) {
        setTeachersList(data.teachers);
      }
    } catch (e) {
      console.error("Failed to load teachers list", e);
    }
  };

  useEffect(() => {
    fetchClasses();
    fetchTeachers();
  }, []);

  // When selectedClass changes, load its details
  useEffect(() => {
    if (!selectedClass) return;

    if (activeTab === "students") {
      loadStudents(selectedClass.id);
    }
  }, [selectedClass?.id, activeTab]);

  const handleToggleShift = async (shiftId: string, dayKey?: string) => {
    if (!selectedClass) return;
    const currentSchedule = { ...(selectedClass.shiftSchedule || {}) };
    const currentRule = { ...(currentSchedule[shiftId] || { enabled: true, days: {} }) };

    let updatedRule: any;
    if (dayKey) {
      const currentDays = { ...(currentRule.days || {}) };
      const currentDayVal = currentDays[dayKey] !== false;
      currentDays[dayKey] = !currentDayVal;
      updatedRule = { ...currentRule, days: currentDays };
    } else {
      const currentEnabled = currentRule.enabled !== false;
      updatedRule = { ...currentRule, enabled: !currentEnabled };
    }

    const updatedSchedule = {
      ...currentSchedule,
      [shiftId]: updatedRule,
    };

    const updatedClass = { ...selectedClass, shiftSchedule: updatedSchedule };
    setSelectedClass(updatedClass);
    setClasses(prev => prev.map(c => c.id === selectedClass.id ? updatedClass : c));

    try {
      setIsSavingShiftSchedule(true);
      await fetch(`/api/classes/${selectedClass.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shiftSchedule: updatedSchedule }),
      });
    } catch (e) {
      console.error("Failed to save shift schedule:", e);
    } finally {
      setIsSavingShiftSchedule(false);
    }
  };

  const handleResetAllShifts = async () => {
    if (!selectedClass) return;
    const updatedClass = { ...selectedClass, shiftSchedule: {} };
    setSelectedClass(updatedClass);
    setClasses(prev => prev.map(c => c.id === selectedClass.id ? updatedClass : c));

    try {
      setIsSavingShiftSchedule(true);
      await fetch(`/api/classes/${selectedClass.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shiftSchedule: {} }),
      });
    } catch (e) {
      console.error("Failed to reset shift schedule:", e);
    } finally {
      setIsSavingShiftSchedule(false);
    }
  };

  const loadStudents = async (classId: string) => {
    try {
      setIsLoadingStudents(true);
      const res = await fetch(`/api/classes/${classId}`);
      const data = await res.json();
      if (data.success) {
        setClassStudents(data.students || []);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoadingStudents(false);
    }
  };

  // 1. CREATE CLASS
  const handleCreateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError("");
    setActionSuccess("");
    setIsSubmitting(true);

    try {
      const res = await fetch("/api/classes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          course: formData.course,
          semester: formData.semester,
          year: formData.year,
          section: formData.section,
          specialization: formData.specialization,
          assignedTeacherId: formData.assignedTeacherId || undefined,
        }),
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        setActionError(data.message || "Failed to create class.");
        return;
      }

      setActionSuccess(`Class ${data.class.name} created.`);
      setIsCreateModalOpen(false);
      setFormData({
        course: "B.Tech CSE",
        semester: "3rd Sem",
        year: "2nd Year",
        section: "A",
        specialization: "Core",
        assignedTeacherId: "",
      });
      await fetchClasses();
    } catch (err: any) {
      setActionError(err.message || "Network error.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // 2. OPEN EDIT CLASS MODAL
  const handleOpenEditModal = (classItem: ClassItem, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setEditFormData({
      id: classItem.id,
      course: classItem.course,
      semester: classItem.semester || "3rd Sem",
      year: classItem.year,
      section: classItem.section,
      specialization: classItem.specialization || "Core",
    });
    setActionError("");
    setIsEditModalOpen(true);
  };

  // 3. UPDATE CLASS
  const handleUpdateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError("");
    setActionSuccess("");
    setIsSubmitting(true);

    try {
      const res = await fetch(`/api/classes/${editFormData.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          course: editFormData.course,
          semester: editFormData.semester,
          year: editFormData.year,
          section: editFormData.section,
          specialization: editFormData.specialization,
        }),
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        setActionError(data.message || "Failed to update class.");
        return;
      }

      setActionSuccess("Class updated.");
      setIsEditModalOpen(false);
      await fetchClasses();
    } catch (err: any) {
      setActionError(err.message || "Network error.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // 4. DELETE CLASS
  const handleDeleteClass = async (classId: string, className: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const ok = await confirmDialog({
      title: `Delete ${className}?`,
      message: "Every student in this class is unenrolled and its timetable is deleted.",
      confirmLabel: "Delete class",
      destructive: true,
    });
    if (!ok) return;
    setActionError("");
    setActionSuccess("");

    try {
      const res = await fetch(`/api/classes/${classId}`, {
        method: "DELETE",
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        setActionError(data.message || "Failed to delete class.");
        return;
      }

      setActionSuccess(`Class ${className} deleted.`);
      if (selectedClass?.id === classId) {
        setSelectedClass(null);
      }
      await fetchClasses();
    } catch (err: any) {
      setActionError(err.message || "Network error.");
    }
  };

  // 5. TOGGLE CLASS STATUS
  const handleToggleStatus = async (classItem: ClassItem) => {
    try {
      const res = await fetch(`/api/classes/${classItem.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !classItem.isActive }),
      });
      const data = await res.json();
      if (data.success) {
        fetchClasses();
      }
    } catch (e) {
      console.error(e);
    }
  };

  // 6. ALLOCATE TEACHER TO CLASS
  const handleAllocateTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClass || !selectedTeacherToAllocate) return;
    setActionError("");
    setActionSuccess("");
    setIsSubmitting(true);

    try {
      const res = await fetch(`/api/classes/${selectedClass.id}/teachers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teacherId: selectedTeacherToAllocate,
          isPrimary: isPrimaryTeacher,
        }),
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        setActionError(data.message || "Failed to allocate teacher.");
        return;
      }

      // Optimistically update local state immediately so UI updates without waiting
      const allocatedTeacher = data.teacher || teachersList.find(t => t.id === selectedTeacherToAllocate);
      const newTeacherObj = {
        id: selectedTeacherToAllocate,
        fullName: allocatedTeacher?.full_name || allocatedTeacher?.fullName || "Name not set",
        email: allocatedTeacher?.email || "",
        isPrimary: isPrimaryTeacher,
      };

      setSelectedClass(prev => {
        if (!prev) return prev;
        const exists = prev.assignedTeachers?.some(t => t.id === selectedTeacherToAllocate);
        if (exists) return prev;
        return {
          ...prev,
          assignedTeachers: [...(prev.assignedTeachers || []), newTeacherObj],
        };
      });

      setClasses(prev => prev.map(c => {
        if (c.id !== selectedClass.id) return c;
        const exists = c.assignedTeachers?.some(t => t.id === selectedTeacherToAllocate);
        if (exists) return c;
        return {
          ...c,
          assignedTeachers: [...(c.assignedTeachers || []), newTeacherObj],
        };
      }));

      setActionSuccess("Teacher added to the class.");
      setIsAllocateTeacherModalOpen(false);
      setSelectedTeacherToAllocate("");
      setIsPrimaryTeacher(false);
      await fetchClasses();
    } catch (err: any) {
      setActionError(err.message || "Network error.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // 7. REMOVE TEACHER FROM CLASS
  const handleRemoveTeacher = async (teacherId: string, teacherName: string) => {
    if (!selectedClass) return;
    const ok = await confirmDialog({
      title: `Remove ${teacherName}?`,
      message: `${teacherName} will no longer be assigned to ${selectedClass.name}.`,
      confirmLabel: "Remove teacher",
      destructive: true,
    });
    if (!ok) return;
    setActionError("");
    setActionSuccess("");

    // Optimistically update local state immediately
    setSelectedClass(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        assignedTeachers: (prev.assignedTeachers || []).filter(t => t.id !== teacherId),
      };
    });

    setClasses(prev => prev.map(c => {
      if (c.id !== selectedClass.id) return c;
      return {
        ...c,
        assignedTeachers: (c.assignedTeachers || []).filter(t => t.id !== teacherId),
      };
    }));

    try {
      const res = await fetch(`/api/classes/${selectedClass.id}/teachers?teacherId=${teacherId}`, {
        method: "DELETE",
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        setActionError(data.message || "Failed to remove teacher.");
        await fetchClasses();
        return;
      }

      setActionSuccess(`Removed ${teacherName} from ${selectedClass.name}.`);
      await fetchClasses();
    } catch (err: any) {
      setActionError(err.message || "Network error.");
      await fetchClasses();
    }
  };


  // Convert teacher list to options for SearchableDropdown
  // Filter strictly users with role 'teacher' (excludes admin, transport staff, etc.)
  const teacherOptions: DropdownOption[] = useMemo(() => {
    return teachersList
      .filter((t) => !t.role || t.role.toLowerCase() === "teacher")
      .map((t) => ({
        value: t.id,
        label: t.full_name || t.fullName || "Name not set",
        sublabel: t.email || undefined,
      }));
  }, [teachersList]);

  // Options for Allocating to currently selected class:
  // Exclude teachers who are ALREADY assigned to this class to avoid duplication & errors
  const availableTeacherOptions: DropdownOption[] = useMemo(() => {
    const assignedIds = new Set(selectedClass?.assignedTeachers?.map((t) => t.id) || []);
    return teacherOptions.filter((opt) => !assignedIds.has(opt.value));
  }, [teacherOptions, selectedClass?.assignedTeachers]);

  // Filtering classes
  const filteredClasses = useMemo(() => {
    return classes.filter((c) => {
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.course.toLowerCase().includes(q) ||
        c.section.toLowerCase().includes(q) ||
        (c.specialization && c.specialization.toLowerCase().includes(q)) ||
        (c.semester && c.semester.toLowerCase().includes(q));

      const matchesProgram =
        programFilter === "ALL" ||
        (programFilter === "B.Tech CSE" && c.course === "B.Tech CSE") ||
        (programFilter === "Diploma" && c.course.includes("Diploma")) ||
        (programFilter === "M.Tech" && c.course.includes("M.Tech")) ||
        (programFilter === "OTHER" && !c.course.includes("B.Tech CSE") && !c.course.includes("Diploma") && !c.course.includes("M.Tech"));

      const matchesSemester =
        semesterFilter === "ALL" ||
        (semesterFilter === "SEM_3_4" && (c.semester?.includes("3") || c.semester?.includes("4"))) ||
        (semesterFilter === "SEM_5_6" && (c.semester?.includes("5") || c.semester?.includes("6"))) ||
        (semesterFilter === "SEM_7_8" && (c.semester?.includes("7") || c.semester?.includes("8"))) ||
        (semesterFilter === "SEM_1_2" && (c.semester?.includes("1") || c.semester?.includes("2")));

      return matchesSearch && matchesProgram && matchesSemester;
    });
  }, [classes, searchQuery, programFilter, semesterFilter]);


  return (
    <div className="space-y-6">
      <PageHeader
        title="Classes and timetables"
        description="Course sections and their shift rules."
        info={{ text: "Boarding is checked against each class's lecture times.", href: guideHref("transport_admin") }}
        actions={
          <Button
            onClick={() => {
              setActionError("");
              setIsCreateModalOpen(true);
            }}
          >
            <Plus aria-hidden className="w-4 h-4" />
            New class
          </Button>
        }
      />

      {actionError && !isCreateModalOpen && !isEditModalOpen && !isAllocateTeacherModalOpen && (
        <Alert
          tone="danger"
          action={<IconButton size="sm" label="Dismiss error" icon={<X className="w-4 h-4" />} onClick={() => setActionError("")} />}
        >
          {actionError}
        </Alert>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 min-w-0">
          <ClassList
            classes={filteredClasses}
            totalCount={classes.length}
            isLoading={isLoading}
            selectedId={selectedClass?.id}
            searchQuery={searchQuery}
            onSearch={setSearchQuery}
            programFilter={programFilter}
            onProgramFilter={setProgramFilter}
            onSelect={setSelectedClass}
            onEdit={(c) => handleOpenEditModal(c)}
            onDelete={(c) => handleDeleteClass(c.id, c.name)}
            onRefresh={fetchClasses}
          />
        </div>
        <div className="lg:col-span-7 min-w-0">
          <ClassDetail
            selectedClass={selectedClass}
            activeTab={activeTab}
            onTab={setActiveTab}
            fleetShifts={fleetShifts}
            isSavingShiftSchedule={isSavingShiftSchedule}
            classStudents={classStudents}
            isLoadingStudents={isLoadingStudents}
            onEdit={(c) => handleOpenEditModal(c)}
            onToggleStatus={handleToggleStatus}
            onDelete={(c) => handleDeleteClass(c.id, c.name)}
            onAllocate={() => {
              setSelectedTeacherToAllocate("");
              setIsPrimaryTeacher(false);
              setActionError("");
              setIsAllocateTeacherModalOpen(true);
            }}
            onRemoveTeacher={handleRemoveTeacher}
            onToggleShift={handleToggleShift}
            onResetShifts={handleResetAllShifts}
          />
        </div>
      </div>

      <CreateClassSheet
        open={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        formData={formData}
        setFormData={setFormData}
        teacherOptions={teacherOptions}
        onSubmit={handleCreateClass}
        isSubmitting={isSubmitting}
        error={actionError}
      />

      <EditClassSheet
        open={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        formData={editFormData}
        setFormData={setEditFormData}
        onSubmit={handleUpdateClass}
        isSubmitting={isSubmitting}
        error={actionError}
      />

      <AllocateTeacherSheet
        open={isAllocateTeacherModalOpen && !!selectedClass}
        onClose={() => setIsAllocateTeacherModalOpen(false)}
        className={selectedClass?.name ?? ""}
        options={availableTeacherOptions}
        value={selectedTeacherToAllocate}
        onChange={setSelectedTeacherToAllocate}
        isPrimary={isPrimaryTeacher}
        onPrimaryChange={setIsPrimaryTeacher}
        onSubmit={handleAllocateTeacher}
        isSubmitting={isSubmitting}
        error={actionError}
      />
    </div>
  );
}
