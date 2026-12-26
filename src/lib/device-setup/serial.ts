/**
 * The serial port shape the device setup flows need: the part of the Web Serial `SerialPort` we use. On the website
 * it is a real Web Serial port; in the CampusFleet Staff app it is the USB module's port with the same shape.
 * esptool-js uses the same shape. Pure TypeScript.
 */
export interface SerialReadResult {
  value?: Uint8Array;
  done: boolean;
}

export interface SerialReaderLike {
  read(): Promise<SerialReadResult>;
  releaseLock(): void;
  cancel(reason?: unknown): Promise<void>;
}

export interface SerialWriterLike {
  write(chunk: Uint8Array): Promise<void>;
  releaseLock(): void;
  close(): Promise<void>;
}

export interface SerialPortLike {
  open(options: { baudRate: number; bufferSize?: number; dataBits?: number; stopBits?: number; parity?: string; flowControl?: string }): Promise<void>;
  close(): Promise<void>;
  readonly readable: { readonly locked: boolean; getReader(): SerialReaderLike } | null;
  readonly writable: { readonly locked: boolean; getWriter(): SerialWriterLike } | null;
  setSignals(signals: { dataTerminalReady?: boolean; requestToSend?: boolean; break?: boolean }): Promise<void>;
  getInfo(): { usbVendorId?: number; usbProductId?: number };
}

/** USB-to-serial chips found on ESP32 boards. The port picker only offers these. */
export const ESP_USB_FILTERS: { usbVendorId: number; usbProductId?: number }[] = [
  { usbVendorId: 0x10c4 }, // Silicon Labs CP210x
  { usbVendorId: 0x1a86 }, // WCH CH340 / CH343 / CH9102
  { usbVendorId: 0x0403 }, // FTDI
  { usbVendorId: 0x303a }, // Espressif native USB
];

export const isEspUsbDevice = (vendorId: number | undefined) => ESP_USB_FILTERS.some((f) => f.usbVendorId === vendorId);

export function usbChipName(vendorId?: number, productId?: number): string {
  switch (vendorId) {
    case 0x10c4:
      return "CP210x";
    case 0x1a86:
      return productId === 0x55d4 ? "CH9102" : productId === 0x55d3 ? "CH343" : "CH340";
    case 0x0403:
      return "FTDI";
    case 0x303a:
      return "ESP32 USB";
    default:
      return "USB serial";
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
