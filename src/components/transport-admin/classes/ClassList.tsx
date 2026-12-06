"use client";

import React from "react";
import { ChevronRight, Pencil, RefreshCw, Search, Trash2, UserCheck, Users } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, Field, IconButton, Input, Segmented, Skeleton, cn } from "@/components/ui";
import type { ClassItem } from "../StaffClassesView";

const PROGRAM_FILTERS = [
  { value: "ALL", label: "All" },
  { value: "B.Tech CSE", label: "B.Tech CSE" },
  { value: "Diploma", label: "Diploma" },
  { value: "M.Tech", label: "M.Tech" },
  { value: "OTHER", label: "BCA, MCA, ECE" },
];

export function ClassList({
  classes,
  totalCount,
  isLoading,
  selectedId,
  searchQuery,
  onSearch,
  programFilter,
  onProgramFilter,
  onSelect,
  onEdit,
  onDelete,
  onRefresh,
}: {
  classes: ClassItem[];
  totalCount: number;
  isLoading: boolean;
  selectedId?: string;
  searchQuery: string;
  onSearch: (q: string) => void;
  programFilter: string;
  onProgramFilter: (v: string) => void;
  onSelect: (c: ClassItem) => void;
  onEdit: (c: ClassItem) => void;
  onDelete: (c: ClassItem) => void;
  onRefresh: () => void;
}) {
  return (
    <Card className="space-y-3">
      <CardHeader
        title={`Classes (${classes.length} of ${totalCount})`}
        action={
          <IconButton
            label="Refresh classes"
            icon={<RefreshCw className={cn("w-4 h-4", isLoading && "animate-spin")} />}
            onClick={onRefresh}
          />
        }
      />

      <Field label="Search classes">
        <div className="relative">
          <Search aria-hidden className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearch(e.target.value)}
            placeholder="Course, semester, section or track"
            autoComplete="off"
            className="pl-9"
          />
        </div>
      </Field>

      <Segmented label="Filter by program" value={programFilter} onChange={onProgramFilter} options={PROGRAM_FILTERS} />

      <div className="space-y-2 lg:max-h-[40rem] lg:overflow-y-auto lg:pr-1" aria-busy={isLoading || undefined}>
        {classes.length === 0 ? (
          isLoading ? (
            <>
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
            </>
          ) : (
            <EmptyState title="No classes found">
              {totalCount === 0 ? "Create a class to get started." : "Try another search or program."}
            </EmptyState>
          )
        ) : (
          classes.map((item) => {
            const isSelected = selectedId === item.id;
            const teacherNames = (item.assignedTeachers || []).map((t) => t.fullName).join(", ");
            return (
              <div
                key={item.id}
                className={cn(
                  "rounded-2xl border transition-colors",
                  isSelected ? "border-primary bg-brand-50 dark:bg-brand-950/40" : "border-border bg-card hover:bg-subtle"
                )}
              >
                <div className="flex items-start gap-1 p-1">
                  <button
                    type="button"
                    onClick={() => onSelect(item)}
                    aria-current={isSelected ? "true" : undefined}
                    className="flex-1 min-w-0 text-left p-2.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                      <span className="text-sm font-semibold text-foreground truncate">{item.name}</span>
                      {item.isActive ? <Badge tone="green">Active</Badge> : <Badge tone="red">Inactive</Badge>}
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                      {(item.semester || item.year) && <Badge>{item.semester || item.year}</Badge>}
                      {item.section && <Badge>Sec {item.section}</Badge>}
                      {item.specialization && item.specialization !== "Core" && <Badge tone="blue">{item.specialization}</Badge>}
                      <Badge>
                        <Users aria-hidden className="w-3 h-3" />
                        {item.studentCount ?? 0}
                        <span className="sr-only"> students</span>
                      </Badge>
                    </div>
                    <div className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground min-w-0">
                      <UserCheck aria-hidden className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{teacherNames || "No teacher assigned"}</span>
                      <ChevronRight aria-hidden className={cn("w-4 h-4 ml-auto shrink-0", isSelected && "text-primary")} />
                    </div>
                  </button>
                  <div className="flex flex-col gap-1 shrink-0">
                    <IconButton label={`Edit ${item.name}`} icon={<Pencil className="w-4 h-4" />} onClick={() => onEdit(item)} />
                    <IconButton
                      label={`Delete ${item.name}`}
                      icon={<Trash2 className="w-4 h-4" />}
                      className="text-danger"
                      onClick={() => onDelete(item)}
                    />
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </Card>
  );
}
