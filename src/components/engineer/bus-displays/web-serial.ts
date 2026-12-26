/**
 * Web Serial access for the door display screens (Chrome and Edge on a computer; the desktop app answers
 * requestPort with its own port picker). The CampusFleet Staff app uses its USB module instead.
 */
import { useEffect, useState } from "react";
import { ESP_USB_FILTERS, type SerialPortLike } from "@/lib/bus-display/shared/serial";

export const NO_WEB_SERIAL_TEXT = "This browser can't connect to USB boards. Use Chrome or Edge on a computer, or the CampusFleet Staff app on an Android phone.";
export const CONNECT_TEXT = "Connect the ESP32 to this computer with a USB data cable, then choose its port.";
export const NO_BOARD_CHOSEN_TEXT = "No board was chosen. If the list was empty, check that the cable carries data and the board's power light is on.";
const PICKER_BLOCKED_TEXT = "The browser did not open the list of USB boards. Reload the page, then try again.";

/** The part of the Web Serial `navigator.serial` the screens use (TypeScript's DOM types do not have it yet). */
interface WebSerial {
  requestPort(options?: { filters?: { usbVendorId: number; usbProductId?: number }[] }): Promise<SerialPortLike>;
}

export function webSerial(): WebSerial | null {
  if (typeof navigator === "undefined" || !("serial" in navigator)) return null;
  return (navigator as Navigator & { serial?: WebSerial }).serial ?? null;
}

/** null until mounted (no Web Serial on the server), then whether this browser can talk to USB boards. */
export function useWebSerialSupport(): boolean | null {
  const [supported, setSupported] = useState<boolean | null>(null);
  useEffect(() => setSupported(webSerial() !== null), []);
  return supported;
}

/**
 * Opens the port picker, showing only ESP32 USB chips. Call it straight from a click (browsers need the gesture).
 * Returns null when the engineer closed the picker without choosing; throws Error(text) otherwise.
 */
export async function chooseBoard(): Promise<SerialPortLike | null> {
  const serial = webSerial();
  if (!serial) throw new Error(NO_WEB_SERIAL_TEXT);
  try {
    return await serial.requestPort({ filters: ESP_USB_FILTERS });
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    if (name === "NotFoundError") return null;
    throw new Error(PICKER_BLOCKED_TEXT);
  }
}
