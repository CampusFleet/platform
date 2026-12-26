import crypto from "crypto";
import { deriveKeyPair, openAuth } from "@/lib/bus-display/hpke";
import { displayToken } from "@/lib/bus-display/keys";
import { asciiBytes, concatBytes, toHex } from "@/lib/bus-display/shared/bytes";
import {
  DEVICE_ERROR,
  FLAG,
  HPKE_INFO,
  MSG,
  createLineSplitter,
  decodeEnvelopeContent,
  decodeFrameLine,
  displayCodeText,
  encodeDeviceError,
  encodeInfo,
  encodeProvisioned,
  encodeStatusReply,
} from "@/lib/bus-display/shared/protocol";
import type { SerialPortLike } from "@/lib/bus-display/shared/serial";

/**
 * A door display board in memory: speaks protocol v1 over a SerialPortLike, the way the firmware does
 * (campusfleet-bus-display components/cf_core). Used to test link.ts and setup-flow.ts end to end.
 */
export interface FakeBoardOptions {
  serverSealPublicKey: Uint8Array;
  firmwareVersion?: string;
  clockFound?: boolean;
  /** Board clock minus real time. */
  clockOffsetMs?: number;
  /** Lines the board prints that are not frames (boot log). */
  noise?: boolean;
  now?: () => number;
  /** Ignores everything (a board without the display firmware). */
  silent?: boolean;
}

export function createFakeBoard(opts: FakeBoardOptions) {
  const now = opts.now ?? (() => Date.now());
  const device = deriveKeyPair(crypto.randomBytes(32));
  const state = {
    nonce: crypto.randomBytes(16),
    clockOffsetMs: opts.clockOffsetMs ?? 0,
    bus: null as null | { busId: number; keyVersion: number; keyHex: string; busNumber: string },
    opens: 0,
  };
  let queue: Uint8Array[] = [];
  let wake: (() => void) | null = null;
  let open = false;
  const emit = (line: string) => {
    queue.push(asciiBytes(line.slice(0, -1)) ? concatBytes(asciiBytes(line.slice(0, -1))!, Uint8Array.of(10)) : new Uint8Array(0));
    wake?.();
  };
  const flags = () => (state.bus ? FLAG.SET_UP : 0) | (opts.clockFound === false ? 0 : FLAG.CLOCK_FOUND | FLAG.CLOCK_VALID) | FLAG.SCREEN;
  const boardTime = () => now() + state.clockOffsetMs;

  const onLine = createLineSplitter((line) => {
    const f = decodeFrameLine(line);
    if (!f || !f.ok) return;
    if (f.type === MSG.HELLO && f.payload.length === 16) {
      if (opts.noise) emit("I (812) cf_app: hello from the boot log\n");
      emit(
        encodeInfo({
          protocol: 1,
          chip: 1,
          chipRevision: 301,
          mac: "24:6F:28:AA:BB:CC",
          publicKey: device.pk,
          deviceNonce: state.nonce,
          hostNonce: f.payload,
          flags: flags(),
          busId: state.bus?.busId ?? 0,
          keyVersion: state.bus?.keyVersion ?? 0,
          timeMs: boardTime(),
          firmwareVersion: opts.firmwareVersion ?? "1.0.0",
          busNumber: state.bus?.busNumber ?? "",
        })
      );
    } else if (f.type === MSG.PROVISION) {
      const elapsed = (f.payload[0] << 8) | f.payload[1];
      const envLen = (f.payload[2] << 8) | f.payload[3];
      const envelope = f.payload.subarray(4);
      if (envelope.length !== envLen) return emit(encodeDeviceError(MSG.PROVISION, DEVICE_ERROR.BAD_PAYLOAD, "Bad length"));
      const pt = openAuth({ envelope, skR: device.sk, pkS: opts.serverSealPublicKey, info: Buffer.from(HPKE_INFO) });
      const content = pt ? decodeEnvelopeContent(pt) : null;
      if (!content) return emit(encodeDeviceError(MSG.PROVISION, DEVICE_ERROR.SEAL_INVALID, "Not sealed for this board"));
      if (!Buffer.from(content.deviceNonce).equals(state.nonce)) return emit(encodeDeviceError(MSG.PROVISION, DEVICE_ERROR.NONCE_MISMATCH, "Old envelope"));
      if (opts.clockFound === false) return emit(encodeDeviceError(MSG.PROVISION, DEVICE_ERROR.CLOCK, "Clock module not found"));
      const keyHex = toHex(content.busKey);
      state.bus = { busId: content.busId, keyVersion: content.keyVersion, keyHex, busNumber: content.busNumber };
      state.clockOffsetMs = content.serverTimeMs + Math.min(elapsed, 10_000) - now();
      state.nonce = crypto.randomBytes(16);
      const idHex = toHex(content.provisionId);
      const proof = crypto.createHmac("sha256", keyHex).update(`CFLEET-ACK:${idHex}:${content.busId}:${content.keyVersion}`).digest().subarray(0, 16);
      emit(encodeProvisioned({ provisionId: content.provisionId, busId: content.busId, keyVersion: content.keyVersion, proof, timeMs: boardTime(), flags: flags(), deviceNonce: state.nonce }));
    } else if (f.type === MSG.STATUS && f.payload.length === 16) {
      const block = Math.floor(boardTime() / 2000);
      const code = state.bus ? displayCodeText(state.bus.busId, block, displayToken(state.bus.keyHex, state.bus.busId, block)) : "";
      emit(encodeStatusReply({ hostNonce: f.payload, flags: flags(), busId: state.bus?.busId ?? 0, keyVersion: state.bus?.keyVersion ?? 0, timeMs: boardTime(), temperatureC: 24.25, code }));
    } else {
      emit(encodeDeviceError(f.type, DEVICE_ERROR.UNSUPPORTED, "Unknown message"));
    }
  });

  const port: SerialPortLike = {
    async open() {
      if (open) throw new Error("already open");
      open = true;
      state.opens++;
      queue = [];
    },
    async close() {
      open = false;
      wake?.();
    },
    get readable() {
      if (!open) return null;
      let locked = false;
      return {
        get locked() {
          return locked;
        },
        getReader() {
          locked = true;
          let cancelled = false;
          return {
            async read() {
              while (!cancelled && open && queue.length === 0) await new Promise<void>((r) => (wake = r));
              wake = null;
              if (cancelled || !open) return { done: true };
              return { value: queue.shift(), done: false };
            },
            releaseLock() {
              locked = false;
            },
            async cancel() {
              cancelled = true;
              wake?.();
            },
          };
        },
      };
    },
    get writable() {
      if (!open) return null;
      return {
        locked: false,
        getWriter: () => ({
          async write(chunk: Uint8Array) {
            if (!opts.silent) setTimeout(() => onLine(chunk), 1);
          },
          releaseLock() {},
          async close() {},
        }),
      };
    },
    async setSignals() {},
    getInfo: () => ({ usbVendorId: 0x10c4, usbProductId: 0xea60 }),
  };

  return { port, state, devicePublicKey: device.pk };
}
