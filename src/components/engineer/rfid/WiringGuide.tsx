"use client";

import React, { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play, ZoomIn, ZoomOut } from "lucide-react";
import { Button, IconButton, cn } from "@/components/ui";
import { ALL_WIRES, LABEL_HINT, WIRING, type WireColor } from "@/lib/rfid-reader/shared/wiring";

/**
 * Animated wiring guide: an ESP32 DevKit (30-pin, USB at the bottom) and an RC522 module; each step draws one wire
 * from the board pin to the module pin. Same pin map as the firmware (src/lib/rfid-reader/shared/wiring.ts). The
 * drawing is illustrative; the step text and the pin table carry the full information (screen readers, small screens).
 */

// Right column of a 30-pin DevKit, top to bottom (antenna at the top). Left column has no pin the reader needs.
const RIGHT_PINS = ["D23", "D22", "TX0", "RX0", "D21", "D19", "D18", "D5", "TX2", "RX2", "D4", "D2", "D15", "GND", "3V3"];
const LEFT_PINS = ["EN", "VP", "VN", "D34", "D35", "D32", "D33", "D25", "D26", "D27", "D14", "D12", "D13", "GND", "VIN"];
const RC522_PINS = ["SDA", "SCK", "MOSI", "MISO", "IRQ", "GND", "RST", "3.3V"];
const BUZZER_PINS = ["VCC", "GND", "I/O"];

const PIN_Y0 = 78;
const PIN_STEP = 22;
const BOARD_RIGHT_X = 222;
const RC522_X = 470;
const RC522_PIN_Y = (i: number) => 120 + i * 30;
const BUZZER_X = 470;
const BUZZER_PIN_Y = (i: number) => 398 + i * 16;

const STROKE: Record<WireColor, string> = {
  red: "stroke-red-500",
  black: "stroke-gray-900 dark:stroke-gray-200",
  blue: "stroke-sky-500",
  yellow: "stroke-yellow-400",
  green: "stroke-green-500",
  orange: "stroke-orange-500",
  purple: "stroke-purple-500",
  white: "stroke-gray-400 dark:stroke-white",
  grey: "stroke-gray-400",
};

const SWATCH: Record<WireColor, string> = {
  red: "bg-red-500",
  black: "bg-gray-900 dark:bg-gray-200",
  blue: "bg-sky-500",
  yellow: "bg-yellow-400",
  green: "bg-green-500",
  orange: "bg-orange-500",
  purple: "bg-purple-500",
  white: "bg-white border border-gray-400",
  grey: "bg-gray-400",
};

interface Drawn {
  id: string;
  d: string;
  color: WireColor;
  boardY: number;
  endX: number;
  endY: number;
}

/** Board pin → lane → module pin, as right-angled paths that never cross a pin. */
function wirePaths(): Drawn[] {
  return ALL_WIRES.map((w, i) => {
    const boardIndex = RIGHT_PINS.indexOf(w.silk === "GND" ? "GND" : w.silk);
    const boardY = PIN_Y0 + boardIndex * PIN_STEP;
    const lane = 262 + i * 17;
    const isBuzzer = w.part === "buzzer";
    const endY = isBuzzer ? BUZZER_PIN_Y(BUZZER_PINS.indexOf(w.modulePin)) : RC522_PIN_Y(RC522_PINS.indexOf(w.modulePin));
    const endX = isBuzzer ? BUZZER_X : RC522_X;
    return { id: w.id, color: w.color, boardY, endX, endY, d: `M ${BOARD_RIGHT_X} ${boardY} H ${lane} V ${endY} H ${endX}` };
  });
}

export function WiringGuide({ includeBuzzer = true, className }: { includeBuzzer?: boolean; className?: string }) {
  const wires = useMemo(() => ALL_WIRES.filter((w) => includeBuzzer || !w.optional), [includeBuzzer]);
  const paths = useMemo(() => wirePaths(), []);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    setReduced(Boolean(mq?.matches));
  }, []);

  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => {
      if (step >= wires.length - 1) setPlaying(false);
      else setStep((s) => s + 1);
    }, 2200);
    return () => clearTimeout(t);
  }, [playing, step, wires.length]);

  const current = wires[Math.min(step, wires.length - 1)];
  const drawnIds = new Set(wires.slice(0, step + 1).map((w) => w.id));
  const optionalStart = wires.findIndex((w) => w.optional);

  return (
    <div className={cn("space-y-3", className)}>
      <div className={cn("rounded-2xl border border-border bg-subtle", zoom ? "overflow-x-auto" : "overflow-hidden")}>
        <svg
          viewBox="0 0 800 460"
          role="img"
          aria-label={`Wiring step ${step + 1} of ${wires.length}: ${current.modulePin} to ${current.boardPin}`}
          className={cn("block h-auto", zoom ? "w-[200%] max-w-none" : "w-full")}
        >
          {/* ESP32 DevKit */}
          <rect x="52" y="40" width="190" height="372" rx="10" className="fill-gray-800" />
          <rect x="102" y="46" width="90" height="56" rx="4" className="fill-gray-500" />
          <text x="147" y="80" textAnchor="middle" className="fill-white" fontSize="13" fontWeight="600">
            ESP32
          </text>
          <rect x="122" y="404" width="50" height="22" rx="3" className="fill-gray-400" />
          <text x="147" y="446" textAnchor="middle" className="fill-muted-foreground" fontSize="13">
            USB
          </text>
          <rect x="84" y="388" width="18" height="12" rx="2" className="fill-gray-300" />
          <rect x="192" y="388" width="18" height="12" rx="2" className="fill-gray-300" />
          <text x="93" y="384" textAnchor="middle" className="fill-gray-300" fontSize="9">
            EN
          </text>
          <text x="201" y="384" textAnchor="middle" className="fill-gray-300" fontSize="9">
            BOOT
          </text>
          {LEFT_PINS.map((p, i) => (
            <g key={`l-${p}-${i}`}>
              <rect x="64" y={PIN_Y0 + i * PIN_STEP - 5} width="10" height="10" className="fill-yellow-600/70" />
              <text x="80" y={PIN_Y0 + i * PIN_STEP + 4} className="fill-gray-400" fontSize="10">
                {p}
              </text>
            </g>
          ))}
          {RIGHT_PINS.map((p, i) => {
            const used = paths.some((w) => w.boardY === PIN_Y0 + i * PIN_STEP && drawnIds.has(w.id));
            const active = PIN_Y0 + i * PIN_STEP === paths.find((w) => w.id === current.id)?.boardY;
            return (
              <g key={`r-${p}-${i}`}>
                <rect x={BOARD_RIGHT_X - 10} y={PIN_Y0 + i * PIN_STEP - 5} width="10" height="10" className={used || active ? "fill-yellow-400" : "fill-yellow-600/70"} />
                <text x={BOARD_RIGHT_X - 16} y={PIN_Y0 + i * PIN_STEP + 4} textAnchor="end" className={active ? "fill-white" : "fill-gray-400"} fontSize={active ? 13 : 10} fontWeight={active ? 700 : 400}>
                  {p}
                </text>
              </g>
            );
          })}

          {/* RC522 */}
          <rect x={RC522_X} y="84" width="290" height="290" rx="12" className="fill-sky-700" />
          <rect x={RC522_X + 70} y="110" width="190" height="238" rx="22" fill="none" className="stroke-sky-200/70" strokeWidth="3" />
          <rect x={RC522_X + 86} y="126" width="158" height="206" rx="16" fill="none" className="stroke-sky-200/50" strokeWidth="3" />
          <rect x={RC522_X + 102} y="142" width="126" height="174" rx="12" fill="none" className="stroke-sky-200/40" strokeWidth="3" />
          <text x={RC522_X + 165} y="236" textAnchor="middle" className="fill-white" fontSize="16" fontWeight="600">
            RC522
          </text>
          <text x={RC522_X + 165} y="256" textAnchor="middle" className="fill-sky-100" fontSize="11">
            13.56 MHz · cards tap here
          </text>
          {RC522_PINS.map((p, i) => {
            const active = current.part === "reader" && current.modulePin === p;
            return (
              <g key={`m-${p}`}>
                <circle cx={RC522_X} cy={RC522_PIN_Y(i)} r="5" className={active ? "fill-yellow-300" : "fill-yellow-500"} />
                <text x={RC522_X + 12} y={RC522_PIN_Y(i) + 4} className="fill-white" fontSize={active ? 13 : 10} fontWeight={active ? 700 : 400}>
                  {p}
                </text>
              </g>
            );
          })}

          {/* Optional buzzer */}
          {includeBuzzer && (
            <g opacity={step >= optionalStart && optionalStart >= 0 ? 1 : 0.45}>
              <rect x={BUZZER_X} y="388" width="150" height="54" rx="8" className="fill-gray-700" />
              <circle cx={BUZZER_X + 112} cy="415" r="16" className="fill-gray-900" />
              <text x={BUZZER_X + 112} y="419" textAnchor="middle" className="fill-gray-300" fontSize="9">
                beep
              </text>
              {BUZZER_PINS.map((p, i) => (
                <g key={`b-${p}`}>
                  <circle cx={BUZZER_X} cy={BUZZER_PIN_Y(i)} r="4" className="fill-yellow-500" />
                  <text x={BUZZER_X + 10} y={BUZZER_PIN_Y(i) + 3} className="fill-gray-200" fontSize="9">
                    {p}
                  </text>
                </g>
              ))}
            </g>
          )}

          {/* Wires */}
          {paths
            .filter((p) => wires.some((w) => w.id === p.id))
            .map((p) => {
              const drawn = drawnIds.has(p.id);
              const active = p.id === current.id;
              return (
                <path
                  key={p.id}
                  d={p.d}
                  pathLength={1}
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={active ? 6 : 4}
                  strokeDasharray="1"
                  strokeDashoffset={drawn ? 0 : 1}
                  className={cn(STROKE[p.color], !reduced && "transition-[stroke-dashoffset] duration-1000 ease-out", !active && drawn && "opacity-80")}
                />
              );
            })}
        </svg>
      </div>

      <div aria-live="polite" className="flex items-start gap-3 rounded-xl border border-border bg-card p-3">
        <span aria-hidden className={cn("mt-1 h-4 w-4 rounded-full shrink-0", SWATCH[current.color])} />
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">
            Wire {step + 1} of {wires.length}
            {current.optional ? " · optional buzzer" : ""}
          </p>
          <p className="text-base font-semibold text-foreground">
            {current.part === "buzzer" ? "Buzzer" : "RC522"} {current.modulePin} → {current.boardPin}
            {current.boardPin !== current.silk ? ` (${current.silk})` : ""}
          </p>
          <p className="text-sm text-muted-foreground">
            {current.role}, {current.color} wire.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <IconButton label="Previous wire" icon={<ChevronLeft className="w-4 h-4" />} variant="secondary" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))} />
        <IconButton label="Next wire" icon={<ChevronRight className="w-4 h-4" />} variant="secondary" disabled={step >= wires.length - 1} onClick={() => setStep((s) => Math.min(wires.length - 1, s + 1))} />
        <Button
          variant="secondary"
          onClick={() => {
            if (!playing && step >= wires.length - 1) setStep(0);
            setPlaying((p) => !p);
          }}
        >
          {playing ? <Pause aria-hidden className="w-4 h-4" /> : <Play aria-hidden className="w-4 h-4" />}
          {playing ? "Pause" : "Play all"}
        </Button>
        <Button variant="ghost" onClick={() => setStep(wires.length - 1)}>
          Show all wires
        </Button>
        <IconButton
          label={zoom ? "Fit the drawing" : "Zoom the drawing"}
          icon={zoom ? <ZoomOut className="w-4 h-4" /> : <ZoomIn className="w-4 h-4" />}
          variant="ghost"
          className="sm:hidden"
          onClick={() => setZoom((z) => !z)}
        />
      </div>

      <p className="text-xs text-muted-foreground">{LABEL_HINT}</p>

      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Every wire, module pin to board pin</caption>
          <thead className="bg-subtle text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="p-2 font-medium">Module pin</th>
              <th scope="col" className="p-2 font-medium">ESP32 pin</th>
              <th scope="col" className="p-2 font-medium">Wire</th>
              <th scope="col" className="p-2 font-medium hidden sm:table-cell">What it does</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {WIRING.filter((part) => includeBuzzer || part.id !== "buzzer").map((part) => (
              <React.Fragment key={part.id}>
                <tr className="bg-card">
                  <th scope="rowgroup" colSpan={4} className="p-2 text-xs font-semibold text-foreground">
                    {part.title} · {part.model}
                    {part.leaveEmpty.length ? <span className="font-normal text-muted-foreground"> · leave empty: {part.leaveEmpty.join(", ")}</span> : null}
                  </th>
                </tr>
                {part.wires.map((w) => (
                  <tr key={w.id} className={cn(w.id === current.id && "bg-brand-50/60 dark:bg-brand-950/30")}>
                    <td className="p-2 font-mono">{w.modulePin}</td>
                    <td className="p-2 font-mono">
                      {w.boardPin}
                      {w.boardPin !== w.silk && <span className="text-muted-foreground"> ({w.silk})</span>}
                    </td>
                    <td className="p-2">
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden className={cn("h-3 w-3 rounded-full", SWATCH[w.color])} />
                        {w.color}
                      </span>
                    </td>
                    <td className="p-2 text-muted-foreground hidden sm:table-cell">{w.role}</td>
                  </tr>
                ))}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
