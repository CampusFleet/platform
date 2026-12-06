"use client";

import React, { useEffect, useState } from "react";
import { Camera, Check, CheckCircle2, Loader2, Receipt, Trash2, UploadCloud } from "lucide-react";
import type { Bus, MaintenanceRequest } from "@/lib/types";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { Button, Field, IconButton, Input, Sheet, Textarea } from "@/components/ui";
import type { LightboxImage } from "./MaintenanceList";

/** Uploads every chosen file and calls `onSuccess` with each stored URL (owned by AdminMaintenanceView). */
export type UploadHandler = (e: React.ChangeEvent<HTMLInputElement>, onSuccess: (url: string) => void) => Promise<void>;

function PhotoPicker({
  label,
  hint,
  images,
  onRemove,
  onUpload,
  isUploading,
  multiple = true,
}: {
  label: string;
  hint?: string;
  images: string[];
  onRemove: (index: number) => void;
  onUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  isUploading: boolean;
  multiple?: boolean;
}) {
  return (
    <fieldset className="space-y-1.5 min-w-0">
      <legend className="text-xs font-medium text-foreground">{label}</legend>
      <div className="flex flex-wrap items-center gap-2">
        {images.map((url, i) => (
          <div key={i} className="relative w-16 h-16 rounded-xl overflow-hidden border border-border">
            <img src={getSafePhotoUrl(url)} alt={`${label} ${i + 1}`} className="w-full h-full object-cover" />
            <IconButton
              size="sm"
              variant="secondary"
              label={`Remove photo ${i + 1}`}
              icon={<Trash2 className="w-4 h-4 text-danger" />}
              onClick={() => onRemove(i)}
              className="absolute top-0.5 right-0.5 w-8 h-8 rounded-lg"
            />
          </div>
        ))}
        <label className="w-16 h-16 rounded-xl border-2 border-dashed border-input hover:border-primary flex flex-col items-center justify-center cursor-pointer bg-subtle transition-colors focus-within:ring-2 focus-within:ring-ring">
          {isUploading ? (
            <Loader2 aria-hidden className="w-5 h-5 text-primary animate-spin" />
          ) : (
            <>
              <Camera aria-hidden className="w-5 h-5 text-muted-foreground" />
              <span className="text-xs font-medium text-muted-foreground mt-0.5">Add</span>
            </>
          )}
          <span className="sr-only">{isUploading ? "Uploading…" : `Add ${label.toLowerCase()}`}</span>
          <input type="file" accept="image/*" multiple={multiple} disabled={isUploading} onChange={onUpload} className="sr-only" />
        </label>
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </fieldset>
  );
}

/** New register entry. Keeps its own field state between openings (cleared after a successful save). */
export function MaintenanceEntryForm({
  open,
  onClose,
  buses,
  onUpload,
  isUploading,
  onSubmitEntry,
}: {
  open: boolean;
  onClose: () => void;
  buses: Bus[];
  onUpload: UploadHandler;
  isUploading: boolean;
  /** Sends the entry; resolves true when it was saved. */
  onSubmitEntry: (body: {
    vehicleNo: string;
    busId?: string;
    item: string;
    quantity: number;
    rate: number;
    amount: number;
    defectDescription: string;
    defectImageUrls: string[];
    remarks: string;
  }) => Promise<boolean>;
}) {
  const [newVehicleNo, setNewVehicleNo] = useState("");
  const [newBusId, setNewBusId] = useState("");
  const [newItem, setNewItem] = useState("");
  const [newQuantity, setNewQuantity] = useState<number>(1);
  const [newRate, setNewRate] = useState<number>(0);
  const [newDefectDesc, setNewDefectDesc] = useState("");
  const [newRemarks, setNewRemarks] = useState("");
  const [newDefectImages, setNewDefectImages] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleCreateEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      const amount = (newQuantity || 1) * (newRate || 0);
      const ok = await onSubmitEntry({
        vehicleNo: newVehicleNo,
        busId: newBusId || undefined,
        item: newItem,
        quantity: newQuantity,
        rate: newRate,
        amount,
        defectDescription: newDefectDesc,
        defectImageUrls: newDefectImages,
        remarks: newRemarks,
      });
      if (ok) {
        setNewVehicleNo("");
        setNewBusId("");
        setNewItem("");
        setNewQuantity(1);
        setNewRate(0);
        setNewDefectDesc("");
        setNewRemarks("");
        setNewDefectImages([]);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="New maintenance entry"
      className="sm:max-w-2xl"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="maintenance-entry-form" loading={isSubmitting} disabled={isUploading}>
            {!isSubmitting && <Check aria-hidden className="w-4 h-4" />}
            {isSubmitting ? "Saving…" : "Save entry"}
          </Button>
        </div>
      }
    >
      <form id="maintenance-entry-form" onSubmit={handleCreateEntry} className="space-y-4">
        <p className="text-sm text-muted-foreground">Record a repair, spare part or defect.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Vehicle number" required hint="Pick a bus from the list or type a registration number.">
            <Input
              type="text"
              required
              autoComplete="off"
              placeholder="e.g. Bus 12"
              value={newVehicleNo}
              onChange={(e) => {
                setNewVehicleNo(e.target.value);
                const match = buses.find((b) => String(b.busNumber).toLowerCase() === e.target.value.toLowerCase());
                if (match) setNewBusId(String(match.id));
              }}
              list="bus-suggestions"
            />
          </Field>
          <datalist id="bus-suggestions">
            {buses.map((b) => (
              <option key={b.id} value={b.busNumber}>
                {b.model}
              </option>
            ))}
          </datalist>
          <Field label="Item, part or task" required>
            <Input type="text" required autoComplete="off" placeholder="e.g. Front brake pads" value={newItem} onChange={(e) => setNewItem(e.target.value)} />
          </Field>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3 rounded-xl bg-subtle">
          <Field label="Quantity">
            <Input
              type="number"
              inputMode="numeric"
              min="1"
              value={newQuantity}
              onChange={(e) => setNewQuantity(Math.max(1, parseInt(e.target.value) || 1))}
              className="tabular-nums"
            />
          </Field>
          <Field label="Rate (₹)">
            <Input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.5"
              value={newRate}
              onChange={(e) => setNewRate(Math.max(0, parseFloat(e.target.value) || 0))}
              className="tabular-nums"
            />
          </Field>
          <div className="col-span-2 sm:col-span-1 space-y-1.5 min-w-0">
            <span className="block text-xs font-medium text-foreground">Amount</span>
            <output aria-live="polite" className="flex items-center h-11 px-3.5 rounded-xl bg-card border border-border text-base font-semibold tabular-nums text-foreground">
              ₹{((newQuantity || 1) * (newRate || 0)).toLocaleString("en-IN")}
            </output>
          </div>
        </div>

        <Field label="Defect details">
          <Textarea
            rows={2}
            placeholder="Noise, leak, breakdown reason…"
            value={newDefectDesc}
            onChange={(e) => setNewDefectDesc(e.target.value)}
          />
        </Field>

        <PhotoPicker
          label="Defect photos"
          hint="JPEG, PNG or WebP, up to 10 MB each."
          images={newDefectImages}
          onRemove={(i) => setNewDefectImages(newDefectImages.filter((_, idx) => idx !== i))}
          onUpload={(e) => onUpload(e, (url) => setNewDefectImages((prev) => [...prev, url]))}
          isUploading={isUploading}
        />

        <Field label="Notes">
          <Input
            type="text"
            autoComplete="off"
            placeholder="e.g. Approved by chief engineer; warranty claim pending"
            value={newRemarks}
            onChange={(e) => setNewRemarks(e.target.value)}
          />
        </Field>
      </form>
    </Sheet>
  );
}

/** Close a ticket with work notes, photos and the bill. Fields are refilled from `request` each time it opens. */
export function MaintenanceCompleteForm({
  request,
  onClose,
  onUpload,
  isUploading,
  onSubmitCompletion,
}: {
  request: MaintenanceRequest | null;
  onClose: () => void;
  onUpload: UploadHandler;
  isUploading: boolean;
  onSubmitCompletion: (
    req: MaintenanceRequest,
    fields: { workDoneDescription: string; workDoneImageUrls: string[]; paymentReceiptUrl?: string; paymentTransactionId?: string }
  ) => Promise<void>;
}) {
  const [completeWorkDesc, setCompleteWorkDesc] = useState("");
  const [completeWorkImages, setCompleteWorkImages] = useState<string[]>([]);
  const [completeReceiptUrl, setCompleteReceiptUrl] = useState<string>("");
  const [completeTxnId, setCompleteTxnId] = useState("");
  const [isCompleting, setIsCompleting] = useState(false);

  useEffect(() => {
    if (!request) return;
    setCompleteWorkDesc(request.workDoneDescription || "");
    setCompleteWorkImages(request.workDoneImageUrls || []);
    setCompleteReceiptUrl(request.paymentReceiptUrl || "");
    setCompleteTxnId(request.paymentTransactionId || "");
  }, [request]);

  const handleCompleteRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!request) return;
    setIsCompleting(true);
    try {
      await onSubmitCompletion(request, {
        workDoneDescription: completeWorkDesc,
        workDoneImageUrls: completeWorkImages,
        paymentReceiptUrl: completeReceiptUrl || undefined,
        paymentTransactionId: completeTxnId || undefined,
      });
      setCompleteWorkDesc("");
      setCompleteWorkImages([]);
      setCompleteReceiptUrl("");
      setCompleteTxnId("");
    } finally {
      setIsCompleting(false);
    }
  };

  return (
    <Sheet
      open={!!request}
      onClose={onClose}
      title={request ? `Complete #${request.serialNo} · ${request.vehicleNo}` : "Complete ticket"}
      className="sm:max-w-xl"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="maintenance-complete-form" variant="success" loading={isCompleting} disabled={isUploading}>
            {!isCompleting && <CheckCircle2 aria-hidden className="w-4 h-4" />}
            {isCompleting ? "Saving…" : "Mark completed"}
          </Button>
        </div>
      }
    >
      <form id="maintenance-complete-form" onSubmit={handleCompleteRequest} className="space-y-4">
        <Field label="Work done" required>
          <Textarea
            required
            rows={2}
            placeholder="Parts replaced, checks done, road test result…"
            value={completeWorkDesc}
            onChange={(e) => setCompleteWorkDesc(e.target.value)}
          />
        </Field>

        <PhotoPicker
          label="Work photos"
          images={completeWorkImages}
          onRemove={(i) => setCompleteWorkImages(completeWorkImages.filter((_, idx) => idx !== i))}
          onUpload={(e) => onUpload(e, (url) => setCompleteWorkImages((prev) => [...prev, url]))}
          isUploading={isUploading}
        />

        <fieldset className="p-3 rounded-xl bg-subtle space-y-3 min-w-0">
          <legend className="sr-only">Bill</legend>
          <p className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <Receipt aria-hidden className="w-4 h-4 text-success" />
            Invoice or payment voucher
          </p>
          {completeReceiptUrl ? (
            <div className="flex items-center gap-3">
              <div className="w-16 h-16 rounded-xl overflow-hidden border border-border">
                <img src={getSafePhotoUrl(completeReceiptUrl)} alt="Uploaded receipt" className="w-full h-full object-cover" />
              </div>
              <Button variant="secondary" onClick={() => setCompleteReceiptUrl("")}>
                <Trash2 aria-hidden className="w-4 h-4 text-danger" /> Remove
              </Button>
            </div>
          ) : (
            <label className="inline-flex items-center gap-2 h-11 px-4 rounded-xl bg-card border border-border hover:bg-subtle cursor-pointer text-sm font-semibold text-foreground focus-within:ring-2 focus-within:ring-ring">
              {isUploading ? (
                <Loader2 aria-hidden className="w-4 h-4 animate-spin text-primary" />
              ) : (
                <UploadCloud aria-hidden className="w-4 h-4 text-success" />
              )}
              <span>{isUploading ? "Uploading…" : "Upload bill"}</span>
              <input
                type="file"
                accept="image/*"
                disabled={isUploading}
                onChange={(e) => onUpload(e, (url) => setCompleteReceiptUrl(url))}
                className="sr-only"
              />
            </label>
          )}
          <Field label="Payment or cheque reference (optional)">
            <Input
              type="text"
              autoComplete="off"
              placeholder="e.g. UPI reference or cheque number"
              value={completeTxnId}
              onChange={(e) => setCompleteTxnId(e.target.value)}
              className="font-mono"
            />
          </Field>
        </fieldset>
      </form>
    </Sheet>
  );
}

/** Full-size photo or receipt. */
export function MaintenancePhotoSheet({ image, onClose }: { image: LightboxImage | null; onClose: () => void }) {
  return (
    <Sheet open={!!image} onClose={onClose} title={image?.title ?? "Photo"} className="sm:max-w-3xl">
      {image && (
        <img src={getSafePhotoUrl(image.url)} alt={image.title} className="mx-auto max-h-[70dvh] max-w-full object-contain rounded-xl" />
      )}
    </Sheet>
  );
}
