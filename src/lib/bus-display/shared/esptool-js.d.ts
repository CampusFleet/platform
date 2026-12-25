/**
 * Types for esptool-js's single-file build (`esptool-js/bundle.js`, Apache-2.0, Espressif). The setup screens import
 * that file because it has the flasher stubs built in (the package's lib/ build loads them with JSON import
 * attributes, which the Staff app's bundler does not support). Only the parts flasher.ts uses are declared.
 */
declare module "esptool-js/bundle.js" {
  export interface IEspLoaderTerminal {
    clean(): void;
    writeLine(data: string): void;
    write(data: string): void;
  }

  export class Transport {
    constructor(device: unknown, tracing?: boolean, enableSlipReader?: boolean);
    disconnect(): Promise<void>;
  }

  export interface LoaderOptions {
    transport: Transport;
    baudrate: number;
    romBaudrate?: number;
    terminal?: IEspLoaderTerminal;
    debugLogging?: boolean;
  }

  export class ESPLoader {
    constructor(options: LoaderOptions);
    chip: { CHIP_NAME: string; readMac(loader: ESPLoader): Promise<string> };
    main(mode?: "default_reset" | "usb_reset" | "no_reset" | "no_reset_no_sync"): Promise<string>;
    writeFlash(options: {
      fileArray: { data: Uint8Array; address: number }[];
      flashMode: "keep";
      flashFreq: "keep";
      flashSize: "keep";
      eraseAll: boolean;
      compress: boolean;
      reportProgress?: (fileIndex: number, written: number, total: number) => void;
    }): Promise<void>;
    after(mode?: "hard_reset" | "soft_reset" | "no_reset" | "no_reset_stub"): Promise<void>;
  }
}
