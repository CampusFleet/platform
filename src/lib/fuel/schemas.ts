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

// ── Fuel bills, pumps, budget (docs/FUEL_BILLS.md) ───────────────────────────
const lat = z.number().finite().min(-90).max(90);
const lng = z.number().finite().min(-180).max(180);
export const FuelBillContextQuery = z.object({ busId: z.coerce.number().int().positive() });
/** POST /api/fuel/bills. Location fields are optional here so a missing fix answers LOCATION_NEEDED. */
export const FuelBillInput = z.object({
  busId: z.number().int().positive(),
  /** Base64 JPEG (optionally a data URL), ≤ 2 MB decoded. */
  image: z.string().min(16).max(3_000_000),
  capturedAt: z.string().datetime({ offset: true }),
  latitude: lat.nullable().optional(),
  longitude: lng.nullable().optional(),
  accuracyM: z.number().finite().min(0).max(100_000).nullable().optional(),
  mocked: z.boolean().optional(),
  source: z.enum(["app", "web"]),
  litres: z.number().finite().positive().max(5000),
  amountRupees: money,
  odometerKm: z.number().finite().min(0).max(10_000_000).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});
export type FuelBillInput = z.infer<typeof FuelBillInput>;
const flagParam = z
  .enum(["1", "0", "true", "false"])
  .optional()
  .transform((v) => v === "1" || v === "true");
export const FuelBillsQuery = z.object({
  busId: z.coerce.number().int().positive().optional(),
  from: day.optional(),
  to: day.optional(),
  flagged: flagParam,
  campusId: z.string().min(1).max(80).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(300),
});
export type FuelBillsQuery = z.infer<typeof FuelBillsQuery>;
export const FuelBillsCsvQuery = z.object({ from: day.optional(), to: day.optional(), campusId: z.string().min(1).max(80).optional() });
export const FuelBillPatch = z
  .object({ reviewed: z.boolean().optional(), note: z.string().trim().max(500).nullable().optional() })
  .refine((v) => v.reviewed !== undefined || v.note !== undefined, { message: "Nothing to change." });
export type FuelBillPatch = z.infer<typeof FuelBillPatch>;
export const FuelPumpInput = z.object({
  /** Present = edit that pump. */
  id: z.string().uuid().optional(),
  campusId: z.string().min(1).max(80).optional(),
  name: z.string().trim().min(1, "Enter the pump name.").max(120),
  latitude: lat,
  longitude: lng,
  radiusM: z.number().int().min(25).max(2000).default(150),
});
export type FuelPumpInput = z.infer<typeof FuelPumpInput>;
export const FuelPumpDelete = z.object({ id: z.string().uuid() });
export const FuelPumpsQuery = z.object({ campusId: z.string().min(1).max(80).optional() });
export const FuelExpensesQuery = FuelSummaryQuery;
export const FuelBudgetInput = z.object({
  campusId: z.string().min(1).max(80).optional(),
  /** Rupees per month; null clears the budget. */
  budgetRupees: z.number().finite().positive().max(1_000_000_000).nullable(),
});
export type FuelBudgetInput = z.infer<typeof FuelBudgetInput>;
