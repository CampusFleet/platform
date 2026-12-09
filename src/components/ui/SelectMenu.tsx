"use client";
import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "./cn";
import { useAnchoredPopover } from "./useAnchoredPopover";
export type SelectMenuOption = string | number | { value: string | number; label: string; sublabel?: string; disabled?: boolean };
export interface SelectMenuProps {
  options: SelectMenuOption[];
  value: string | number;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  /** Visible label above the control (linked with aria-labelledby). */
  label?: React.ReactNode;
  /** Accessible name when there is no visible label. */
  "aria-label"?: string;
  "aria-labelledby"?: string;
  size?: "sm" | "md" | "lg";
  id?: string;
  /** Adds a hidden input so the value is sent with a <form>. */
  name?: string;
  className?: string;
  buttonClassName?: string;
  menuClassName?: string;
}
type Opt = { value: string; label: string; sublabel?: string; disabled: boolean };
const norm = (o: SelectMenuOption): Opt =>
  typeof o === "object" ? { value: String(o.value), label: o.label, sublabel: o.sublabel, disabled: Boolean(o.disabled) } : { value: String(o), label: String(o), disabled: false };
const SIZES = {
  sm: "h-9 px-3 text-sm",
  md: "h-11 px-3.5 text-base sm:text-sm",
  lg: "h-12 px-4 text-base sm:text-sm",
} as const;
const PAGE = 10;
const TYPEAHEAD_MS = 600;
/**
 * Single-select dropdown that looks the same on every platform.
 *
 * Accessibility: WAI-ARIA APG "select-only combobox". Focus stays on the button (role=combobox); the
 * highlighted option is announced through aria-activedescendant, so screen readers read it and the Sheet
 * focus trap keeps working.
 * Keys (closed): ↓ ↑ Enter Space Alt+↓ open · Home / End open on first / last · typing opens and jumps.
 * Keys (open): ↓ ↑ PageDown PageUp Home End move · Enter Space Alt+↑ choose · Tab chooses and moves on ·
 * Escape closes · typing jumps to the matching option.
 *
 * Layout: the list is shown in the browser top layer (Popover API) next to the button, so a card or table
 * with overflow-hidden cannot clip it, and it opens upwards when there is no room below (including the
 * mobile bottom nav). See useAnchoredPopover.
 */
export function SelectMenu({
  options,
  value,
  onChange,
  placeholder = "Select an option",
  disabled = false,
  label,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  size = "md",
  id,
  name,
  className,
  buttonClassName,
  menuClassName,
}: SelectMenuProps) {
  const opts = options.map(norm);
  const strValue = String(value ?? "");
  const selectedIndex = opts.findIndex((o) => o.value === strValue);
  const selected = selectedIndex >= 0 ? opts[selectedIndex] : null;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // Show the keyboard focus ring on the highlighted option only while the keyboard is in use.
  const [kbd, setKbd] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const autoId = useId();
  const baseId = id ?? `sel${autoId.replace(/:/g, "")}`;
  const listId = `${baseId}-list`;
  const labelId = `${baseId}-label`;
  const optId = (i: number) => `${baseId}-opt-${i}`;
  const { style, placement, ready } = useAnchoredPopover(open, buttonRef, listRef);
  const enabled = useCallback((i: number) => i >= 0 && i < opts.length && !opts[i].disabled, [opts]);
  /** Next enabled option from `from` in direction `step`, stopping at the ends (APG: no wrap). */
  const step = (from: number, dir: 1 | -1, by = 1) => {
    let target = from;
    let moved = 0;
    for (let i = from + dir; i >= 0 && i < opts.length; i += dir) {
      if (!opts[i].disabled) {
        target = i;
        if (++moved >= by) break;
      }
    }
    return target;
  };
  const first = () => step(-1, 1);
  const last = () => step(opts.length, -1);
  const openAt = (i: number) => {
    if (disabled) return;
    setActive(enabled(i) ? i : first());
    setOpen(true);
  };
  const close = useCallback(() => setOpen(false), []);
  const commit = (i: number) => {
    if (enabled(i) && opts[i].value !== strValue) onChange(opts[i].value);
    setOpen(false);
  };
  // Type-ahead: letters typed within 600 ms form one search; repeating one letter cycles through matches.
  const matchTyped = (key: string, from: number) => {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at > TYPEAHEAD_MS ? key : t.text + key;
    t.at = now;
    const q = t.text.toLowerCase();
    const cycling = q.length > 1 && q.split("").every((c) => c === q[0]);
    const needle = cycling ? q[0] : q;
    const start = cycling || q.length === 1 ? from + 1 : from;
    for (let k = 0; k < opts.length; k++) {
      const i = (start + k + opts.length) % opts.length;
      if (!opts[i].disabled && opts[i].label.toLowerCase().startsWith(needle)) return i;
    }
    return -1;
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const k = e.key;
    setKbd(true);
    if (!open) {
      if (k === "ArrowDown" || k === "ArrowUp" || k === "Enter" || k === " ") {
        e.preventDefault();
        openAt(selectedIndex >= 0 ? selectedIndex : first());
      } else if (k === "Home") {
        e.preventDefault();
        openAt(first());
      } else if (k === "End") {
        e.preventDefault();
        openAt(last());
      } else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && k !== " ") {
        const i = matchTyped(k, selectedIndex);
        if (i >= 0) openAt(i);
      }
      return;
    }
    if (k === "Escape") {
      // Handled here so a surrounding Sheet does not also close.
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (k === "Enter" || k === " " || (k === "ArrowUp" && e.altKey)) {
      e.preventDefault();
      commit(active);
    } else if (k === "Tab") {
      commit(active); // no preventDefault: focus moves on as usual
    } else if (k === "ArrowDown") {
      e.preventDefault();
      setActive((a) => step(a, 1));
    } else if (k === "ArrowUp") {
      e.preventDefault();
      setActive((a) => step(a, -1));
    } else if (k === "PageDown") {
      e.preventDefault();
      setActive((a) => step(a, 1, PAGE));
    } else if (k === "PageUp") {
      e.preventDefault();
      setActive((a) => step(a, -1, PAGE));
    } else if (k === "Home") {
      e.preventDefault();
      setActive(first());
    } else if (k === "End") {
      e.preventDefault();
      setActive(last());
    } else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const i = matchTyped(k, active);
      if (i >= 0) setActive(i);
    }
  };
  // Close on a press anywhere outside the control and its list.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (rootRef.current?.contains(t) || listRef.current?.contains(t)) return;
      close();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open, close]);
  // Keep the highlighted option visible inside the list.
  useEffect(() => {
    if (!open || !ready || active < 0) return;
    const list = listRef.current;
    const el = list?.querySelector<HTMLElement>(`#${CSS.escape(optId(active))}`);
    if (!list || !el) return;
    if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop - 4;
    else if (el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = el.offsetTop + el.offsetHeight - list.clientHeight + 4;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ready, active]);
  // Disabled while open (e.g. a save started): close.
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  const labelledBy = [label ? labelId : null, ariaLabelledBy].filter(Boolean).join(" ") || undefined;
  return (
    <div ref={rootRef} className={cn("relative min-w-0 w-full", className)}>
      {label && (
        <span id={labelId} className="block text-xs font-medium text-foreground mb-1.5">
          {label}
        </span>
      )}
      {name && <input type="hidden" name={name} value={strValue} />}
      <button
        ref={buttonRef}
        id={baseId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && active >= 0 ? optId(active) : undefined}
        aria-label={ariaLabel}
        aria-labelledby={labelledBy}
        disabled={disabled}
        onClick={() => {
          setKbd(false);
          if (open) close();
          else openAt(selectedIndex >= 0 ? selectedIndex : first());
        }}
        onKeyDown={onKeyDown}
        className={cn(
          "w-full min-w-0 flex items-center justify-between gap-2 text-left rounded-xl border bg-card text-foreground transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          disabled ? "opacity-60 cursor-not-allowed bg-subtle border-input" : "cursor-pointer border-input hover:border-primary/60",
          open && "border-primary ring-2 ring-ring/30",
          SIZES[size],
          buttonClassName
        )}
      >
        <span className={cn("min-w-0 truncate", selected ? "font-medium text-foreground" : "text-muted-foreground")}>{selected ? selected.label : placeholder}</span>
        <ChevronDown aria-hidden className={cn("w-4 h-4 shrink-0 text-muted-foreground transition-transform duration-150", open && "rotate-180")} />
      </button>
      {open && (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-labelledby={labelledBy}
          aria-label={labelledBy ? undefined : ariaLabel}
          tabIndex={-1}
          data-placement={placement}
          // Keep focus on the combobox while the list is pressed or scrolled.
          onMouseDown={(e) => e.preventDefault()}
          style={style}
          className={cn(
            "z-[55] overflow-y-auto overscroll-contain p-1 rounded-xl border border-border bg-card text-foreground shadow-lg",
            "motion-safe:animate-in motion-safe:fade-in motion-safe:duration-100",
            placement === "top" ? "motion-safe:slide-in-from-bottom-1" : "motion-safe:slide-in-from-top-1",
            menuClassName
          )}
        >
          {opts.length === 0 ? (
            <div className="px-3 py-3 text-sm text-muted-foreground">No options available</div>
          ) : (
            opts.map((o, i) => {
              const isSelected = o.value === strValue;
              const isActive = i === active;
              return (
                <div
                  key={`${o.value}-${i}`}
                  id={optId(i)}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={o.disabled || undefined}
                  onPointerMove={() => {
                    setKbd(false);
                    if (!o.disabled && active !== i) setActive(i);
                  }}
                  onClick={() => !o.disabled && commit(i)}
                  className={cn(
                    "min-h-11 px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-sm select-none",
                    o.disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer",
                    isActive && !o.disabled && "bg-subtle",
                    isActive && kbd && "ring-2 ring-inset ring-ring",
                    isSelected && "text-primary font-semibold"
                  )}
                >
                  <span className="min-w-0 flex flex-col">
                    <span className="truncate">{o.label}</span>
                    {o.sublabel && <span className="truncate text-xs font-normal text-muted-foreground mt-0.5">{o.sublabel}</span>}
                  </span>
                  {isSelected && <Check aria-hidden className="w-4 h-4 shrink-0 text-primary" />}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
