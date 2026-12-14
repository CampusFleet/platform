"use client";

import React from "react";
import { Building2, CheckCircle2, CreditCard, Eye, EyeOff, Printer, Smartphone } from "lucide-react";
import { Alert, Badge, Button, Field, Input, Select, Sheet, cn } from "@/components/ui";
import type { PayoutTransaction, StaffPayrollRecord } from "../StaffSalaryManagementView";
import { freqLabel, inr, payoutDestination, roleLabel } from "./shared";

type Freq = "DAILY" | "WEEKLY" | "MONTHLY";

function Footer({ onCancel, children }: { onCancel: () => void; children: React.ReactNode }) {
  return (
    <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
      <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      {children}
    </div>
  );
}

export function EditSalarySheet({
  staff,
  form,
  setForm,
  onClose,
  onSave,
  onOpenPayout,
}: {
  staff: StaffPayrollRecord | null;
  form: { baseSalary: number; paymentFrequency: Freq };
  setForm: (f: { baseSalary: number; paymentFrequency: Freq }) => void;
  onClose: () => void;
  onSave: () => void;
  onOpenPayout: (s: StaffPayrollRecord) => void;
}) {
  return (
    <Sheet
      open={!!staff}
      onClose={onClose}
      title={staff ? `Edit pay: ${staff.fullName}` : "Edit pay"}
      footer={
        <Footer onCancel={onClose}>
          <Button onClick={onSave}>Save pay</Button>
        </Footer>
      }
    >
      {staff && (
        <div className="space-y-4">
          <Field label="Base salary (₹)">
            <Input
              type="number"
              inputMode="numeric"
              value={form.baseSalary}
              onChange={(e) => setForm({ ...form, baseSalary: Number(e.target.value) })}
              className="tabular-nums"
            />
          </Field>
          <Field label="Pay cycle">
            <Select value={form.paymentFrequency} onChange={(e) => setForm({ ...form, paymentFrequency: e.target.value as Freq })}>
              <option value="MONTHLY">Monthly (bank transfer)</option>
              <option value="WEEKLY">Weekly (Fridays)</option>
              <option value="DAILY">Daily (end of shift)</option>
            </Select>
          </Field>
          <div className="p-3 rounded-xl bg-subtle flex items-center justify-between gap-2 text-sm">
            <span className="text-muted-foreground inline-flex items-center gap-2">
              <CreditCard aria-hidden className="w-4 h-4" />
              Bank or UPI details
            </span>
            <Button size="sm" variant="ghost" className="text-primary h-11 sm:h-9" onClick={() => onOpenPayout(staff)}>
              Edit payout details
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

export interface PayoutFormState {
  payoutMethod: "BANK_ACCOUNT" | "UPI";
  accountHolderName: string;
  bankName: string;
  bankIfsc: string;
  bankAccount: string;
  confirmBankAccount: string;
  upiId: string;
}

const TOP_BANKS = ["State Bank of India", "HDFC Bank", "ICICI Bank", "Punjab National Bank", "Bank of Baroda", "Axis Bank"];
const UPI_HANDLES = ["@oksbi", "@okhdfcbank", "@paytm", "@ybl", "@axl"];

export function PayoutDetailsSheet({
  staff,
  form,
  setForm,
  showAccountNumbers,
  setShowAccountNumbers,
  isSaving,
  onClose,
  onSubmit,
}: {
  staff: StaffPayrollRecord | null;
  form: PayoutFormState;
  setForm: (f: PayoutFormState) => void;
  showAccountNumbers: boolean;
  setShowAccountNumbers: (v: boolean) => void;
  isSaving: boolean;
  onClose: () => void;
  onSubmit: (e?: React.FormEvent) => void;
}) {
  const ifscValid = /^[A-Z]{4}0[A-Z0-9]{6}$/.test(form.bankIfsc.trim().toUpperCase());
  const accountsMatch = form.bankAccount === form.confirmBankAccount;
  return (
    <Sheet
      open={!!staff}
      onClose={onClose}
      title="Payout details"
      className="sm:max-w-lg"
      footer={
        <Footer onCancel={onClose}>
          <Button type="submit" form="payout-details-form" loading={isSaving}>Save payout details</Button>
        </Footer>
      }
    >
      {staff && (
        <form id="payout-details-form" onSubmit={onSubmit} className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Where salary for <span className="font-medium text-foreground">{staff.fullName}</span> ({staff.employeeCode}) is sent.
            Account numbers and UPI IDs are stored encrypted; only the last digits are shown.
          </p>

          <div className="p-3 rounded-xl bg-subtle text-sm space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">On file now</span>
              {staff.isVerified ? (
                <Badge tone="green"><CheckCircle2 aria-hidden className="w-3 h-3" />Verified</Badge>
              ) : staff.isPayoutConfigured ? (
                <Badge>Not verified</Badge>
              ) : (
                <Badge tone="amber">Not set</Badge>
              )}
            </div>
            <p className="font-mono text-foreground break-all">{staff.isPayoutConfigured ? payoutDestination(staff, true) : "Nothing on file"}</p>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-foreground">Payout method</legend>
            <div className="grid grid-cols-2 gap-2" role="radiogroup">
              {[
                { value: "BANK_ACCOUNT" as const, label: "Bank transfer", hint: "IMPS / NEFT", Icon: Building2 },
                { value: "UPI" as const, label: "UPI", hint: "Google Pay, PhonePe, Paytm", Icon: Smartphone },
              ].map(({ value, label, hint, Icon }) => {
                const selected = form.payoutMethod === value;
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setForm({ ...form, payoutMethod: value })}
                    className={cn(
                      "min-h-11 p-3 rounded-xl border text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected ? "border-primary bg-brand-50 dark:bg-brand-950/40" : "border-border bg-card hover:bg-subtle"
                    )}
                  >
                    <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <Icon aria-hidden className="w-4 h-4" />
                      {label}
                    </span>
                    <span className="block text-xs text-muted-foreground mt-0.5">{hint}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <Field label="Account holder name" required hint="Must match the bank's records or the transfer is rejected.">
            <Input
              type="text"
              required
              autoComplete="name"
              value={form.accountHolderName}
              onChange={(e) => setForm({ ...form, accountHolderName: e.target.value })}
              placeholder="Name as in the bank passbook"
            />
          </Field>

          {form.payoutMethod === "BANK_ACCOUNT" ? (
            <div className="space-y-4">
              <div className="space-y-2">
                <Field label="Bank name" required>
                  <Input
                    type="text"
                    required
                    autoComplete="off"
                    value={form.bankName}
                    onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                    placeholder="State Bank of India, HDFC Bank"
                  />
                </Field>
                <div className="flex items-center gap-2 flex-wrap" aria-label="Common banks">
                  {TOP_BANKS.map((bank) => (
                    <Button
                      key={bank}
                      size="sm"
                      variant={form.bankName === bank ? "primary" : "secondary"}
                      aria-pressed={form.bankName === bank}
                      onClick={() => setForm({ ...form, bankName: bank })}
                    >
                      {bank.replace("Bank of ", "").replace(" Bank", "")}
                    </Button>
                  ))}
                </div>
              </div>

              <Field
                label="IFSC code"
                required
                error={form.bankIfsc && !ifscValid ? "11 characters, for example SBIN0000726." : undefined}
                hint={form.bankIfsc && ifscValid ? "Looks valid." : undefined}
              >
                <Input
                  type="text"
                  required
                  maxLength={11}
                  autoComplete="off"
                  autoCapitalize="characters"
                  value={form.bankIfsc}
                  onChange={(e) => setForm({ ...form, bankIfsc: e.target.value.toUpperCase() })}
                  placeholder="SBIN0000726"
                  className="font-mono uppercase"
                />
              </Field>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Account number" required>
                  <Input
                    type={showAccountNumbers ? "text" : "password"}
                    required
                    inputMode="numeric"
                    autoComplete="off"
                    value={form.bankAccount}
                    onChange={(e) => setForm({ ...form, bankAccount: e.target.value.replace(/\s+/g, "") })}
                    placeholder="Full account number"
                    className="font-mono"
                  />
                </Field>
                <Field
                  label="Confirm account number"
                  required
                  error={form.confirmBankAccount && !accountsMatch ? "Does not match." : undefined}
                  hint={form.confirmBankAccount && accountsMatch ? "Matches." : undefined}
                >
                  <Input
                    type={showAccountNumbers ? "text" : "password"}
                    required
                    inputMode="numeric"
                    autoComplete="off"
                    value={form.confirmBankAccount}
                    onChange={(e) => setForm({ ...form, confirmBankAccount: e.target.value.replace(/\s+/g, "") })}
                    placeholder="Type it again"
                    className="font-mono"
                  />
                </Field>
              </div>
              <Button size="sm" variant="ghost" className="h-11 sm:h-9" aria-pressed={showAccountNumbers} onClick={() => setShowAccountNumbers(!showAccountNumbers)}>
                {showAccountNumbers ? <EyeOff aria-hidden className="w-4 h-4" /> : <Eye aria-hidden className="w-4 h-4" />}
                {showAccountNumbers ? "Hide numbers" : "Show numbers"}
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <Field label="UPI ID" required>
                <Input
                  type="text"
                  required
                  inputMode="email"
                  autoComplete="off"
                  autoCapitalize="none"
                  value={form.upiId}
                  onChange={(e) => setForm({ ...form, upiId: e.target.value.toLowerCase().trim() })}
                  placeholder="driver@oksbi or 9876543210@paytm"
                  className="font-mono"
                />
              </Field>
              <div className="flex items-center gap-2 flex-wrap" aria-label="Common UPI handles">
                {UPI_HANDLES.map((handle) => (
                  <Button
                    key={handle}
                    size="sm"
                    variant="secondary"
                    className="font-mono"
                    onClick={() => {
                      const prefix = form.upiId.split("@")[0] || "staff";
                      setForm({ ...form, upiId: `${prefix}${handle}` });
                    }}
                  >
                    {handle}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </form>
      )}
    </Sheet>
  );
}

export function BonusSheet({
  open,
  title,
  amountLabel,
  form,
  setForm,
  submitLabel,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  amountLabel: string;
  form: { amount: number; reason: string };
  setForm: (f: { amount: number; reason: string }) => void;
  submitLabel: string;
  onClose: () => void;
  onSubmit: () => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <Footer onCancel={onClose}>
          <Button variant="success" onClick={onSubmit} disabled={!(form.amount > 0) || !form.reason.trim()}>
            {submitLabel}
          </Button>
        </Footer>
      }
    >
      <div className="space-y-4">
        <Field label={amountLabel}>
          <Input
            type="number"
            inputMode="numeric"
            value={form.amount}
            onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
            className="tabular-nums"
          />
        </Field>
        <Field label="Reason">
          <Input
            type="text"
            autoComplete="off"
            value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
            placeholder="Festival bonus, mountain route, no delays"
          />
        </Field>
        <p className="text-xs text-muted-foreground">The bonus is added to the next payout.</p>
      </div>
    </Sheet>
  );
}

export function PayslipSheet({
  data,
  onClose,
}: {
  data: { staff: StaffPayrollRecord; transaction?: PayoutTransaction } | null;
  onClose: () => void;
}) {
  const staff = data?.staff;
  const tx = data?.transaction;
  // A past payout shows what was paid then; without one, today's pay.
  const pay = staff
    ? tx
      ? { freq: tx.payment_frequency, base: Number(tx.base_amount) || 0, bonus: Number(tx.bonus_amount) || 0, bonusReason: tx.bonus_reason ?? null, net: Number(tx.net_amount) || 0, method: tx.payout_method }
      : { freq: staff.paymentFrequency, base: staff.baseSalary, bonus: staff.activeBonusAmount, bonusReason: staff.activeBonusReason ?? null, net: staff.netPayable, method: staff.payoutMethod }
    : null;
  return (
    <Sheet
      open={!!data}
      onClose={onClose}
      title="Payslip"
      className="sm:max-w-lg"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button onClick={() => window.print()}>
            <Printer aria-hidden className="w-4 h-4" />
            Print payslip
          </Button>
        </div>
      }
    >
      {staff && (
        <div className="space-y-5">
          <div>
            <p className="text-base font-semibold text-foreground">Transport department</p>
            <p className="text-xs text-muted-foreground">Salary advice{tx?.cycle_period ? ` · ${tx.cycle_period}` : " · current pay"}</p>
          </div>

          <dl className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-subtle text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Name</dt>
              <dd className="font-semibold">{staff.fullName}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Employee code</dt>
              <dd className="font-mono">{staff.employeeCode}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Role</dt>
              <dd>{roleLabel(staff.role)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Paid by</dt>
              <dd>{pay!.method === "UPI" ? "UPI" : "Bank transfer (IMPS)"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Pay cycle</dt>
              <dd>{freqLabel(pay!.freq as any)}</dd>
            </div>
          </dl>

          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-2 py-1.5 border-b border-border">
              <dt className="text-muted-foreground">Base pay</dt>
              <dd className="font-semibold tabular-nums">{inr(pay!.base)}</dd>
            </div>
            {pay!.bonus > 0 && (
              <div className="flex justify-between gap-2 py-1.5 border-b border-border text-success">
                <dt>Bonus{pay!.bonusReason ? ` (${pay!.bonusReason})` : ""}</dt>
                <dd className="font-semibold tabular-nums">+{inr(pay!.bonus)}</dd>
              </div>
            )}
            <div className="flex justify-between gap-2 py-1.5 border-b border-border">
              <dt className="text-muted-foreground">Deductions (PF, TDS)</dt>
              <dd className="text-muted-foreground">{tx?.deductions != null ? inr(tx.deductions) : "Not recorded"}</dd>
            </div>
            <div className="flex justify-between gap-2 pt-1 text-base">
              <dt className="font-semibold">Net amount</dt>
              <dd className="font-bold tabular-nums text-primary">{inr(pay!.net)}</dd>
            </div>
          </dl>

          {tx ? (
            <dl className="p-3 rounded-xl bg-success-soft border border-success/30 text-sm space-y-1">
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Payout reference</dt>
                <dd className="font-mono text-foreground">{tx.payout_ref}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">UTR / payout ID</dt>
                <dd className="font-mono text-foreground">{tx.gateway_payout_id || "Not set"}</dd>
              </div>
            </dl>
          ) : (
            <Alert tone="info">No payout selected. This shows current pay, not a completed transfer.</Alert>
          )}
        </div>
      )}
    </Sheet>
  );
}
