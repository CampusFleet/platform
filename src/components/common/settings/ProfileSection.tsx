"use client";

import React from "react";
import { Check, Save, UserRound } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select } from "@/components/ui";
import { useTranslation } from "@/components/common/LanguageProvider";

export interface ProfileFormState {
  fullName: string;
  phone: string;
  photoUrl: string;
  studentIdCode: string;
  department: string;
  semester: string;
  section: string;
  classId: string;
  className: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  employeeCode: string;
  category: string;
  licenseNo: string;
}

export interface AcademicData {
  courses: any[];
  branches: any[];
  specializations: any[];
  sections: any[];
  classes: any[];
}

type Option = { value: string; label: string };

function OptionList({ options, placeholder }: { options: Option[]; placeholder: string }) {
  return (
    <>
      <option value="">{placeholder}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </>
  );
}

const STAFF_ROLES = ["admin", "transport_admin", "transport_manager", "driver", "conductor", "teacher"];

/** Profile form: name, phone, student academic details or staff details, saved via the parent's onSave. */
export function ProfileSection({
  role,
  profileForm,
  setProfileForm,
  academicData,
  classesList,
  courseOptions,
  branchOptions,
  specializationOptions,
  semesterOptions,
  sectionOptions,
  selectedCourseId,
  setSelectedCourseId,
  selectedBranchId,
  setSelectedBranchId,
  selectedSpecializationId,
  setSelectedSpecializationId,
  isSaving,
  isSavedRecently,
  saveFeedback,
  onSave,
}: {
  role: string | undefined;
  profileForm: ProfileFormState;
  setProfileForm: (next: ProfileFormState) => void;
  academicData: AcademicData;
  classesList: any[];
  courseOptions: Option[];
  branchOptions: Option[];
  specializationOptions: Option[];
  semesterOptions: Option[];
  sectionOptions: Option[];
  selectedCourseId: string;
  setSelectedCourseId: (v: string) => void;
  selectedBranchId: string;
  setSelectedBranchId: (v: string) => void;
  selectedSpecializationId: string;
  setSelectedSpecializationId: (v: string) => void;
  isSaving: boolean;
  isSavedRecently: boolean;
  saveFeedback: { type: "success" | "error"; message: string } | null;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  const isStudentForm = role === "student" || role === "portal" || !role;
  const isStaffForm = STAFF_ROLES.includes(role || "");

  const staffTitle =
    role === "conductor"
      ? "Conductor details"
      : role === "driver"
      ? "Driver details"
      : role === "teacher"
      ? "Faculty details"
      : role === "transport_manager"
      ? "Transport manager details"
      : "Transport admin details";

  return (
    <Card>
      <CardHeader title={t("profileDetails")} icon={<UserRound className="w-5 h-5" />} />

      <div className="space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Full name" required>
            <Input
              type="text"
              autoComplete="name"
              value={profileForm.fullName}
              onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })}
            />
          </Field>
          <Field label="Phone number">
            <Input
              type="tel"
              autoComplete="tel"
              inputMode="tel"
              value={profileForm.phone}
              onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
            />
          </Field>
        </div>

        {isStudentForm && (
          <fieldset className="space-y-4 pt-5 border-t border-border min-w-0">
            <legend className="text-base font-semibold text-foreground float-left w-full mb-4">Student details</legend>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 clear-both">
              <Field label="University student ID" hint={<Badge tone="green">College ERP ID</Badge>}>
                <Input
                  type="text"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  value={profileForm.studentIdCode}
                  onChange={(e) => setProfileForm({ ...profileForm, studentIdCode: e.target.value.trim().toUpperCase() })}
                  className="font-mono"
                  placeholder="e.g. 230111075"
                />
              </Field>

              <Field label="Degree / course">
                <Select
                  value={selectedCourseId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSelectedCourseId(val);
                    setSelectedBranchId("");
                    setSelectedSpecializationId("");
                    const crs = (academicData.courses || []).find((c) => c.id === val);
                    setProfileForm({
                      ...profileForm,
                      department: crs?.short_name || profileForm.department,
                      semester: "",
                      section: "",
                      classId: "",
                      className: "",
                    });
                  }}
                >
                  <OptionList options={courseOptions} placeholder="Select course" />
                </Select>
              </Field>

              <Field label="Discipline / branch" hint={!selectedCourseId ? "Choose a course first" : undefined}>
                <Select
                  value={selectedBranchId}
                  disabled={!selectedCourseId || branchOptions.length === 0}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSelectedBranchId(val);
                    setSelectedSpecializationId("");
                    const br = (academicData.branches || []).find((b) => b.id === val);
                    setProfileForm({
                      ...profileForm,
                      department: br?.name || profileForm.department,
                      section: "",
                      classId: "",
                      className: "",
                    });
                  }}
                >
                  <OptionList options={branchOptions} placeholder="Select branch" />
                </Select>
              </Field>

              <Field label="Specialization / track" hint={!selectedBranchId ? "Choose a branch first" : undefined}>
                <Select
                  value={selectedSpecializationId}
                  disabled={!selectedBranchId || specializationOptions.length === 0}
                  onChange={(e) => {
                    setSelectedSpecializationId(e.target.value);
                    setProfileForm({
                      ...profileForm,
                      section: "",
                      classId: "",
                      className: "",
                    });
                  }}
                >
                  <OptionList options={specializationOptions} placeholder="Select specialization" />
                </Select>
              </Field>

              <Field label="Current semester" hint={!selectedCourseId ? "Choose a course first" : undefined}>
                <Select
                  value={profileForm.semester}
                  disabled={!selectedCourseId}
                  onChange={(e) => {
                    setProfileForm({
                      ...profileForm,
                      semester: e.target.value,
                      section: "",
                      classId: "",
                      className: "",
                    });
                  }}
                >
                  <OptionList options={semesterOptions} placeholder="Select semester" />
                </Select>
              </Field>

              <Field
                label="Class section"
                hint={
                  !profileForm.semester
                    ? "Choose a semester first"
                    : sectionOptions.length === 0
                    ? "No sections found for this specialization and semester"
                    : undefined
                }
              >
                <Select
                  value={profileForm.section}
                  disabled={!profileForm.semester}
                  onChange={(e) => {
                    const val = e.target.value;
                    const matchedClass =
                      (academicData.classes || []).find(
                        (c) => c.specialization_id === selectedSpecializationId && c.semester === profileForm.semester && c.section === val
                      ) ||
                      (academicData.classes || []).find(
                        (c) => c.branch_id === selectedBranchId && c.semester === profileForm.semester && c.section === val
                      ) ||
                      (academicData.classes || []).find((c) => c.semester === profileForm.semester && c.section === val) ||
                      classesList.find((c) => c.semester === profileForm.semester && c.section === val);

                    setProfileForm({
                      ...profileForm,
                      section: val,
                      classId: matchedClass?.id || profileForm.classId,
                      className: matchedClass?.name || profileForm.className || `Section ${val}`,
                    });
                  }}
                >
                  <OptionList options={sectionOptions} placeholder="Select section" />
                </Select>
              </Field>

              <Field label="Emergency contact name">
                <Input
                  type="text"
                  autoComplete="off"
                  value={profileForm.emergencyContactName}
                  onChange={(e) => setProfileForm({ ...profileForm, emergencyContactName: e.target.value })}
                  placeholder="Parent or guardian"
                />
              </Field>
              <Field label="Emergency contact phone">
                <Input
                  type="tel"
                  autoComplete="off"
                  inputMode="tel"
                  value={profileForm.emergencyContactPhone}
                  onChange={(e) => setProfileForm({ ...profileForm, emergencyContactPhone: e.target.value })}
                  placeholder="+91 98765 43210"
                />
              </Field>
            </div>
          </fieldset>
        )}

        {isStaffForm && (
          <fieldset className="space-y-4 pt-5 border-t border-border min-w-0">
            <legend className="text-base font-semibold text-foreground float-left w-full mb-4">{staffTitle}</legend>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 clear-both">
              <Field label="Employee code">
                <Input
                  type="text"
                  autoComplete="off"
                  value={profileForm.employeeCode}
                  onChange={(e) => setProfileForm({ ...profileForm, employeeCode: e.target.value })}
                  placeholder="e.g. EMP-1001"
                />
              </Field>
              <Field label="Category / rank">
                <Input
                  type="text"
                  autoComplete="off"
                  value={profileForm.category}
                  onChange={(e) => setProfileForm({ ...profileForm, category: e.target.value })}
                  placeholder="e.g. Senior"
                />
              </Field>
              {role === "driver" && (
                <Field label="Licence number">
                  <Input
                    type="text"
                    autoComplete="off"
                    autoCapitalize="characters"
                    value={profileForm.licenseNo}
                    onChange={(e) => setProfileForm({ ...profileForm, licenseNo: e.target.value })}
                    placeholder="e.g. DL-XXXXXX"
                  />
                </Field>
              )}
              {role === "conductor" && (
                <Field label="Assigned bus / duty" hint="Your bus is assigned by the dispatcher for each shift.">
                  <Input type="text" value="Assigned by dispatcher" disabled readOnly />
                </Field>
              )}
            </div>
          </fieldset>
        )}

        <div className="pt-5 border-t border-border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0 sm:flex-1">
            {saveFeedback && <Alert tone={saveFeedback.type === "success" ? "success" : "danger"}>{saveFeedback.message}</Alert>}
          </div>
          <Button onClick={onSave} loading={isSaving} className="w-full sm:w-auto">
            {isSaving ? (
              <span>{t("saving") || "Saving changes…"}</span>
            ) : isSavedRecently ? (
              <>
                <Check aria-hidden className="w-4 h-4" />
                <span>Profile saved</span>
              </>
            ) : (
              <>
                <Save aria-hidden className="w-4 h-4" />
                <span>{t("saveProfile") || "Save profile"}</span>
              </>
            )}
          </Button>
        </div>
      </div>
    </Card>
  );
}
