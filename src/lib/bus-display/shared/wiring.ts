/**
 * Door display wiring: the one pin map the firmware is built with (campusfleet-bus-display main/Kconfig.projbuild
 * defaults), shown by the website, the desktop app, the Staff app and the wiring video. Change pins here and in
 * the firmware together, and bump WIRING_VERSION.
 *
 * Parts: ESP32 DevKit (ESP32-WROOM-32, 30 or 38 pins), 3.5" SPI TFT with an ST7796 controller (480 × 320),
 * DS3231 clock module (ZS-042 or similar) with a CR2032 or LIR2032 cell. No GPIO used here is a boot strapping pin
 * (0, 2, 5, 12, 15), so the board always starts and flashes normally with everything connected.
 */

export const WIRING_VERSION = 1;

export const DISPLAY_PINS = {
  i2cSda: 21,
  i2cScl: 22,
  spiSck: 18,
  spiMosi: 23,
  lcdCs: 25,
  lcdDc: 27,
  lcdReset: 33,
} as const;

export type WireColor = "red" | "black" | "blue" | "yellow" | "green" | "orange" | "purple" | "white";

export interface Wire {
  /** Pin label on the module. */
  modulePin: string;
  /** Pin label on the ESP32 board ("3V3", "GND", "GPIO 21"). */
  boardPin: string;
  color: WireColor;
  /** What the wire does, in plain words. */
  role: string;
}

export interface WiringPart {
  id: "clock" | "screen";
  title: string;
  model: string;
  wires: Wire[];
  leaveEmpty: string[];
  notes: string[];
}

const gpio = (n: number) => `GPIO ${n}`;

export const PARTS_LIST: string[] = [
  "ESP32 DevKit board (ESP32-WROOM-32)",
  '3.5" SPI screen with ST7796 (480 × 320)',
  "DS3231 clock module with a coin cell (CR2032 or LIR2032)",
  "Breadboard or a small board to share 3V3 and GND",
  "About 14 jumper wires (female–female, or what your breadboard needs)",
  "USB data cable (not a charge-only cable)",
];

export const WIRING: WiringPart[] = [
  {
    id: "clock",
    title: "Clock module",
    model: "DS3231",
    wires: [
      { modulePin: "VCC", boardPin: "3V3", color: "red", role: "Power (3.3 V)" },
      { modulePin: "GND", boardPin: "GND", color: "black", role: "Ground" },
      { modulePin: "SDA", boardPin: gpio(DISPLAY_PINS.i2cSda), color: "blue", role: "Data" },
      { modulePin: "SCL", boardPin: gpio(DISPLAY_PINS.i2cScl), color: "yellow", role: "Clock line" },
    ],
    leaveEmpty: ["SQW", "32K"],
    notes: [
      "Put the coin cell in first. It keeps the time when the bus is switched off.",
      "With a CR2032 (not rechargeable) on a ZS-042 module, remove the small charging diode, or use an LIR2032 cell.",
    ],
  },
  {
    id: "screen",
    title: "Screen",
    model: 'ST7796 3.5" SPI',
    wires: [
      { modulePin: "VCC", boardPin: "3V3", color: "red", role: "Power (3.3 V)" },
      { modulePin: "GND", boardPin: "GND", color: "black", role: "Ground" },
      { modulePin: "CS", boardPin: gpio(DISPLAY_PINS.lcdCs), color: "orange", role: "Chip select" },
      { modulePin: "RESET", boardPin: gpio(DISPLAY_PINS.lcdReset), color: "purple", role: "Reset" },
      { modulePin: "DC/RS", boardPin: gpio(DISPLAY_PINS.lcdDc), color: "green", role: "Data or command" },
      { modulePin: "SDI (MOSI)", boardPin: gpio(DISPLAY_PINS.spiMosi), color: "blue", role: "Picture data" },
      { modulePin: "SCK", boardPin: gpio(DISPLAY_PINS.spiSck), color: "yellow", role: "SPI clock" },
      { modulePin: "LED", boardPin: "3V3", color: "red", role: "Backlight" },
    ],
    leaveEmpty: ["SDO (MISO)", "T_CLK", "T_CS", "T_DIN", "T_DO", "T_IRQ", "SD card pins"],
    notes: ["The board has one 3V3 pin. Take 3V3 and GND to the breadboard rails and connect all red and black wires there."],
  },
];

export const BEFORE_POWER_CHECKS: string[] = [
  "Nothing is connected to 5V or VIN.",
  `SDA is on ${gpio(DISPLAY_PINS.i2cSda)} and SCL on ${gpio(DISPLAY_PINS.i2cScl)} (not swapped).`,
  `CS is on ${gpio(DISPLAY_PINS.lcdCs)}, DC on ${gpio(DISPLAY_PINS.lcdDc)} and RESET on ${gpio(DISPLAY_PINS.lcdReset)}.`,
  "No bare wire ends touch each other.",
];

export const IN_THE_BUS: string[] = [
  "Power it from a 12/24 V to 5 V USB adapter (2 A) on the bus supply.",
  "Solder the wires or use a screw-terminal board: jumper wires shake loose in a bus.",
  "Fit the screen where students can hold a phone 20–40 cm from it, out of direct sun.",
];

/** Every wire in the order the guide draws them. */
export const ALL_WIRES = WIRING.flatMap((part) => part.wires.map((w) => ({ ...w, part: part.id })));
