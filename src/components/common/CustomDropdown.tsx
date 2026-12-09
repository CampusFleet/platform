"use client";
/**
 * Kept for existing screens. The control itself is `SelectMenu` in the UI kit (APG select-only combobox,
 * top-layer list that flips above the trigger); use that directly in new code.
 */
import React from "react";
import { SelectMenu, type SelectMenuOption, type SelectMenuProps } from "@/components/ui/SelectMenu";
export type DropdownOption = SelectMenuOption;
export interface CustomDropdownProps extends Omit<SelectMenuProps, "label"> {
  /** Extra classes on the wrapper (old name). */
  containerClassName?: string;
}
export function CustomDropdown({ containerClassName, className, ...rest }: CustomDropdownProps) {
  return <SelectMenu {...rest} className={[containerClassName, className].filter(Boolean).join(" ") || undefined} />;
}
export default CustomDropdown;
