/**
 * A simulated RFID reader board behind an in-memory SerialPortLike: it answers the setup protocol like the firmware
 * (campusfleet-rfid-reader main/link.c) and opens the sealed envelope with its own X25519 key. Used by the setup-flow
 * tests; the firmware itself is tested against the same vectors on the host.
 */
import crypto from "crypto";
import { openBase, x25519PublicKey } from "@/lib/device-setup/hpke";
import type { SerialPortLike, SerialReaderLike } from "@/lib/device-setup/serial";
import { setupProof } from "@/lib/rfid-reader/keys";
import {
  DEVICE_ERROR,
  FLAG,
  HPKE_INFO,
  MSG,
  WIFI_STATUS,
  bytesToUuid,
  decodeEnvelopeContent,
  decodeReaderLine,
  encodeCard,
  encodeDeviceError,
  encodeInfo,
  encodeProvisioned,
  encodeReaderFrame,
  encodeStatusReply,
  encodeWifiList,
  encodeWifiResult,
  readerLineSplitter,
} from "@/lib/rfid-reader/shared/protocol";
import { cursor, readU16, readU8, take } from "@/lib/device-setup/bytes";

export interface FakeBoardOptions {
  mac?: string;
  firmwareVersion?: string;
  /** Wi-Fi networks the board "sees" and their passwords. */
  networks?: Record<string, string>;
  /** Extra lines printed when the port opens (boot log, door display frames…). */
  bootLines?: string[];
  /** false = the board does not run the reader firmware (never answers frames). */
  readerFirmware?: boolean;
}

export function fakeReaderBoard(o: FakeBoardOptions = {}) {
  const state = {
    sk: crypto.randomBytes(32),
    mac: o.mac ?? "24:6F:28:AB:CD:EF",
    nonce: crypto.randomBytes(16),
    deviceKey: null as Buffer | null,
    busId: 0,
    busNumber: "",
    keyVersion: 0,
    apiBase: "",
    ssid: "",
    password: "",
    wifiConnected: false,
    serverOk: false,
    received: [] as number[],
  };
  const networks = o.networks ?? { "Bus37-WiFi": "bus37pass" };
  let pending: ((r: { value?: Uint8Array; done: boolean }) => void) | null = null;
  const outbox: Uint8Array[] = [];
  let open = false;

  const deliver = (bytes: Uint8Array) => {
    if (pending) {
      const p = pending;
      pending = null;
      p({ value: bytes, done: false });
    } else outbox.push(bytes);
  };
  const emit = (line: string) => deliver(new TextEncoder().encode(line.endsWith("\n") ? line : line + "\n"));
  const flags = () =>
    (state.deviceKey ? FLAG.SET_UP : 0) |
    FLAG.READER_OK |
    (state.ssid ? FLAG.WIFI_SAVED : 0) |
    (state.wifiConnected ? FLAG.WIFI_CONNECTED : 0) |
    FLAG.CLOCK_VALID |
    (state.serverOk ? FLAG.SERVER_OK : 0);

  const onLine = readerLineSplitter((line) => {
    if (o.readerFirmware === false) return;
    const f = decodeReaderLine(line);
    if (!f || !f.ok) return;
    state.received.push(f.type);
    const p = f.payload;
    switch (f.type) {
      case MSG.HELLO:
        emit(
          encodeInfo({
            protocol: 1,
            chip: 1,
            chipRevision: 301,
            mac: state.mac,
            publicKey: x25519PublicKey(state.sk),
            deviceNonce: state.nonce,
            hostNonce: p,
            flags: flags(),
            busId: state.busId,
            keyVersion: state.keyVersion,
            queueDepth: 0,
            firmwareVersion: o.firmwareVersion ?? "1.0.0",
            busNumber: state.busNumber,
            ssid: state.ssid,
          })
        );
        break;
      case MSG.PROVISION: {
        const c = cursor(p);
        readU16(c);
        const n = readU16(c);
        const env = take(c, n);
        const pt = openBase({ envelope: env, skR: state.sk, info: Buffer.from(HPKE_INFO) });
        if (!pt) return emit(encodeDeviceError(MSG.PROVISION, DEVICE_ERROR.SEAL_INVALID, "The key was not sealed for this board"));
        const e = decodeEnvelopeContent(pt);
        if (!e) return emit(encodeDeviceError(MSG.PROVISION, DEVICE_ERROR.BAD_PAYLOAD, "Bad envelope"));
        if (!Buffer.from(e.deviceNonce).equals(state.nonce)) return emit(encodeDeviceError(MSG.PROVISION, DEVICE_ERROR.NONCE_MISMATCH, "Made for an earlier connection"));
        if (e.mac !== state.mac) return emit(encodeDeviceError(MSG.PROVISION, DEVICE_ERROR.WRONG_DEVICE, "Made for another board"));
        Object.assign(state, { deviceKey: Buffer.from(e.deviceKey), busId: e.busId, busNumber: e.busNumber, keyVersion: e.keyVersion, apiBase: e.apiBase });
        const proof = setupProof(e.deviceKey, bytesToUuid(e.setupId), e.busId, e.keyVersion);
        state.nonce = crypto.randomBytes(16);
        emit(encodeProvisioned({ setupId: e.setupId, busId: e.busId, keyVersion: e.keyVersion, proof, deviceNonce: state.nonce }));
        // The uplink reports a few seconds later (accepted once the screen confirmed the key).
        if (state.wifiConnected) setTimeout(() => (state.serverOk = true), 30);
        break;
      }
      case MSG.WIFI_SET: {
        const c = cursor(p);
        const mode = readU8(c);
        const ssid = new TextDecoder().decode(take(c, readU8(c)));
        const password = new TextDecoder().decode(take(c, readU8(c)));
        if (mode === 1) {
          Object.assign(state, { ssid, password });
          return emit(encodeWifiResult({ status: WIFI_STATUS.SAVED_NOT_TESTED, saved: true, rssi: 0 }));
        }
        if (!(ssid in networks)) return emit(encodeWifiResult({ status: WIFI_STATUS.NOT_FOUND, saved: false, rssi: 0 }));
        if (networks[ssid] !== password) return emit(encodeWifiResult({ status: WIFI_STATUS.WRONG_PASSWORD, saved: false, rssi: 0 }));
        Object.assign(state, { ssid, password, wifiConnected: true });
        if (state.deviceKey) setTimeout(() => (state.serverOk = true), 30);
        emit(encodeWifiResult({ status: WIFI_STATUS.CONNECTED, saved: true, rssi: -58, ip: [192, 168, 43, 20] }));
        break;
      }
      case MSG.WIFI_SCAN:
        emit(encodeWifiList(Object.keys(networks).map((ssid, i) => ({ ssid, rssi: -50 - i * 10, secure: Boolean(networks[ssid]) }))));
        break;
      case MSG.STATUS:
        emit(
          encodeStatusReply({
            hostNonce: p,
            flags: flags(),
            busId: state.busId,
            keyVersion: state.keyVersion,
            queueDepth: 0,
            rssi: state.wifiConnected ? -58 : 0,
            lastServerCode: state.serverOk ? 200 : 0,
            lastServerAgeS: state.serverOk ? 1 : null,
            uptimeS: 42,
            timeMs: Date.now(),
          })
        );
        break;
      case MSG.FORGET:
        Object.assign(state, { sk: crypto.randomBytes(32), deviceKey: null, busId: 0, busNumber: "", keyVersion: 0, ssid: "", password: "", wifiConnected: false, serverOk: false });
        emit(encodeReaderFrame(MSG.FORGOTTEN, p));
        break;
      default:
        emit(encodeDeviceError(f.type, DEVICE_ERROR.UNSUPPORTED, "Unknown request"));
    }
  });

  const reader: SerialReaderLike = {
    read: () =>
      new Promise((resolve) => {
        if (!open) return resolve({ done: true });
        const next = outbox.shift();
        if (next) resolve({ value: next, done: false });
        else pending = resolve;
      }),
    releaseLock() {},
    async cancel() {
      if (pending) {
        const p = pending;
        pending = null;
        p({ done: true });
      }
    },
  };

  const port: SerialPortLike = {
    async open() {
      open = true;
      for (const l of ["ets Jun  8 2016 00:22:57", "I (312) main: CampusFleet RFID reader", ...(o.bootLines ?? [])]) emit(l);
    },
    async close() {
      open = false;
      await reader.cancel();
    },
    get readable() {
      return open ? { locked: false, getReader: () => reader } : null;
    },
    get writable() {
      return open
        ? {
            locked: false,
            getWriter: () => ({
              async write(chunk: Uint8Array) {
                onLine(chunk);
              },
              releaseLock() {},
              async close() {},
            }),
          }
        : null;
    },
    async setSignals() {},
    getInfo: () => ({ usbVendorId: 0x10c4, usbProductId: 0xea60 }),
  };

  return {
    port,
    state,
    /** A card presented while the setup screen is connected (CARD frame). */
    tapCard: (uid: string) => emit(encodeCard(uid)),
    /** Forget the nonce the host has seen (a reboot). */
    reboot: () => (state.nonce = crypto.randomBytes(16)),
  };
}
