"use client";

import React, { createContext, useCallback, useContext, useRef, useState } from "react";
import { CheckCircle2, Info, X, XCircle } from "lucide-react";
import { cn } from "./cn";
import { Button } from "./Button";
import { Sheet } from "./Sheet";

/**
 * App-wide feedback (design.md section 8): `useToast()` for results, `useConfirm()` for destructive
 * actions. Replaces window.alert / window.confirm, which block the page, can't be styled and are
 * suppressed in installed PWAs on some phones.
 */

type ToastTone = "success" | "error" | "info";
interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
  action?: { label: string; onClick: () => void };
}
interface ConfirmOptions {
  title: string;
  message?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button for deletes, refunds, cancellations. */
  destructive?: boolean;
}

interface FeedbackApi {
  toast: (message: string, opts?: { tone?: ToastTone; action?: ToastItem["action"]; durationMs?: number }) => void;
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
}

const Ctx = createContext<FeedbackApi | null>(null);

const TONE = {
  success: { Icon: CheckCircle2, fg: "text-success" },
  error: { Icon: XCircle, fg: "text-danger" },
  info: { Icon: Info, fg: "text-info" },
} as const;

export function FeedbackProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [dialog, setDialog] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  const seq = useRef(0);

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const toast = useCallback<FeedbackApi["toast"]>(
    (message, opts = {}) => {
      const id = ++seq.current;
      const tone = opts.tone ?? "success";
      setToasts((t) => [...t.slice(-2), { id, tone, message, action: opts.action }]);
      // Errors stay longer; a toast with an action (Undo) gives people time to use it.
      const ms = opts.durationMs ?? (tone === "error" || opts.action ? 8000 : 4000);
      window.setTimeout(() => dismiss(id), ms);
    },
    [dismiss]
  );

  const confirm = useCallback<FeedbackApi["confirm"]>((opts) => new Promise<boolean>((resolve) => setDialog({ ...opts, resolve })), []);

  const close = (value: boolean) => {
    dialog?.resolve(value);
    setDialog(null);
  };

  return (
    <Ctx.Provider value={{ toast, confirm }}>
      {children}

      {/* Toasts: above the bottom nav on phones, bottom-right on desktop. Polite live region. */}
      <div
        aria-live="polite"
        className="fixed z-[60] inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] sm:bottom-6 sm:left-auto sm:right-6 sm:w-96 flex flex-col gap-2 pointer-events-none"
      >
        {toasts.map((t) => {
          const { Icon, fg } = TONE[t.tone];
          return (
            <div
              key={t.id}
              role={t.tone === "error" ? "alert" : "status"}
              className="pointer-events-auto flex items-start gap-3 rounded-xl border border-border bg-card shadow-lg p-3 animate-in fade-in slide-in-from-bottom-2 duration-200"
            >
              <Icon aria-hidden className={cn("w-5 h-5 shrink-0 mt-0.5", fg)} />
              <p className="min-w-0 flex-1 text-sm text-foreground">{t.message}</p>
              {t.action && (
                <button
                  type="button"
                  onClick={() => {
                    t.action!.onClick();
                    dismiss(t.id);
                  }}
                  className="shrink-0 h-8 px-2 rounded-lg text-sm font-semibold text-primary hover:bg-subtle"
                >
                  {t.action.label}
                </button>
              )}
              <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="shrink-0 -m-1 w-8 h-8 rounded-lg inline-flex items-center justify-center text-muted-foreground hover:bg-subtle">
                <X aria-hidden className="w-4 h-4" />
              </button>
            </div>
          );
        })}
      </div>

      <Sheet
        open={dialog != null}
        onClose={() => close(false)}
        title={dialog?.title}
        role="alertdialog"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => close(false)}>
              {dialog?.cancelLabel ?? "Cancel"}
            </Button>
            <Button variant={dialog?.destructive ? "danger" : "primary"} onClick={() => close(true)} autoFocus>
              {dialog?.confirmLabel ?? "Confirm"}
            </Button>
          </div>
        }
      >
        {dialog?.message && <div className="text-sm text-muted-foreground">{dialog.message}</div>}
      </Sheet>
    </Ctx.Provider>
  );
}

function useFeedback(): FeedbackApi {
  const ctx = useContext(Ctx);
  // Outside the provider (tests, isolated renders) fall back to the browser so nothing silently breaks.
  return (
    ctx ?? {
      toast: (m) => console.info("[toast]", m),
      confirm: async (o) => window.confirm([o.title, typeof o.message === "string" ? o.message : ""].filter(Boolean).join("\n\n")),
    }
  );
}

export const useToast = () => useFeedback().toast;
export const useConfirm = () => useFeedback().confirm;

