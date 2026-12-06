"use client";

import React from "react";
import { Upload } from "lucide-react";
import type { Bus } from "@/lib/types";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { Button, Field, Input, Select, Sheet, Textarea } from "@/components/ui";

function UploadButton({ label, isUploading, onChange }: { label: string; isUploading: boolean; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void }) {
  return (
    <label className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-subtle cursor-pointer focus-within:ring-2 focus-within:ring-ring">
      <Upload aria-hidden className="w-4 h-4" />
      <span>{isUploading ? "Uploading…" : label}</span>
      <input type="file" multiple accept="image/*" onChange={onChange} disabled={isUploading} className="sr-only" />
    </label>
  );
}

function Thumbs({ urls, label }: { urls: string[]; label: string }) {
  if (urls.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2 mt-2">
      {urls.map((url, i) => (
        <li key={i} className="w-12 h-12 rounded-xl overflow-hidden border border-border">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={getSafePhotoUrl(url)} alt={`${label} ${i + 1}`} className="w-full h-full object-cover" />
        </li>
      ))}
    </ul>
  );
}

export function MaintenanceCreateSheet(props: {
  open: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  buses: Bus[];
  busId: string;
  onBusChange: (val: string) => void;
  vehicleNo: string;
  setVehicleNo: (v: string) => void;
  item: string;
  setItem: (v: string) => void;
  defectDesc: string;
  setDefectDesc: (v: string) => void;
  defectImages: string[];
  isUploading: boolean;
  onUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  isSubmitting: boolean;
}) {
  const p = props;
  return (
    <Sheet
      open={p.open}
      onClose={p.onClose}
      title="Report a bus defect"
      className="sm:max-w-lg"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={p.onClose}>
            Cancel
          </Button>
          <Button type="submit" form="maintenance-create-form" loading={p.isSubmitting}>
            {p.isSubmitting ? "Submitting…" : "Log defect"}
          </Button>
        </div>
      }
    >
      <form id="maintenance-create-form" onSubmit={p.onSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Bus">
            <Select value={p.busId} onChange={(e) => p.onBusChange(e.target.value)}>
              <option value="">Choose from fleet</option>
              {p.buses.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  Bus {b.busNumber} ({b.registrationNo || b.model})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Vehicle number" required>
            <Input type="text" autoComplete="off" value={p.vehicleNo} onChange={(e) => p.setVehicleNo(e.target.value)} placeholder="UK 04 PA 1234" required className="font-mono" />
          </Field>
        </div>
        <Field label="Item / defect" required>
          <Input type="text" autoComplete="off" value={p.item} onChange={(e) => p.setItem(e.target.value)} placeholder="Brake pad replacement" required />
        </Field>
        <Field label="Description">
          <Textarea value={p.defectDesc} onChange={(e) => p.setDefectDesc(e.target.value)} rows={2} placeholder="What is wrong and what did you notice?" />
        </Field>
        <div>
          <p className="text-xs font-medium text-foreground mb-1.5">Defect photos</p>
          <UploadButton label="Upload photos" isUploading={p.isUploading} onChange={p.onUpload} />
          <Thumbs urls={p.defectImages} label="Defect photo" />
        </div>
      </form>
    </Sheet>
  );
}

export function MaintenanceWorkSheet(props: {
  open: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  workDesc: string;
  setWorkDesc: (v: string) => void;
  workImages: string[];
  isUploading: boolean;
  onUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  isSubmitting: boolean;
}) {
  const p = props;
  return (
    <Sheet
      open={p.open}
      onClose={p.onClose}
      title="Record repair work"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={p.onClose}>
            Cancel
          </Button>
          <Button type="submit" form="maintenance-work-form" variant="success" loading={p.isSubmitting}>
            {p.isSubmitting ? "Saving…" : "Save work proof"}
          </Button>
        </div>
      }
    >
      <form id="maintenance-work-form" onSubmit={p.onSubmit} className="space-y-4">
        <Field label="Work done" required>
          <Textarea value={p.workDesc} onChange={(e) => p.setWorkDesc(e.target.value)} rows={3} placeholder="Parts replaced, who did the work, test drive…" required />
        </Field>
        <div>
          <p className="text-xs font-medium text-foreground mb-1.5">Repair photos</p>
          <UploadButton label="Upload photos" isUploading={p.isUploading} onChange={p.onUpload} />
          <Thumbs urls={p.workImages} label="Repair photo" />
        </div>
      </form>
    </Sheet>
  );
}

export function MaintenanceLightbox({ image, onClose }: { image: { url: string; title: string } | null; onClose: () => void }) {
  return (
    <Sheet open={image != null} onClose={onClose} title={image?.title} className="sm:max-w-2xl">
      {image && (
        <div className="rounded-xl overflow-hidden max-h-[70dvh] flex items-center justify-center bg-black">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={getSafePhotoUrl(image.url)} alt={image.title} className="max-w-full max-h-[70dvh] object-contain" />
        </div>
      )}
    </Sheet>
  );
}
