"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Terminal } from "lucide-react";

/** Lines kept for "Board log" (what the board and the installer print). */
export const BOARD_LOG_LINES = 200;

/** Collects onLog lines (last 200) and re-renders at most every 150 ms while the installer prints. */
export function useBoardLog() {
  const buffer = useRef<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const add = useCallback((line: string) => {
    const b = buffer.current;
    b.push(line);
    if (b.length > BOARD_LOG_LINES) b.splice(0, b.length - BOARD_LOG_LINES);
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      setLines(buffer.current.slice());
    }, 150);
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );
  return { lines, add };
}

/** Expandable "Board log". Closed by default; the text scrolls and can be selected for a support request. */
export function BoardLog({ lines }: { lines: string[] }) {
  return (
    <details className="group rounded-xl border border-border min-w-0">
      <summary className="flex items-center gap-2 min-h-11 px-3 rounded-xl cursor-pointer select-none text-sm font-medium text-foreground hover:bg-subtle list-none [&::-webkit-details-marker]:hidden">
        <Terminal aria-hidden className="w-4 h-4 shrink-0 text-muted-foreground" />
        Board log
        <span className="text-xs font-normal text-muted-foreground tabular-nums">({lines.length} lines)</span>
        <ChevronDown aria-hidden className="ml-auto w-4 h-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none group-open:rotate-180" />
      </summary>
      <pre
        tabIndex={0}
        aria-label="Board log"
        className="max-h-56 overflow-auto mx-3 mb-3 p-2 rounded-lg bg-subtle text-xs font-mono text-foreground whitespace-pre-wrap break-all"
      >
        {lines.length > 0 ? lines.join("\n") : "Nothing from the board yet."}
      </pre>
    </details>
  );
}
