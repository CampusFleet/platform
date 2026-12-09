"use client";

import { useState, useRef, useEffect, useCallback, useId } from "react";
import type React from "react";
import { Search, Check, ChevronDown, X, User } from "lucide-react";
import { cn } from "./cn";
import { useAnchoredPopover } from "./useAnchoredPopover";

export interface DropdownOption {
  value: string;
  label: string;
  sublabel?: string;
  avatar?: string;
}

interface SearchableDropdownProps {
  options: DropdownOption[];
  value: string;
  onChange: (value: string, option?: DropdownOption) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  label?: string;
  required?: boolean;
  disabled?: boolean;
  clearable?: boolean;
  className?: string;
  /** Show avatar circles next to each option */
  showAvatars?: boolean;
}

/**
 * Reusable SearchableDropdown — a popover-style dropdown with live search filter.
 * Used in: Class Create (Assign Teacher), Add Timetable Slot (Assign Teacher),
 * Allocate Teacher to Class, and any other admin form needing a searchable picker.
 */
export default function SearchableDropdown({
  options,
  value,
  onChange,
  placeholder = "Select an option...",
  searchPlaceholder = "Search...",
  label,
  required = false,
  disabled = false,
  clearable = true,
  className = "",
  showAvatars = true,
}: SearchableDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const selectedOption = options.find((o) => o.value === value);

  const filtered = options.filter((o) => {
    const q = searchQuery.toLowerCase();
    return (
      o.label.toLowerCase().includes(q) ||
      (o.sublabel?.toLowerCase().includes(q) ?? false)
    );
  });

  // Close on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (containerRef.current && !containerRef.current.contains(t) && !panelRef.current?.contains(t)) {
        setIsOpen(false);
        setSearchQuery("");
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Focus search on open
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => searchRef.current?.focus(), 50);
    }
  }, [isOpen]);

  const handleSelect = useCallback(
    (option: DropdownOption) => {
      onChange(option.value, option);
      setIsOpen(false);
      setSearchQuery("");
    },
    [onChange]
  );

  const handleClear = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      onChange("", undefined);
    },
    [onChange]
  );

  const getInitials = (name: string) =>
    name
      .split(" ")
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase();

  // Top layer + flip above when there is no room below (same as SelectMenu); panel height = search + list.
  const { style: panelStyle, placement } = useAnchoredPopover(isOpen, triggerRef, panelRef, { maxHeight: 320 });
  const labelId = useId();
  const listId = useId();

  return (
    <div
      className={cn("relative min-w-0", className)}
      ref={containerRef}
      onKeyDown={(e) => {
        if (e.key === "Escape" && isOpen) {
          e.stopPropagation();
          setIsOpen(false);
          setSearchQuery("");
        }
      }}
    >
      {label && (
        <span id={labelId} className="block text-xs font-medium text-foreground mb-1.5">
          {label}
          {required && <span className="text-danger" aria-hidden> *</span>}
        </span>
      )}

      <div className="relative">
        {/* Trigger */}
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          onClick={() => !disabled && setIsOpen(!isOpen)}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-controls={isOpen ? listId : undefined}
          aria-labelledby={label ? labelId : undefined}
          aria-required={required || undefined}
          className={cn(
            "w-full min-w-0 h-11 flex items-center gap-2 pl-3.5 rounded-xl border border-input bg-card text-base sm:text-sm text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            clearable && value ? "pr-20" : "pr-10",
            disabled ? "opacity-60 cursor-not-allowed bg-subtle" : "hover:border-primary cursor-pointer",
            isOpen && "border-primary ring-2 ring-ring/30"
          )}
        >
          {selectedOption ? (
            <>
              {showAvatars && (
                <span
                  aria-hidden
                  className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 bg-brand-100 text-brand-700 dark:bg-brand-900 dark:text-brand-200"
                >
                  {getInitials(selectedOption.label)}
                </span>
              )}
              <span className="min-w-0 truncate">
                <span className="font-medium text-foreground">{selectedOption.label}</span>
                {selectedOption.sublabel && <span className="ml-1.5 text-muted-foreground">· {selectedOption.sublabel}</span>}
              </span>
            </>
          ) : (
            <span className="text-muted-foreground truncate">{placeholder}</span>
          )}
        </button>

        <div className="absolute inset-y-0 right-1 flex items-center gap-0.5 pointer-events-none">
          {clearable && value && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="Clear selection"
              className="pointer-events-auto w-9 h-9 rounded-lg inline-flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X aria-hidden className="w-4 h-4" />
            </button>
          )}
          <ChevronDown aria-hidden className={cn("w-4 h-4 mr-2.5 text-muted-foreground transition-transform", isOpen && "rotate-180")} />
        </div>
      </div>

      {/* Popover */}
      {isOpen && (
        <div
          ref={panelRef}
          style={panelStyle}
          data-placement={placement}
          className="z-[55] flex flex-col bg-card text-foreground border border-border rounded-2xl shadow-lg overflow-hidden p-0 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150"
        >
          <div className="p-2 border-b border-border">
            <div className="relative">
              <Search aria-hidden className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                ref={searchRef}
                type="search"
                autoComplete="off"
                aria-label={searchPlaceholder}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full h-11 pl-9 pr-3 text-base sm:text-sm text-foreground placeholder:text-muted-foreground bg-subtle border border-input rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          </div>

          <div id={listId} role="listbox" aria-labelledby={label ? labelId : undefined} className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
            {filtered.length === 0 ? (
              <div className="py-6 px-3 text-center text-sm text-muted-foreground">
                {searchQuery ? `No results for "${searchQuery}"` : "No options available"}
              </div>
            ) : (
              filtered.map((option) => {
                const isSelected = option.value === value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelect(option)}
                    className={cn(
                      "w-full min-h-11 flex items-center gap-3 px-3 py-2 text-sm text-left transition-colors focus-visible:outline-none focus-visible:bg-subtle",
                      isSelected ? "bg-brand-50 text-brand-700 dark:bg-brand-950 dark:text-brand-300" : "text-foreground hover:bg-subtle"
                    )}
                  >
                    {showAvatars ? (
                      <span
                        aria-hidden
                        className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 bg-brand-100 text-brand-700 dark:bg-brand-900 dark:text-brand-200"
                      >
                        {getInitials(option.label)}
                      </span>
                    ) : (
                      <User aria-hidden className="w-4 h-4 text-muted-foreground shrink-0" />
                    )}

                    <span className="flex-1 min-w-0">
                      <span className="block font-medium truncate">{option.label}</span>
                      {option.sublabel && <span className="block text-xs text-muted-foreground truncate">{option.sublabel}</span>}
                    </span>

                    {isSelected && <Check aria-hidden className="w-4 h-4 text-primary shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
