/**
 * Geometry of one wiring diagram (pure): the module's pins on the left, the ESP32's pins on the right, one curved
 * wire per entry of WIRING (src/lib/bus-display/shared/wiring.ts). Board pins are listed once, in the order the
 * wires first use them, so most wires run straight across. Units are SVG user units (viewBox 320 wide).
 */
import type { Wire, WireColor, WiringPart } from "@/lib/bus-display/shared/wiring";

/** Screen colours of the jumper wires: the physical wire colours, not theme tokens. */
export const WIRE_HEX: Record<WireColor, string> = {
  red: "#dc2626",
  black: "#18181b",
  blue: "#2563eb",
  yellow: "#eab308",
  green: "#16a34a",
  orange: "#ea580c",
  purple: "#9333ea",
  white: "#f4f4f5",
};

export const DIAGRAM = { width: 320, pad: 4, header: 40, row: 34, boxWidth: 116 } as const;

export interface PinSpot {
  label: string;
  x: number;
  y: number;
}

export interface WireSpot {
  index: number;
  wire: Wire;
  from: PinSpot;
  to: PinSpot;
  /** SVG path from the module pin to the board pin. */
  d: string;
}

export interface WiringBox {
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  pins: PinSpot[];
}

export interface WiringLayout {
  width: number;
  height: number;
  module: WiringBox;
  board: WiringBox;
  wires: WireSpot[];
}

/** "SDA → GPIO 21". */
export const wireLabel = (w: Pick<Wire, "modulePin" | "boardPin">) => `${w.modulePin} → ${w.boardPin}`;

export function wiringLayout(part: WiringPart): WiringLayout {
  const { width, pad, header, row, boxWidth } = DIAGRAM;
  const boardLabels = Array.from(new Set(part.wires.map((w) => w.boardPin)));
  const rows = Math.max(part.wires.length, boardLabels.length);
  const boxHeight = header + rows * row + 8;
  // The shorter column is centred against the longer one.
  const rowY = (i: number, count: number) => pad + header + ((rows - count) * row) / 2 + row / 2 + i * row;
  const moduleX = pad;
  const boardX = width - pad - boxWidth;
  const modulePins = part.wires.map((w, i) => ({ label: w.modulePin, x: moduleX + boxWidth, y: rowY(i, part.wires.length) }));
  const boardPins = boardLabels.map((label, i) => ({ label, x: boardX, y: rowY(i, boardLabels.length) }));
  const bend = (boardX - (moduleX + boxWidth)) * 0.45;
  const wires = part.wires.map((wire, index) => {
    const from = modulePins[index];
    const to = boardPins[boardLabels.indexOf(wire.boardPin)];
    const d = `M ${from.x} ${from.y} C ${from.x + bend} ${from.y}, ${to.x - bend} ${to.y}, ${to.x} ${to.y}`;
    return { index, wire, from, to, d };
  });
  return {
    width,
    height: boxHeight + pad * 2,
    module: { title: part.title, x: moduleX, y: pad, w: boxWidth, h: boxHeight, pins: modulePins },
    board: { title: "ESP32", x: boardX, y: pad, w: boxWidth, h: boxHeight, pins: boardPins },
    wires,
  };
}
