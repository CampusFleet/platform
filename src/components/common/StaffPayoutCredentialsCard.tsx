"use client";

import React, { useState, useEffect } from "react";
import { Banknote, Building2, Lock, ShieldCheck, Smartphone } from "lucide-react";
import { UserRole } from "@/lib/types";
import { Badge, Button, Card, CardHeader, Field, Input, Segmented, Skeleton, Stat, useToast } from "@/components/ui";

interface StaffPayoutCredentialsCardProps {
  currentUser: any;
  userRole: UserRole;
}

const STAFF_ROLES = ["driver", "conductor", "transport_manager", "transport_admin", "admin"];

/** Salary payout details for staff (bank account or UPI). Students and teachers see nothing. */
export function StaffPayoutCredentialsCard({ currentUser, userRole }: StaffPayoutCredentialsCardProps) {
  // Role check happens before any hook runs (the hooks live in PayoutCard).
  if (!STAFF_ROLES.includes(userRole)) return null;
  return <PayoutCard currentUser={currentUser} />;
}

function payoutTone(status: string | null | undefined): "green" | "red" | "amber" {
  const s = String(status || "").toUpperCase();
  if (["PAID", "SUCCESS", "PROCESSED", "COMPLETED"].includes(s)) return "green";
  if (["FAILED", "REVERSED", "REJECTED", "CANCELLED"].includes(s)) return "red";
  return "amber";
}

function PayoutCard({ currentUser }: { currentUser: any }) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [profile, setProfile] = useState<any>(null);
  const [payouts, setPayouts] = useState<any[]>([]);
  const [isEditing, setIsEditing] = useState(false);

  // Form State
  const [payoutMethod, setPayoutMethod] = useState<"BANK_ACCOUNT" | "UPI">("BANK_ACCOUNT");
  const [accountHolderName, setAccountHolderName] = useState("");
  const [bankName, setBankName] = useState("State Bank of India");
  const [bankIfsc, setBankIfsc] = useState("");
  const [bankAccount, setBankAccount] = useState("");
  const [confirmBankAccount, setConfirmBankAccount] = useState("");
  const [upiId, setUpiId] = useState("");

  const staffId = currentUser?.staffId || currentUser?.id || "";

  const fetchProfile = async () => {
    if (!staffId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/staff/salary/profile?staffId=${encodeURIComponent(staffId)}&userId=${encodeURIComponent(currentUser?.id || "")}`);
      const data = await res.json();
      if (data.success && data.profile) {
        setProfile(data.profile);
        setPayouts(data.payouts || []);
        setPayoutMethod(data.profile.payoutMethod || "BANK_ACCOUNT");
        setAccountHolderName(data.profile.accountHolderName || data.profile.fullName || currentUser?.fullName || "");
        setBankName(data.profile.bankName || "State Bank of India");
        setBankIfsc(data.profile.bankIfsc || "");
      }
    } catch (err) {
      console.error("Failed to load staff payout credentials:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchProfile();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staffId]);

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();

    if (payoutMethod === "BANK_ACCOUNT") {
      if (!bankAccount || bankAccount.length < 8) {
        toast("Enter a valid bank account number (at least 8 digits).", { tone: "error" });
        return;
      }
      if (bankAccount !== confirmBankAccount) {
        toast("The account numbers don't match.", { tone: "error" });
        return;
      }
      if (!bankIfsc || bankIfsc.length !== 11) {
        toast("Enter a valid 11-character IFSC code (e.g. SBIN0000726).", { tone: "error" });
        return;
      }
    } else {
      if (!upiId || !upiId.includes("@")) {
        toast("Enter a valid UPI ID (e.g. yourname@okhdfcbank).", { tone: "error" });
        return;
      }
    }

    setSaving(true);
    try {
      const res = await fetch("/api/staff/salary/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffId: profile?.staffId || staffId,
          userId: currentUser?.id,
          payoutMethod,
          accountHolderName: accountHolderName.trim() || currentUser?.fullName,
          bankName: bankName.trim(),
          bankIfsc: bankIfsc.trim().toUpperCase(),
          bankAccount: bankAccount.trim(),
          upiId: upiId.trim().toLowerCase(),
        }),
      });

      const data = await res.json();
      if (data.success) {
        toast(data.message || "Payout details saved.", { tone: "success" });
        setIsEditing(false);
        setBankAccount("");
        setConfirmBankAccount("");
        setUpiId("");
        fetchProfile();
      } else {
        toast(data.error || "Failed to update payout credentials.", { tone: "error" });
      }
    } catch (err: any) {
      toast("Error: " + err.message, { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  const hasTarget = profile?.payoutMethod === "UPI" ? Boolean(profile?.upiIdMasked) : Boolean(profile?.bankAccountMasked);

  return (
    <Card>
      <CardHeader
        title="Salary payouts"
        subtitle="Your bank account or UPI ID for salary and bonuses."
        icon={<Banknote className="w-5 h-5" />}
        action={
          <Button variant="secondary" onClick={() => setIsEditing(!isEditing)}>
            {isEditing ? "Cancel" : "Update"}
          </Button>
        }
      />

      <div className="space-y-5">
        {loading && !profile ? (
          <div aria-busy="true" aria-label="Loading salary details" className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Skeleton className="h-20" />
            <Skeleton className="h-20" />
            <Skeleton className="h-20" />
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Stat
              label="Base pay"
              value={profile?.baseSalary ? `₹${Number(profile.baseSalary).toLocaleString("en-IN")}` : "Not set"}
            />
            <Stat
              label="Pay schedule"
              value={<span className="capitalize">{profile?.paymentFrequency ? String(profile.paymentFrequency).toLowerCase() : "Not set"}</span>}
            />
            <Stat
              label="Bonus"
              value={profile?.activeBonusAmount > 0 ? `+₹${profile.activeBonusAmount.toLocaleString("en-IN")}` : "None"}
              hint={profile?.activeBonusAmount > 0 ? profile?.activeBonusReason || undefined : undefined}
            />
          </div>
        )}

        {!isEditing && (
          <div className="p-4 rounded-xl bg-subtle space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">Paid to</span>
              {hasTarget ? (
                <Badge tone="green">
                  <ShieldCheck aria-hidden className="w-3.5 h-3.5" /> Saved
                </Badge>
              ) : (
                <Badge>Not set</Badge>
              )}
            </div>

            {hasTarget ? (
              <div className="flex items-center gap-3 min-w-0">
                <span aria-hidden className="w-10 h-10 shrink-0 rounded-xl bg-card border border-border text-muted-foreground flex items-center justify-center">
                  {profile?.payoutMethod === "UPI" ? <Smartphone className="w-5 h-5" /> : <Building2 className="w-5 h-5" />}
                </span>
                <div className="min-w-0">
                  {profile?.payoutMethod === "UPI" ? (
                    <>
                      <p className="font-mono text-sm font-semibold text-foreground truncate">{profile.upiIdMasked}</p>
                      <p className="text-xs text-muted-foreground truncate">UPI · {profile?.accountHolderName || "Name not set"}</p>
                    </>
                  ) : (
                    <>
                      <p className="font-mono text-sm font-semibold text-foreground truncate">
                        {profile?.bankName || "Bank not set"}: {profile.bankAccountMasked}
                      </p>
                      <p className="text-xs text-muted-foreground truncate">
                        IFSC {profile?.bankIfsc || "not set"} · {profile?.accountHolderName || "Name not set"}
                      </p>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Add a bank account or UPI ID so your salary can be paid.</p>
            )}

            <p className="text-xs text-muted-foreground flex items-center gap-1.5">
              <Lock aria-hidden className="w-3.5 h-3.5" /> Stored encrypted. Only the last digits are shown.
            </p>
          </div>
        )}

        {isEditing && (
          <form onSubmit={handleSaveCredentials} className="space-y-4 p-4 rounded-xl border border-border">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-foreground">Payout method</p>
              <Segmented<"BANK_ACCOUNT" | "UPI">
                label="Payout method"
                value={payoutMethod}
                onChange={setPayoutMethod}
                options={[
                  { value: "BANK_ACCOUNT", label: "Bank account (IMPS/NEFT)" },
                  { value: "UPI", label: "UPI (instant)" },
                ]}
              />
            </div>

            <Field label="Account holder name (as in bank records)" required>
              <Input type="text" required autoComplete="name" value={accountHolderName} onChange={(e) => setAccountHolderName(e.target.value)} />
            </Field>

            {payoutMethod === "BANK_ACCOUNT" ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Bank name" required>
                  <Input type="text" required autoComplete="off" value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="e.g. HDFC Bank" />
                </Field>
                <Field label="IFSC code" required hint="11 characters, e.g. SBIN0000726">
                  <Input
                    type="text"
                    required
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    value={bankIfsc}
                    onChange={(e) => setBankIfsc(e.target.value.toUpperCase())}
                    maxLength={11}
                    className="font-mono uppercase"
                  />
                </Field>
                <Field label="Account number" required>
                  <Input
                    type="password"
                    required
                    autoComplete="off"
                    inputMode="numeric"
                    value={bankAccount}
                    onChange={(e) => setBankAccount(e.target.value)}
                    className="font-mono"
                  />
                </Field>
                <Field
                  label="Confirm account number"
                  required
                  error={confirmBankAccount && bankAccount !== confirmBankAccount ? "Doesn't match the account number" : null}
                >
                  <Input
                    type="text"
                    required
                    autoComplete="off"
                    inputMode="numeric"
                    value={confirmBankAccount}
                    onChange={(e) => setConfirmBankAccount(e.target.value)}
                    className="font-mono"
                  />
                </Field>
              </div>
            ) : (
              <Field label="UPI ID" required hint="e.g. 9876543210@paytm">
                <Input
                  type="text"
                  required
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  className="font-mono"
                />
              </Field>
            )}

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
              <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                <Lock aria-hidden className="w-3.5 h-3.5" /> Stored encrypted.
              </p>
              <div className="flex flex-col-reverse sm:flex-row gap-2">
                <Button variant="secondary" onClick={() => setIsEditing(false)}>
                  Cancel
                </Button>
                <Button type="submit" loading={saving}>
                  {saving ? "Saving…" : "Save payout details"}
                </Button>
              </div>
            </div>
          </form>
        )}

        {payouts.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-foreground">Recent payouts</h3>
            <ul className="divide-y divide-border rounded-xl border border-border">
              {payouts.map((tx: any) => (
                <li key={tx.id} className="p-3 flex items-start justify-between gap-3 min-w-0">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="font-mono text-sm font-semibold text-foreground truncate">{tx.payout_ref}</span>
                      <Badge tone={payoutTone(tx.status)}>{tx.status}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground truncate">
                      {tx.cycle_period} · {tx.recipient_masked}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-bold tabular-nums text-foreground">₹{Number(tx.net_amount).toLocaleString("en-IN")}</p>
                    <p className="text-xs text-muted-foreground">{tx.paid_at ? new Date(tx.paid_at).toLocaleDateString() : "Processed"}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Card>
  );
}
