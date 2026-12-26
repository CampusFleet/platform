"use client";
import React, { useEffect, useId, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Info, SquareCheck } from "lucide-react";
import { Alert, Button, cn } from "@/components/ui";
import { BEFORE_POWER_CHECKS, IN_THE_BUS, PARTS_LIST, WIRING, type WiringPart } from "@/lib/bus-display/shared/wiring";
import { WIRE_HEX, wireLabel, wiringLayout } from "./wiring-layout";

/**
 * Door display wiring guide (the one pin map in src/lib/bus-display/shared/wiring.ts). Used alone from the list
 * ("Wiring guide") and as step 1 of the setup. Each part has a diagram that draws one wire at a time (Back / Next,
 * at the installer's pace) and the same wires as a text list. Render test: src/test/bus-display-wiring-guide.test.tsx.
 */

/** True when the system asks for less motion (read after mount; false on the server). */
function usePrefersReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReduce(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);
  return reduce;
}

/** One wire with a thin outline (black wires stay visible in dark mode, white ones in light mode). */
function DrawnWire({ d, color, width, animate }: { d: string; color: string; width: number; animate: boolean }) {
  const [shown, setShown] = useState(!animate);
  useEffect(() => {
    if (!animate) {
      setShown(true);
      return;
    }
    // Two frames: the browser paints the hidden dash first, so the transition draws the wire from the module pin.
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setShown(true));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [animate]);
  const style: React.CSSProperties = { strokeDasharray: "1 1", strokeDashoffset: shown ? 0 : 1 };
  const motion = "transition-[stroke-dashoffset] duration-500 ease-out motion-reduce:transition-none";
  return (
    <>
      <path d={d} pathLength={1} fill="none" stroke="currentColor" strokeOpacity={0.4} strokeWidth={width + 3} strokeLinecap="round" className={motion} style={style} />
      <path d={d} pathLength={1} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" className={motion} style={style} data-wire-color={color} />
    </>
  );
}

function Pin({ x, y, fill, active }: { x: number; y: number; fill: string | null; active: boolean }) {
  if (!fill) return <circle cx={x} cy={y} r={5} className="fill-card stroke-muted-foreground" strokeWidth={1.5} />;
  return <circle cx={x} cy={y} r={active ? 7 : 5} fill={fill} className="stroke-foreground" strokeWidth={active ? 2.5 : 1.5} />;
}

/** Module pins ↔ ESP32 pins. Wires up to `current` are drawn; the current one is drawn last, thicker, animated. */
export function WiringDiagram({ part, current, animate }: { part: WiringPart; current: number; animate: boolean }) {
  const layout = useMemo(() => wiringLayout(part), [part]);
  const { module, board, wires } = layout;
  const shown = wires.filter((w) => w.index <= current);
  const active = wires[current];
  const boardFill = new Map<string, string>();
  for (const w of shown) boardFill.set(w.wire.boardPin, WIRE_HEX[w.wire.color]);
  return (
    <svg
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      role="img"
      aria-label={`${part.title} wiring: ${part.wires.length} wires to the ESP32 board. Each wire is listed below.`}
      className="block w-full max-w-sm mx-auto h-auto select-none"
    >
      {[module, board].map((box) => (
        <g key={box.title}>
          <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={14} className="fill-subtle stroke-border" strokeWidth={1.5} />
          <text x={box.x + box.w / 2} y={box.y + 24} textAnchor="middle" dominantBaseline="central" fontSize={14} fontWeight={600} className="fill-foreground">
            {box.title}
          </text>
        </g>
      ))}
      {module.pins.map((p, i) => (
        <text
          key={`ml-${p.label}`}
          x={p.x - 14}
          y={p.y}
          textAnchor="end"
          dominantBaseline="central"
          fontSize={14}
          fontWeight={i === current ? 700 : 500}
          className={i <= current ? "fill-foreground" : "fill-muted-foreground"}
        >
          {p.label}
        </text>
      ))}
      {board.pins.map((p) => (
        <text
          key={`bl-${p.label}`}
          x={p.x + 14}
          y={p.y}
          textAnchor="start"
          dominantBaseline="central"
          fontSize={14}
          fontWeight={p.label === active?.wire.boardPin ? 700 : 500}
          className={boardFill.has(p.label) ? "fill-foreground" : "fill-muted-foreground"}
        >
          {p.label}
        </text>
      ))}
      <g className="text-foreground">
        {shown
          .filter((w) => w.index !== current)
          .map((w) => (
            <DrawnWire key={w.index} d={w.d} color={WIRE_HEX[w.wire.color]} width={3} animate={false} />
          ))}
        {active && <DrawnWire key={`now-${current}`} d={active.d} color={WIRE_HEX[active.wire.color]} width={4.5} animate={animate} />}
      </g>
      {module.pins.map((p, i) => (
        <Pin key={`mp-${p.label}`} x={p.x} y={p.y} fill={i <= current ? WIRE_HEX[part.wires[i].color] : null} active={i === current} />
      ))}
      {board.pins.map((p) => (
        <Pin key={`bp-${p.label}`} x={p.x} y={p.y} fill={boardFill.get(p.label) ?? null} active={p.label === active?.wire.boardPin} />
      ))}
    </svg>
  );
}

function WiringPartSection({ part, animate }: { part: WiringPart; animate: boolean }) {
  const [current, setCurrent] = useState(0);
  const headingId = useId();
  const total = part.wires.length;
  const wire = part.wires[current];
  // aria-disabled (not disabled) keeps focus on the button at the first and last wire.
  const go = (next: number) => {
    if (next >= 0 && next < total) setCurrent(next);
  };
  return (
    <section aria-labelledby={headingId} className="rounded-2xl border border-border p-4 space-y-4 min-w-0">
      <h3 id={headingId} className="text-base font-semibold text-foreground">
        {part.title} <span className="font-normal text-muted-foreground">· {part.model}</span>
      </h3>
      <WiringDiagram part={part} current={current} animate={animate} />
      <div aria-live="polite" className="text-center min-w-0">
        <p className="text-xs text-muted-foreground tabular-nums">
          Wire {current + 1} of {total}
        </p>
        <p className="text-sm text-foreground">
          <span className="font-semibold">{wireLabel(wire)}</span>
          <span className="text-muted-foreground">
            {" "}
            · {wire.color} wire · {wire.role}
          </span>
        </p>
      </div>
      <div role="group" aria-label={`${part.title} wires`} className="flex justify-center gap-2">
        <Button variant="secondary" aria-disabled={current === 0} onClick={() => go(current - 1)}>
          <ChevronLeft aria-hidden className="w-4 h-4" /> Back
        </Button>
        <Button variant="secondary" aria-disabled={current === total - 1} onClick={() => go(current + 1)}>
          Next <ChevronRight aria-hidden className="w-4 h-4" />
        </Button>
      </div>
      <ol aria-label={`${part.title}: all wires`} className="space-y-1">
        {part.wires.map((w, i) => (
          <li
            key={`${w.modulePin}-${w.boardPin}`}
            aria-current={i === current ? "step" : undefined}
            className={cn("flex items-start gap-2 rounded-xl px-2 py-1.5 text-sm min-w-0", i === current && "bg-subtle")}
          >
            <span aria-hidden className="mt-1 w-3 h-3 shrink-0 rounded-full border border-border" style={{ backgroundColor: WIRE_HEX[w.color] }} />
            <span className="min-w-0">
              <span className="font-medium text-foreground whitespace-nowrap">{wireLabel(w)}</span>
              <span className="text-muted-foreground">
                {" "}
                · {w.color} · {w.role}
              </span>
            </span>
          </li>
        ))}
      </ol>
      {part.leaveEmpty.length > 0 && (
        <p className="text-sm">
          <span className="font-medium text-foreground">Leave empty: </span>
          <span className="text-muted-foreground">{part.leaveEmpty.join(", ")}</span>
        </p>
      )}
      {part.notes.length > 0 && (
        <ul className="space-y-1.5">
          {part.notes.map((n) => (
            <li key={n} className="flex items-start gap-2 text-sm text-muted-foreground">
              <Info aria-hidden className="w-4 h-4 shrink-0 mt-0.5 text-info" />
              <span className="min-w-0">{n}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function WiringGuide({ className }: { className?: string }) {
  const reduceMotion = usePrefersReducedMotion();
  const partsId = useId();
  const checksId = useId();
  const busId = useId();
  return (
    <div className={cn("space-y-5 min-w-0", className)}>
      <Alert tone="warning" title="Unplug the USB cable while you wire." />
      <section aria-labelledby={partsId} className="space-y-2">
        <h3 id={partsId} className="text-base font-semibold text-foreground">
          What you need
        </h3>
        <ul className="list-disc pl-5 space-y-1 text-sm text-foreground marker:text-muted-foreground">
          {PARTS_LIST.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </section>
      {WIRING.map((part) => (
        <WiringPartSection key={part.id} part={part} animate={!reduceMotion} />
      ))}
      <section aria-labelledby={checksId} className="space-y-2">
        <h3 id={checksId} className="text-base font-semibold text-foreground">
          Before you plug it in
        </h3>
        <ul className="space-y-1.5">
          {BEFORE_POWER_CHECKS.map((c) => (
            <li key={c} className="flex items-start gap-2 text-sm text-foreground">
              <SquareCheck aria-hidden className="w-4 h-4 shrink-0 mt-0.5 text-primary" />
              <span className="min-w-0">{c}</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby={busId} className="space-y-2">
        <h3 id={busId} className="text-base font-semibold text-foreground">
          In the bus
        </h3>
        <ul className="list-disc pl-5 space-y-1 text-sm text-foreground marker:text-muted-foreground">
          {IN_THE_BUS.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
