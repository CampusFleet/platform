/**
 * Web Serial in the browser (client components only). Chrome and Edge on computers; Chrome on Android from
 * version 148 on phones with Android's serial support; never Safari, Firefox or iPhones.
 */
import { ESP_USB_FILTERS, type SerialPortLike } from "./serial";

export type SerialSupport = "ok" | "insecure" | "unsupported";

interface NavigatorSerial {
  requestPort(options?: { filters?: { usbVendorId: number; usbProductId?: number }[] }): Promise<SerialPortLike>;
  getPorts(): Promise<SerialPortLike[]>;
}

const serialOf = (): NavigatorSerial | null => {
  if (typeof navigator === "undefined") return null;
  return ((navigator as unknown as { serial?: NavigatorSerial }).serial ?? null) as NavigatorSerial | null;
};

export function serialSupport(): SerialSupport {
  if (typeof window === "undefined") return "unsupported";
  if (!window.isSecureContext) return "insecure";
  return serialOf() ? "ok" : "unsupported";
}

/** Asks the person to pick the board's port (must run inside a click). null when they close the picker. */
export async function requestEspPort(): Promise<SerialPortLike | null> {
  const serial = serialOf();
  if (!serial) return null;
  try {
    return await serial.requestPort({ filters: ESP_USB_FILTERS });
  } catch (e) {
    if (e instanceof DOMException && (e.name === "NotFoundError" || e.name === "AbortError")) return null;
    throw e;
  }
}

/** Plain-language reason to show when Web Serial is missing. */
export const SERIAL_HELP: Record<Exclude<SerialSupport, "ok">, string> = {
  insecure: "Open CampusFleet over https to use the USB setup.",
  unsupported: "This browser cannot talk to USB boards. Use Chrome or Edge on a computer, or Chrome on an Android phone with a USB OTG cable.",
};
