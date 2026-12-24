/** Request bodies and query strings of /api/transport-admin/fuel/* (zod, client-safe). */
import { z } from "zod";
import { FUEL_TYPES } from "./cost";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");
const money = z.number().finite().positive().max(10_000_000);

export const FuelPriceInput = z.object({
  campusId: z.string().min(1).max(80),
  fuelType: z.enum(FUEL_TYPES),
  /** Rupees per litre (two decimals at most). */
  pricePerLitreRupees: z.number().finite().positive().max(10_000),
  effectiveFrom: day,
});
export type FuelPriceInput = z.infer<typeof FuelPriceInput>;

export const FuelEventsQuery = z.object({
  busId: z.coerce.number().int().positive().optional(),
  from: day.optional(),
  to: day.optional(),
  kind: z.enum(["REFUEL", "DROP"]).optional(),
  unreviewed: z
    .enum(["1", "0", "true", "false"])
    .optional()
    .transform((v) => v === "1" || v === "true"),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type FuelEventsQuery = z.infer<typeof FuelEventsQuery>;

export const FuelEventPatch = z
  .object({
    /** Bill amount in rupees; null clears it (cost goes back to litres × price). */
    billRupees: money.nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
    reviewed: z.boolean().optional(),
  })
  .refine((v) => v.billRupees !== undefined || v.note !== undefined || v.reviewed !== undefined, { message: "Nothing to change." });
export type FuelEventPatch = z.infer<typeof FuelEventPatch>;

export const FuelReceiptInput = z.object({
  /** Base64 JPEG (optionally a data URL). */
  image: z.string().min(16).max(3_000_000),
});

export const FuelBusInput = z
  .object({
    fuelType: z.enum(FUEL_TYPES).nullable().optional(),
    tankCapacityL: z.number().finite().positive().max(2000).nullable().optional(),
    expectedKmpl: z.number().finite().positive().max(100).nullable().optional(),
  })
  .refine((v) => v.fuelType !== undefined || v.tankCapacityL !== undefined || v.expectedKmpl !== undefined, { message: "Nothing to change." });
export type FuelBusInput = z.infer<typeof FuelBusInput>;

export const FuelSummaryQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM.").optional(),
  campusId: z.string().min(1).max(80).optional(),
});

export const FuelDailyQuery = z.object({ day: day.optional() });

/** Rupees (≤ 2 decimals) → paise. */
export const toPaise = (rupees: number) => Math.round(rupees * 100);
