"use client";

import React, { useState, useRef, useEffect } from "react";
import { ChevronDown, Check } from "lucide-react";

export type DropdownOption = 
  | string 
  | number 
  | { 
      value: string | number; 
      label: string; 
      sublabel?: string; 
      disabled?: boolean 
    };

export interface CustomDropdownProps {
  options: DropdownOption[];
  value: string | number;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  containerClassName?: string;
  buttonClassName?: string;
  menuClassName?: string;
  size?: "sm" | "md" | "lg";
  id?: string;
  name?: string;
}

export function CustomDropdown({
  options,
  value,
  onChange,
  placeholder = "Select an option",
  disabled = false,
  className = "",
  containerClassName = "",
  buttonClassName = "",
  menuClassName = "",
  size = "md",
  id,
  name,
}: CustomDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const strValue = String(value ?? "");

  const selectedOption = options.find((opt) => {
    if (typeof opt === "string" || typeof opt === "number") {
      return String(opt) === strValue;
    }
    return String(opt.value) === strValue;
  });

  const displayLabel = selectedOption
    ? typeof selectedOption === "string" || typeof selectedOption === "number"
      ? String(selectedOption)
      : selectedOption.label
    : "";

  const sizeClasses = {
    sm: "h-9 px-3 text-sm",
    md: "h-11 px-3.5 text-base sm:text-sm",
    lg: "h-12 px-4 text-base sm:text-sm",
  }[size];

  return (
    <div ref={containerRef} className={`relative ${containerClassName || "w-full"} ${className}`}>
      {/* Hidden input to support form serialization if name is provided */}
      {name && <input type="hidden" name={name} value={strValue} />}

      <button
        type="button"
        id={id}
        disabled={disabled}
        onClick={() => !disabled && setIsOpen(!isOpen)}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className={`w-full min-w-0 text-left border border-input bg-card text-foreground rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring flex justify-between items-center transition-colors ${
          disabled ? "opacity-60 cursor-not-allowed bg-subtle" : "hover:bg-subtle cursor-pointer"
        } ${sizeClasses} ${buttonClassName}`}
      >
        <span
          className={`truncate ${
            displayLabel ? "text-foreground font-medium" : "text-muted-foreground font-normal"
          }`}
        >
          {displayLabel || placeholder}
        </span>
        <ChevronDown
          aria-hidden
          className={`w-4 h-4 text-muted-foreground shrink-0 ml-2 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      {isOpen && !disabled && (
        <div
          role="listbox"
          className={`absolute left-0 right-0 top-full mt-1 z-50 bg-card border border-border rounded-xl shadow-lg overflow-hidden animate-in fade-in zoom-in-95 duration-100 max-h-60 overflow-y-auto p-1 ${menuClassName}`}
        >
          {options.length === 0 ? (
            <div className="px-3 py-3 text-sm text-muted-foreground">
              No options available
            </div>
          ) : (
            options.map((opt, idx) => {
              const optVal = typeof opt === "string" || typeof opt === "number" ? String(opt) : String(opt.value);
              const optLabel = typeof opt === "string" || typeof opt === "number" ? String(opt) : opt.label;
              const optSub = typeof opt === "string" || typeof opt === "number" ? undefined : opt.sublabel;
              const optDisabled = typeof opt === "object" ? opt.disabled : false;
              const isSelected = strValue === optVal;

              return (
                <button
                  key={`${optVal}-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={optDisabled}
                  onClick={() => {
                    if (!optDisabled) {
                      onChange(optVal);
                      setIsOpen(false);
                    }
                  }}
                  className={`w-full text-left min-h-11 px-3 py-2 rounded-lg text-sm transition-colors flex items-center justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    optDisabled
                      ? "opacity-50 cursor-not-allowed"
                      : isSelected
                      ? "bg-brand-50 dark:bg-brand-950/60 text-primary font-semibold"
                      : "text-foreground hover:bg-subtle cursor-pointer"
                  }`}
                >
                  <div className="flex flex-col min-w-0 pr-2">
                    <span className="truncate">{optLabel}</span>
                    {optSub && (
                      <span className="text-xs text-muted-foreground mt-0.5 truncate">
                        {optSub}
                      </span>
                    )}
                  </div>
                  {isSelected && (
                    <Check aria-hidden className="w-4 h-4 text-primary shrink-0 ml-1" />
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
export default CustomDropdown;
