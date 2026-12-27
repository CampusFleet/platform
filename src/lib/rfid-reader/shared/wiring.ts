/**
 * RFID reader wiring: the one pin map the firmware is built with (campusfleet-rfid-reader main/Kconfig.projbuild
 * defaults, docs/WIRING.md). The website, the Staff app, the wiring animation and the setup video all read this.
 * Change pins here and in the firmware together, and bump WIRING_VERSION.
 *
 * Parts: ESP32 DevKit (ESP32-WROOM-32, 30 or 38 pins), MFRC522 "RC522" 13.56 MHz module (8 pins), optional
 * 3-pin active buzzer module. These are the standard VSPI pins for the RC522, the same as the old Arduino sketch, so
 * readers wired before keep working.
 */
export const WIRING_VERSION = 1;

export const READER_PINS = { sda: 5, sck: 18, mosi: 23, miso: 19, rst: 22, led: 2, buzzer: 4 } as const;

export type WireColor = "red" | "black" | "blue" | "yellow" | "green" | "orange" | "purple" | "white" | "grey";

export interface Wire {
  id: string;
  /** Pin label printed on the module. */
  modulePin: string;
  /** Pin label on the ESP32 board ("3V3", "GND", "GPIO 5"). */
  boardPin: string;
  color: WireColor;
  /** What the wire does, in plain words. */
  role: string;
  /** Label printed next to the pin on a 30-pin DevKit (USB port at the bottom): all of these are in the right column. */
  silk: string;
  optional?: boolean;
}

export interface WiringPart {
  id: "reader" | "buzzer";
  title: string;
  model: string;
  wires: Wire[];
  leaveEmpty: string[];
  notes: string[];
}

const gpio = (n: number) => `GPIO ${n}`;

export const PARTS_LIST: string[] = [
  "ESP32 DevKit board (ESP32-WROOM-32)",
  "RC522 card reader module (MFRC522, 13.56 MHz) with its pin header soldered",
  "7 jumper wires, female to female",
  "USB data cable (a charge-only cable does not work)",
  "Optional: 3-pin buzzer module, so riders hear the tap",
  "Student cards or tags: MIFARE Classic, Ultralight or NTAG (13.56 MHz)",
];

export const WIRING: WiringPart[] = [
  {
    id: "reader",
    title: "Card reader",
    model: "RC522 (MFRC522)",
    wires: [
      { id: "vcc", modulePin: "3.3V", boardPin: "3V3", color: "red", role: "Power (3.3 V only)", silk: "3V3" },
      { id: "gnd", modulePin: "GND", boardPin: "GND", color: "black", role: "Ground", silk: "GND" },
      { id: "rst", modulePin: "RST", boardPin: gpio(READER_PINS.rst), color: "purple", role: "Reset", silk: "D22" },
      { id: "sda", modulePin: "SDA", boardPin: gpio(READER_PINS.sda), color: "orange", role: "Chip select (SDA)", silk: "D5" },
      { id: "sck", modulePin: "SCK", boardPin: gpio(READER_PINS.sck), color: "yellow", role: "SPI clock", silk: "D18" },
      { id: "mosi", modulePin: "MOSI", boardPin: gpio(READER_PINS.mosi), color: "blue", role: "Data to the reader", silk: "D23" },
      { id: "miso", modulePin: "MISO", boardPin: gpio(READER_PINS.miso), color: "green", role: "Data from the reader", silk: "D19" },
    ],
    leaveEmpty: ["IRQ"],
    notes: [
      "Use 3V3, never 5V or VIN: 5 V destroys the RC522.",
      "Keep the wires short (under 20 cm). Long jumper wires make the reader miss cards.",
    ],
  },
  {
    id: "buzzer",
    title: "Buzzer (optional)",
    model: "3-pin active buzzer module",
    wires: [
      { id: "bz-vcc", modulePin: "VCC", boardPin: "3V3", color: "red", role: "Power", silk: "3V3", optional: true },
      { id: "bz-gnd", modulePin: "GND", boardPin: "GND", color: "black", role: "Ground", silk: "GND", optional: true },
      { id: "bz-io", modulePin: "I/O", boardPin: gpio(READER_PINS.buzzer), color: "white", role: "Beep signal", silk: "D4", optional: true },
    ],
    leaveEmpty: [],
    notes: ["The board has one 3V3 pin: share it with a small breadboard, or a Y-cable, for the reader and the buzzer."],
  },
];

/** Board labels differ between makers: the GPIO number is what counts (D5, G5, IO5 and GPIO 5 are the same pin). */
export const LABEL_HINT = "Look for the GPIO number printed next to each pin: D5, G5, IO5 and GPIO 5 are the same pin.";

export const BEFORE_POWER_CHECKS: string[] = [
  "The reader's 3.3V pin goes to 3V3, not to 5V or VIN.",
  `SDA is on ${gpio(READER_PINS.sda)} and RST on ${gpio(READER_PINS.rst)}.`,
  `MOSI is on ${gpio(READER_PINS.mosi)} and MISO on ${gpio(READER_PINS.miso)} (not swapped).`,
  "No bare wire ends touch each other.",
];

export const IN_THE_BUS: string[] = [
  "Power it from a 12/24 V to 5 V USB adapter (2 A) on the bus supply, or from the bus's USB socket.",
  "Fix the reader at the door at chest height, behind plastic, not metal: metal blocks the card signal.",
  "Solder the wires or use a screw-terminal board: jumper wires shake loose in a bus.",
  "Keep the bus Wi-Fi (router or hotspot) on whenever the bus runs. Without it, taps are saved and sent later.",
];

/** What the board's LED and buzzer mean (firmware main/feedback.c). */
export const FEEDBACK_LEGEND: { pattern: string; meaning: string }[] = [
  { pattern: "LED on and two beeps", meaning: "On board: the student is marked on this bus." },
  { pattern: "LED on and three short beeps", meaning: "Already used on this trip: the conductor checks the ID card." },
  { pattern: "Four fast blinks and a long beep", meaning: "Not marked: wrong bus, no booking now, unknown card, or RFID is off for this bus." },
  { pattern: "Two slow blinks", meaning: "No network: the tap is saved and sent when the Wi-Fi is back." },
  { pattern: "Double blink every 2 s", meaning: "Not set up yet: run the setup in the engineer portal." },
  { pattern: "Slow blink", meaning: "Connected to the setup screen: taps go to the screen only." },
];

/** Every wire in the order the guide draws them. */
export const ALL_WIRES = WIRING.flatMap((part) => part.wires.map((w) => ({ ...w, part: part.id })));
