"use client";

import React from "react";
import { AlertCircle, Ban, Check, CheckCircle2, Clock, Receipt, Wrench } from "lucide-react";
import type { MaintenanceRequest, MaintenanceRequestStatus } from "@/lib/types";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { Badge, Button, EmptyState, IconButton } from "@/components/ui";

export type LightboxImage = { url: string; title: string };

const STATUS: Record<MaintenanceRequestStatus, { tone: "amber" | "blue" | "green" | "red"; label: string; Icon: typeof Clock }> = {
  OPEN: { tone: "amber", label: "Open", Icon: AlertCircle },
  IN_PROGRESS: { tone: "blue", label: "In workshop", Icon: Clock },
  COMPLETED: { tone: "green", label: "Completed", Icon: CheckCircle2 },
  CANCELLED: { tone: "red", label: "Cancelled", Icon: Ban },
};

export function MaintenanceStatusBadge({ status }: { status: MaintenanceRequestStatus }) {
  const s = STATUS[status];
  if (!s) return null;
  return (
    <Badge tone={s.tone}>
      <s.Icon aria-hidden className="w-3.5 h-3.5" />
      {s.label}
    </Badge>
  );
}

const rupees = (n: number) => `₹${Number(n).toLocaleString("en-IN")}`;

function Thumb({ url, label, onOpen, className = "w-11 h-11" }: { url: string; label: string; onOpen: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${label}`}
      className={`${className} shrink-0 rounded-lg overflow-hidden border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
    >
      <img src={getSafePhotoUrl(url)} alt="" className="w-full h-full object-cover" />
    </button>
  );
}

interface ListProps {
  requests: MaintenanceRequest[];
  onApprove: (req: MaintenanceRequest) => void;
  onComplete: (req: MaintenanceRequest) => void;
  onCancel: (req: MaintenanceRequest) => void;
  onPreview: (img: LightboxImage) => void;
}

/** `tour` sets data-tour on the actions group (coach-mark anchor, src/lib/tours/admin.ts). */
function RowActions({ req, onApprove, onComplete, onCancel, tour }: Omit<ListProps, "requests" | "onPreview"> & { req: MaintenanceRequest; tour?: string }) {
  return (
    <div className="flex items-center justify-end gap-2" data-tour={tour}>
      {req.status === "OPEN" && (
        <Button size="md" className="md:h-9 md:px-3 md:text-xs" onClick={() => onApprove(req)} title="Approve and send to the workshop">
          Approve
        </Button>
      )}
      {req.status === "IN_PROGRESS" && (
        <Button size="md" variant="success" className="md:h-9 md:px-3 md:text-xs" onClick={() => onComplete(req)} title="Mark complete and add proof">
          Complete
        </Button>
      )}
      {req.status !== "CANCELLED" && req.status !== "COMPLETED" && (
        <IconButton
          label={`Cancel request #${req.serialNo}`}
          icon={<Ban className="w-4 h-4" />}
          onClick={() => onCancel(req)}
          className="text-danger hover:bg-danger-soft"
        />
      )}
      {req.status === "COMPLETED" && (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
          <Check aria-hidden className="w-4 h-4" />
          Closed
        </span>
      )}
    </div>
  );
}

/** Maintenance register: table from `md`, stacked cards below. */
export function MaintenanceList({ requests, onApprove, onComplete, onCancel, onPreview }: ListProps) {
  if (requests.length === 0) {
    return (
      <EmptyState icon={<Wrench className="w-6 h-6" />} title="No maintenance records">
        Add an entry with “New entry”, or change the search and filters.
      </EmptyState>
    );
  }

  return (
    <>
      {/* Desktop table */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-sm text-left border-collapse">
          <thead>
            <tr className="bg-subtle text-xs font-medium text-muted-foreground border-b border-border">
              <th scope="col" className="p-3 text-center">No.</th>
              <th scope="col" className="p-3">Date</th>
              <th scope="col" className="p-3">Vehicle</th>
              <th scope="col" className="p-3 min-w-[200px]">Item and defect</th>
              <th scope="col" className="p-3 text-right">Qty</th>
              <th scope="col" className="p-3 text-right">Rate</th>
              <th scope="col" className="p-3 text-right">Amount</th>
              <th scope="col" className="p-3">Photos</th>
              <th scope="col" className="p-3">Status</th>
              <th scope="col" className="p-3 min-w-[180px]">Work done</th>
              <th scope="col" className="p-3">Receipt</th>
              <th scope="col" className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {requests.map((req) => (
              <tr key={req.id} className="align-top hover:bg-subtle/60 transition-colors" data-tour="admin-maintenance-row-wide">
                <td className="p-3 text-center font-mono text-xs text-muted-foreground tabular-nums">#{req.serialNo}</td>
                <td className="p-3 font-mono text-xs text-muted-foreground whitespace-nowrap tabular-nums">{req.date}</td>
                <td className="p-3">
                  <div className="font-semibold text-foreground font-mono">{req.vehicleNo}</div>
                  <div className="text-xs text-muted-foreground truncate max-w-[10rem]">By {req.requestedByName || "Not set"}</div>
                </td>
                <td className="p-3">
                  <div className="font-semibold text-foreground">{req.item}</div>
                  {req.defectDescription && <p className="text-xs text-muted-foreground line-clamp-2 mt-0.5">{req.defectDescription}</p>}
                  {req.remarks && <p className="text-xs text-primary mt-1">Note: {req.remarks}</p>}
                </td>
                <td className="p-3 text-right tabular-nums">{req.quantity}</td>
                <td className="p-3 text-right tabular-nums text-muted-foreground">{rupees(req.rate)}</td>
                <td className="p-3 text-right tabular-nums font-semibold text-foreground">{rupees(req.amount)}</td>
                <td className="p-3">
                  {req.defectImageUrls && req.defectImageUrls.length > 0 ? (
                    <div className="flex items-center gap-1">
                      {req.defectImageUrls.slice(0, 2).map((url, i) => (
                        <Thumb
                          key={i}
                          url={url}
                          className="w-9 h-9"
                          label={`defect photo ${i + 1} for ${req.vehicleNo}`}
                          onOpen={() => onPreview({ url, title: `Defect photo ${i + 1} · ${req.vehicleNo}` })}
                        />
                      ))}
                      {req.defectImageUrls.length > 2 && (
                        <span className="text-xs text-muted-foreground">+{req.defectImageUrls.length - 2}</span>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">None</span>
                  )}
                </td>
                <td className="p-3 whitespace-nowrap">
                  <MaintenanceStatusBadge status={req.status} />
                </td>
                <td className="p-3">
                  {req.workDoneDescription ? (
                    <div className="space-y-1">
                      <p className="text-xs text-foreground line-clamp-2">{req.workDoneDescription}</p>
                      {req.workDoneImageUrls && req.workDoneImageUrls.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 pt-1">
                          {req.workDoneImageUrls.map((url, i) => (
                            <Thumb
                              key={i}
                              url={url}
                              className="w-9 h-9"
                              label={`work photo ${i + 1} for ${req.vehicleNo}`}
                              onOpen={() => onPreview({ url, title: `Work photo ${i + 1} · ${req.vehicleNo}` })}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">Not done yet</span>
                  )}
                </td>
                <td className="p-3">
                  {req.paymentReceiptUrl ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => onPreview({ url: req.paymentReceiptUrl!, title: `Receipt · ${req.vehicleNo}` })}
                    >
                      <Receipt aria-hidden className="w-4 h-4" />
                      View
                    </Button>
                  ) : (
                    <span className="text-xs text-muted-foreground">No bill</span>
                  )}
                </td>
                <td className="p-3">
                  <RowActions tour="admin-maintenance-actions-wide" req={req} onApprove={onApprove} onComplete={onComplete} onCancel={onCancel} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Phone cards */}
      <ul className="md:hidden divide-y divide-border">
        {requests.map((req) => (
          <li key={req.id} className="p-4 space-y-3" data-tour="admin-maintenance-row">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold text-foreground font-mono truncate">{req.vehicleNo}</div>
                <div className="text-xs text-muted-foreground truncate">
                  #{req.serialNo} · {req.date} · By {req.requestedByName || "Not set"}
                </div>
              </div>
              <MaintenanceStatusBadge status={req.status} />
            </div>

            <div className="min-w-0">
              <div className="text-sm font-semibold text-foreground">{req.item}</div>
              {req.defectDescription && <p className="text-sm text-muted-foreground line-clamp-2 mt-0.5">{req.defectDescription}</p>}
              {req.workDoneDescription && <p className="text-xs text-success mt-1 line-clamp-2">Done: {req.workDoneDescription}</p>}
            </div>

            {((req.defectImageUrls?.length ?? 0) > 0 || req.paymentReceiptUrl) && (
              <div className="flex flex-wrap items-center gap-2">
                {req.defectImageUrls?.slice(0, 3).map((url, i) => (
                  <Thumb
                    key={i}
                    url={url}
                    label={`defect photo ${i + 1} for ${req.vehicleNo}`}
                    onOpen={() => onPreview({ url, title: `Defect photo ${i + 1} · ${req.vehicleNo}` })}
                  />
                ))}
                {req.paymentReceiptUrl && (
                  <Button variant="secondary" onClick={() => onPreview({ url: req.paymentReceiptUrl!, title: `Receipt · ${req.vehicleNo}` })}>
                    <Receipt aria-hidden className="w-4 h-4" /> Receipt
                  </Button>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
              <div className="min-w-0">
                <span className="text-base font-semibold tabular-nums text-foreground">{rupees(req.amount)}</span>{" "}
                <span className="text-xs text-muted-foreground">Qty {req.quantity}</span>
              </div>
              <RowActions tour="admin-maintenance-actions" req={req} onApprove={onApprove} onComplete={onComplete} onCancel={onCancel} />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
