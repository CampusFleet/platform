import React from "react";
import Link from "next/link";
import { buttonClasses } from "./Button";

/** A navigation link that looks like a Button (navigation stays a link: right-click, open in new tab, prefetch). */
export function LinkButton({
  href,
  variant,
  size,
  block,
  className,
  children,
  ...rest
}: Omit<React.ComponentProps<typeof Link>, "className"> & {
  variant?: "primary" | "success" | "danger" | "secondary" | "ghost";
  size?: "sm" | "md" | "lg";
  block?: boolean;
  className?: string;
}) {
  return (
    <Link href={href} className={buttonClasses({ variant, size, block, className })} {...rest}>
      {children}
    </Link>
  );
}
