"use client";

import React from "react";
import { Alert, Button, Field, Input, Select, Sheet } from "@/components/ui";
import SearchableDropdown, { DropdownOption } from "@/components/ui/SearchableDropdown";

export interface CreateClassForm {
  course: string;
  semester: string;
  year: string;
  section: string;
  specialization: string;
  assignedTeacherId: string;
}

export interface EditClassForm {
  id: string;
  course: string;
  semester: string;
  year: string;
  section: string;
  specialization: string;
}

const COURSE_OPTIONS = [
  { value: "B.Tech CSE", label: "B.Tech Computer Science and Engineering" },
  { value: "Diploma CSE", label: "Diploma in Computer Science and Engineering" },
  { value: "M.Tech CSE", label: "M.Tech Computer Science and Engineering" },
  { value: "B.Tech ECE", label: "B.Tech Electronics and Communication" },
  { value: "BCA", label: "Bachelor of Computer Applications (BCA)" },
  { value: "MCA", label: "Master of Computer Applications (MCA)" },
];

const SEMESTER_OPTIONS = [
  { value: "1st Sem", label: "1st Sem (Year 1)" },
  { value: "2nd Sem", label: "2nd Sem (Year 1)" },
  { value: "3rd Sem", label: "3rd Sem (Year 2)" },
  { value: "4th Sem", label: "4th Sem (Year 2)" },
  { value: "5th Sem", label: "5th Sem (Year 3)" },
  { value: "6th Sem", label: "6th Sem (Year 3)" },
  { value: "7th Sem", label: "7th Sem (Year 4)" },
  { value: "8th Sem", label: "8th Sem (Year 4)" },
];

const SPECIALIZATION_OPTIONS = [
  { value: "Core", label: "Core" },
  { value: "AIML", label: "AI and Machine Learning (AIML)" },
  { value: "CS", label: "Computer Science (CS)" },
  { value: "Cloud Computing", label: "Cloud Computing (CC)" },
];

function SheetFooter({ formId, onCancel, submitLabel, loading, disabled }: { formId: string; onCancel: () => void; submitLabel: string; loading: boolean; disabled?: boolean }) {
  return (
    <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
      <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      <Button type="submit" form={formId} loading={loading} disabled={disabled}>{submitLabel}</Button>
    </div>
  );
}

export function CreateClassSheet({
  open,
  onClose,
  formData,
  setFormData,
  teacherOptions,
  onSubmit,
  isSubmitting,
  error,
}: {
  open: boolean;
  onClose: () => void;
  formData: CreateClassForm;
  setFormData: (f: CreateClassForm) => void;
  teacherOptions: DropdownOption[];
  onSubmit: (e: React.FormEvent) => void;
  isSubmitting: boolean;
  error: string;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="New class"
      className="sm:max-w-lg"
      footer={<SheetFooter formId="create-class-form" onCancel={onClose} submitLabel="Create class" loading={isSubmitting} />}
    >
      <form id="create-class-form" onSubmit={onSubmit} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Program">
          <Select value={formData.course} onChange={(e) => setFormData({ ...formData, course: e.target.value })}>
            {COURSE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Semester">
            <Select
              value={formData.semester}
              onChange={(e) => {
                const sem = e.target.value;
                const semNum = parseInt(sem) || 1;
                const yrNum = Math.ceil(semNum / 2);
                const yrSuffix = yrNum === 1 ? "1st" : yrNum === 2 ? "2nd" : yrNum === 3 ? "3rd" : "4th";
                setFormData({ ...formData, semester: sem, year: `${yrSuffix} Year` });
              }}
            >
              {SEMESTER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
          <Field label="Year" hint="Set from the semester.">
            <Input type="text" readOnly value={formData.year} className="bg-subtle text-muted-foreground" />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Section" required>
            <Input
              type="text"
              required
              autoComplete="off"
              value={formData.section}
              onChange={(e) => setFormData({ ...formData, section: e.target.value.toUpperCase() })}
              placeholder="A, B, C or CC"
              className="uppercase"
            />
          </Field>
          <Field label="Track">
            <Select value={formData.specialization} onChange={(e) => setFormData({ ...formData, specialization: e.target.value })}>
              {SPECIALIZATION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
        </div>
        <div className="space-y-1.5">
          <SearchableDropdown
            label="Primary advisor (optional)"
            placeholder="Choose a teacher"
            searchPlaceholder="Teacher name or email"
            options={teacherOptions}
            value={formData.assignedTeacherId}
            onChange={(val) => setFormData({ ...formData, assignedTeacherId: val })}
            clearable
          />
          <p className="text-xs text-muted-foreground">This teacher becomes the class's primary advisor.</p>
        </div>
        <div className="p-3 rounded-xl bg-subtle text-sm">
          <span className="text-muted-foreground">Class name: </span>
          <span className="font-semibold text-foreground">
            {formData.course} - {formData.semester} (Section {formData.section}
            {formData.specialization !== "Core" ? ` (${formData.specialization})` : ""})
          </span>
        </div>
      </form>
    </Sheet>
  );
}

export function EditClassSheet({
  open,
  onClose,
  formData,
  setFormData,
  onSubmit,
  isSubmitting,
  error,
}: {
  open: boolean;
  onClose: () => void;
  formData: EditClassForm;
  setFormData: (f: EditClassForm) => void;
  onSubmit: (e: React.FormEvent) => void;
  isSubmitting: boolean;
  error: string;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Edit class"
      className="sm:max-w-lg"
      footer={<SheetFooter formId="edit-class-form" onCancel={onClose} submitLabel="Save changes" loading={isSubmitting} />}
    >
      <form id="edit-class-form" onSubmit={onSubmit} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Program" required>
          <Input
            type="text"
            required
            autoComplete="off"
            value={formData.course}
            onChange={(e) => setFormData({ ...formData, course: e.target.value })}
            placeholder="B.Tech CSE"
          />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Semester" required>
            <Input
              type="text"
              required
              autoComplete="off"
              value={formData.semester}
              onChange={(e) => setFormData({ ...formData, semester: e.target.value })}
              placeholder="3rd Sem"
            />
          </Field>
          <Field label="Year" required>
            <Input
              type="text"
              required
              autoComplete="off"
              value={formData.year}
              onChange={(e) => setFormData({ ...formData, year: e.target.value })}
              placeholder="2nd Year"
            />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Section" required>
            <Input
              type="text"
              required
              autoComplete="off"
              value={formData.section}
              onChange={(e) => setFormData({ ...formData, section: e.target.value.toUpperCase() })}
              placeholder="A, B or C"
              className="uppercase"
            />
          </Field>
          <Field label="Track">
            <Input
              type="text"
              autoComplete="off"
              value={formData.specialization}
              onChange={(e) => setFormData({ ...formData, specialization: e.target.value })}
              placeholder="Core, AIML or CS"
            />
          </Field>
        </div>
      </form>
    </Sheet>
  );
}

export function AllocateTeacherSheet({
  open,
  onClose,
  className,
  options,
  value,
  onChange,
  isPrimary,
  onPrimaryChange,
  onSubmit,
  isSubmitting,
  error,
}: {
  open: boolean;
  onClose: () => void;
  className: string;
  options: DropdownOption[];
  value: string;
  onChange: (v: string) => void;
  isPrimary: boolean;
  onPrimaryChange: (v: boolean) => void;
  onSubmit: (e: React.FormEvent) => void;
  isSubmitting: boolean;
  error: string;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={`Add teacher to ${className}`}
      footer={
        <SheetFooter
          formId="allocate-teacher-form"
          onCancel={onClose}
          submitLabel="Add teacher"
          loading={isSubmitting}
          disabled={!value || options.length === 0}
        />
      }
    >
      <form id="allocate-teacher-form" onSubmit={onSubmit} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="space-y-1.5">
          <SearchableDropdown
            label="Teacher"
            placeholder={options.length > 0 ? "Choose a teacher" : "Every teacher is already in this class"}
            searchPlaceholder="Teacher name or email"
            required
            options={options}
            value={value}
            onChange={(val) => onChange(val)}
          />
          {options.length === 0 && (
            <p className="text-xs font-medium text-warning">Every registered teacher is already in this class.</p>
          )}
        </div>
        <label className="flex items-center gap-3 min-h-11 p-3 rounded-xl bg-subtle cursor-pointer">
          <input
            type="checkbox"
            checked={isPrimary}
            onChange={(e) => onPrimaryChange(e.target.checked)}
            className="w-5 h-5 rounded accent-primary"
          />
          <span className="text-sm text-foreground">Make primary advisor</span>
        </label>
      </form>
    </Sheet>
  );
}
