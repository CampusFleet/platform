/**
 * Talks to the door display firmware over the serial port (frames from protocol.ts). One request at a time.
 * Pure TypeScript over SerialPortLike, shared by the website, the desktop app and the CampusFleet Staff app.
 */
import { asciiBytes, bytesEqual, concatBytes } from "./bytes";
import {
  MSG,
  NONCE_BYTES,
  SERIAL_BAUD,
  createLineSplitter,
  decodeDeviceError,
  decodeFrameLine,
  decodeInfo,
  decodeProvisioned,
  decodeStatusReply,
  encodeHello,
  encodeProvision,
  encodeStatus,
  type DeviceErrorReply,
  type DeviceInfo,
  type Provisioned,
  type StatusReply,
} from "./protocol";
import type { SerialPortLike, SerialReaderLike } from "./serial";

export interface DisplayLink {
  /** HELLO every 500 ms until INFO arrives; null after `timeoutMs`. */
  hello(timeoutMs?: number): Promise<DeviceInfo | null>;
  provision(envelope: Uint8Array, elapsedMs: number, timeoutMs?: number): Promise<Provisioned>;
  status(timeoutMs?: number): Promise<StatusReply>;
  close(): Promise<void>;
}

/** Thrown when the board answers with an ERROR frame, or does not answer. */
export type LinkError = Error & { device?: DeviceErrorReply; timeout?: boolean };

const linkError = (message: string, extra: Partial<LinkError> = {}): LinkError => Object.assign(new Error(message), extra);

export function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.getRandomValues) return c.getRandomValues(out);
  // Only used for HELLO / STATUS request ids (matching replies), never as key material.
  for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface Waiter {
  accept: (type: number, payload: Uint8Array) => boolean;
  requestType: number;
  resolve: (v: { type: number; payload: Uint8Array }) => void;
}

export async function openDisplayLink(port: SerialPortLike, opts: { onLog?: (line: string) => void; baudRate?: number } = {}): Promise<DisplayLink> {
  await port.open({ baudRate: opts.baudRate ?? SERIAL_BAUD, bufferSize: 4096 });
  let waiter: Waiter | null = null;
  let closed = false;
  let reader: SerialReaderLike | null = null;

  const onLine = createLineSplitter((line) => {
    const f = decodeFrameLine(line);
    if (f === null) {
      if (line.trim()) opts.onLog?.(line);
      return;
    }
    if (!f.ok || !waiter) return;
    const w = waiter;
    const isError = f.type === MSG.ERROR;
    if (isError) {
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
      if (!closed) await sleep(20);
      else break;
    }
  })();

  async function write(line: string) {
    if (!port.writable) throw linkError("The board is not connected.");
    const w = port.writable.getWriter();
    try {
      // One write per frame, so a frame never reaches the board in two pieces with something else between.
      await w.write(concatBytes(asciiBytes(line.slice(0, -1))!, Uint8Array.of(0x0a)));
    } finally {
      w.releaseLock();
    }
  }

  function request(requestType: number, accept: Waiter["accept"], timeoutMs: number, send: () => Promise<void>, resendEveryMs = 0) {
    return new Promise<{ type: number; payload: Uint8Array }>((resolve, reject) => {
      let resend: ReturnType<typeof setInterval> | null = null;
      const timer = setTimeout(() => {
        if (resend) clearInterval(resend);
        if (waiter?.resolve === done) waiter = null;
        reject(linkError("The board did not answer.", { timeout: true }));
      }, timeoutMs);
      const done = (v: { type: number; payload: Uint8Array }) => {
        clearTimeout(timer);
        if (resend) clearInterval(resend);
        resolve(v);
      };
      waiter = { accept, requestType, resolve: done };
      send().catch((e) => {
        clearTimeout(timer);
        if (resend) clearInterval(resend);
        waiter = null;
        reject(e);
      });
      if (resendEveryMs) resend = setInterval(() => void send().catch(() => {}), resendEveryMs);
    });
  }

  function deviceErrorFrom(type: number, payload: Uint8Array): LinkError | null {
    if (type !== MSG.ERROR) return null;
    const e = decodeDeviceError(payload)!;
    return linkError(e.message || e.name, { device: e });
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
        const err = deviceErrorFrom(r.type, r.payload);
        if (err) throw err;
        return decodeInfo(r.payload);
      } catch (e) {
        if ((e as LinkError).timeout) return null;
        throw e;
      }
    },

    async provision(envelope, elapsedMs, timeoutMs = 8000) {
      const r = await request(MSG.PROVISION, (type, payload) => type === MSG.PROVISIONED && decodeProvisioned(payload) !== null, timeoutMs, () =>
        write(encodeProvision(elapsedMs, envelope))
      );
      const err = deviceErrorFrom(r.type, r.payload);
      if (err) throw err;
      return decodeProvisioned(r.payload)!;
    },

    async status(timeoutMs = 4000) {
      const nonce = randomBytes(NONCE_BYTES);
      const r = await request(
        MSG.STATUS,
        (type, payload) => {
          if (type !== MSG.STATUS_REPLY) return false;
          const s = decodeStatusReply(payload);
          return Boolean(s && bytesEqual(s.hostNonce, nonce));
        },
        timeoutMs,
        () => write(encodeStatus(nonce)),
        1000
      );
      const err = deviceErrorFrom(r.type, r.payload);
      if (err) throw err;
      return decodeStatusReply(r.payload)!;
    },

    async close() {
      if (closed) return;
      closed = true;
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
