/**
 * Talks to the RFID reader firmware over the serial port (frames from protocol.ts). One request at a time; card taps
 * arrive on their own (CARD frames) while a setup session is open. Pure TypeScript over SerialPortLike, shared by the
 * website and the CampusFleet Staff app.
 */
import { asciiBytes, bytesEqual, concatBytes } from "@/lib/device-setup/bytes";
import { sleep, type SerialPortLike, type SerialReaderLike } from "@/lib/device-setup/serial";
import {
  DOOR_DISPLAY_PREFIX,
  MSG,
  NONCE_BYTES,
  SERIAL_BAUD,
  WIFI_MODE,
  decodeCard,
  decodeDeviceError,
  decodeInfo,
  decodeProvisioned,
  decodeReaderLine,
  decodeStatusReply,
  decodeWifiList,
  decodeWifiResult,
  encodeForget,
  encodeHello,
  encodeProvision,
  encodeStatus,
  encodeWifiScan,
  encodeWifiSet,
  readerLineSplitter,
  type CardRead,
  type DeviceErrorReply,
  type Provisioned,
  type ReaderInfo,
  type ReaderStatus,
  type WifiNetwork,
  type WifiResult,
} from "./protocol";

export interface ReaderLink {
  /** HELLO every 500 ms until INFO arrives; null after `timeoutMs`. */
  hello(timeoutMs?: number): Promise<ReaderInfo | null>;
  provision(envelope: Uint8Array, elapsedMs: number, timeoutMs?: number): Promise<Provisioned>;
  /** Saves the bus Wi-Fi. Mode TEST tries it first (up to 15 s on the board) and saves only when it connects. */
  setWifi(ssid: string, password: string, mode?: number, timeoutMs?: number): Promise<WifiResult>;
  scanWifi(timeoutMs?: number): Promise<WifiNetwork[]>;
  status(timeoutMs?: number): Promise<ReaderStatus>;
  /** Erases the bus, key and Wi-Fi and makes a new board key pair. */
  forget(timeoutMs?: number): Promise<void>;
  /** Card taps during the setup session. Returns an unsubscribe function. */
  onCard(listener: (card: CardRead) => void): () => void;
  /** True once a line of the door display firmware was seen on this port. */
  sawDoorDisplay(): boolean;
  close(): Promise<void>;
}

/** Thrown when the board answers with an ERROR frame, or does not answer. */
export type LinkError = Error & { device?: DeviceErrorReply; timeout?: boolean };

const linkError = (message: string, extra: Partial<LinkError> = {}): LinkError => Object.assign(new Error(message), extra);

export function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.getRandomValues) return c.getRandomValues(out);
  // Only used as request ids (matching replies), never as key material.
  for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
}

interface Waiter {
  requestType: number;
  accept: (type: number, payload: Uint8Array) => boolean;
  resolve: (v: { type: number; payload: Uint8Array }) => void;
}

export async function openReaderLink(port: SerialPortLike, opts: { onLog?: (line: string) => void; baudRate?: number } = {}): Promise<ReaderLink> {
  await port.open({ baudRate: opts.baudRate ?? SERIAL_BAUD, bufferSize: 4096 });
  let waiter: Waiter | null = null;
  let closed = false;
  let reader: SerialReaderLike | null = null;
  let doorDisplay = false;
  const cardListeners = new Set<(card: CardRead) => void>();

  const onLine = readerLineSplitter((line) => {
    const f = decodeReaderLine(line);
    if (f === null) {
      if (line.startsWith(DOOR_DISPLAY_PREFIX)) doorDisplay = true;
      else if (line.trim()) opts.onLog?.(line.replace(/\r$/, ""));
      return;
    }
    if (!f.ok) return;
    if (f.type === MSG.CARD) {
      const card = decodeCard(f.payload);
      if (card) cardListeners.forEach((l) => l(card));
      return;
    }
    if (!waiter) return;
    const w = waiter;
    if (f.type === MSG.ERROR) {
      const e = decodeDeviceError(f.payload);
      if (!e || e.requestType !== w.requestType) return;
    } else if (!w.accept(f.type, f.payload)) {
      return;
    }
    waiter = null;
    w.resolve({ type: f.type, payload: f.payload });
  });

  const loop = (async () => {
    while (!closed && port.readable) {
      reader = port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value?.length) onLine(value);
        }
      } catch {
        // Port lost (unplugged) or cancelled by close().
      } finally {
        reader.releaseLock();
        reader = null;
      }
      if (closed) break;
      await sleep(20);
    }
  })();

  async function write(line: string) {
    if (!port.writable) throw linkError("The reader is not connected.");
    const w = port.writable.getWriter();
    try {
      // One write per frame, so a frame never reaches the board in two pieces with something else between.
      await w.write(concatBytes(asciiBytes(line.slice(0, -1))!, Uint8Array.of(0x0a)));
    } finally {
      w.releaseLock();
    }
  }

  // One request at a time on the wire: later requests wait for the earlier ones to finish.
  let queue: Promise<unknown> = Promise.resolve();
  function request(requestType: number, accept: Waiter["accept"], timeoutMs: number, send: () => Promise<void>, resendEveryMs = 0) {
    const run = () => (closed ? Promise.reject(linkError("The reader is not connected.")) : requestNow(requestType, accept, timeoutMs, send, resendEveryMs));
    const p = queue.then(run, run);
    queue = p.catch(() => undefined);
    return p;
  }

  function requestNow(requestType: number, accept: Waiter["accept"], timeoutMs: number, send: () => Promise<void>, resendEveryMs: number) {
    return new Promise<{ type: number; payload: Uint8Array }>((resolve, reject) => {
      let resend: ReturnType<typeof setInterval> | null = null;
      const stop = () => {
        clearTimeout(timer);
        if (resend) clearInterval(resend);
      };
      const done = (v: { type: number; payload: Uint8Array }) => {
        stop();
        resolve(v);
      };
      const timer = setTimeout(() => {
        stop();
        if (waiter?.resolve === done) waiter = null;
        reject(linkError("The reader did not answer.", { timeout: true }));
      }, timeoutMs);
      waiter = { accept, requestType, resolve: done };
      send().catch((e) => {
        stop();
        waiter = null;
        reject(e);
      });
      if (resendEveryMs) resend = setInterval(() => void send().catch(() => {}), resendEveryMs);
    });
  }

  function errorOf(type: number, payload: Uint8Array): LinkError | null {
    if (type !== MSG.ERROR) return null;
    const e = decodeDeviceError(payload)!;
    return linkError(e.message || e.name, { device: e });
  }

  async function ask<T>(requestType: number, replyType: number, decode: (p: Uint8Array) => T | null, timeoutMs: number, send: () => Promise<void>, resendEveryMs = 0) {
    const r = await request(requestType, (type, payload) => type === replyType && decode(payload) !== null, timeoutMs, send, resendEveryMs);
    const err = errorOf(r.type, r.payload);
    if (err) throw err;
    return decode(r.payload)!;
  }

  return {
    async hello(timeoutMs = 8000) {
      const nonce = randomBytes(NONCE_BYTES);
      try {
        const r = await request(
          MSG.HELLO,
          (type, payload) => {
            if (type !== MSG.INFO) return false;
            const info = decodeInfo(payload);
            return Boolean(info && bytesEqual(info.hostNonce, nonce));
          },
          timeoutMs,
          () => write(encodeHello(nonce)),
          500
        );
        const err = errorOf(r.type, r.payload);
        if (err) throw err;
        return decodeInfo(r.payload);
      } catch (e) {
        if ((e as LinkError).timeout) return null;
        throw e;
      }
    },

    provision(envelope, elapsedMs, timeoutMs = 8000) {
      return ask(MSG.PROVISION, MSG.PROVISIONED, decodeProvisioned, timeoutMs, () => write(encodeProvision(elapsedMs, envelope)));
    },

    setWifi(ssid, password, mode = WIFI_MODE.TEST, timeoutMs = 30000) {
      return ask(MSG.WIFI_SET, MSG.WIFI_RESULT, decodeWifiResult, timeoutMs, () => write(encodeWifiSet(mode, ssid, password)));
    },

    scanWifi(timeoutMs = 12000) {
      return ask(MSG.WIFI_SCAN, MSG.WIFI_LIST, decodeWifiList, timeoutMs, () => write(encodeWifiScan()));
    },

    async status(timeoutMs = 4000) {
      const nonce = randomBytes(NONCE_BYTES);
      const decode = (p: Uint8Array) => {
        const s = decodeStatusReply(p);
        return s && bytesEqual(s.hostNonce, nonce) ? s : null;
      };
      return ask(MSG.STATUS, MSG.STATUS_REPLY, decode, timeoutMs, () => write(encodeStatus(nonce)), 1000);
    },

    async forget(timeoutMs = 8000) {
      const nonce = randomBytes(NONCE_BYTES);
      const decode = (p: Uint8Array) => (p.length === NONCE_BYTES && bytesEqual(p, nonce) ? p : null);
      await ask(MSG.FORGET, MSG.FORGOTTEN, decode, timeoutMs, () => write(encodeForget(nonce)));
    },

    onCard(listener) {
      cardListeners.add(listener);
      return () => cardListeners.delete(listener);
    },

    sawDoorDisplay: () => doorDisplay,

    async close() {
      if (closed) return;
      closed = true;
      cardListeners.clear();
      try {
        await (reader as SerialReaderLike | null)?.cancel();
      } catch {
        // already released
      }
      await Promise.race([loop, sleep(1500)]);
      try {
        await port.close();
      } catch {
        // already closed (unplugged)
      }
    },
  };
}
