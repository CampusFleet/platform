import crypto from "crypto";
import { deriveDeviceKey, normalizeMac } from "@/lib/gate/device-auth";
import { sealBase } from "@/lib/device-setup/hpke";
import { HPKE_INFO, encodeEnvelopeContent, uuidToBytes } from "./shared/protocol";

/**
 * Key material for the RFID readers (CampusFleet/campusfleet-rfid-reader docs/PROTOCOL.md "Who holds what").
 * SERVER-ONLY. Never import this module from a "use client" component.
 *
 *   device key  = HMAC(GATE_DEVICE_MASTER_KEY, "<MAC>:<key version>")  (src/lib/gate/device-auth.ts, never stored)
 *   signing key = lowercase hex of the device key, used as ASCII bytes (what authenticateDevice already checks)
 *   envelope    = HPKE Base seal of the device key to the board's own X25519 public key: only that board can open it,
 *                 the setup screen only forwards bytes.
 */

/** The reader's device key as 32 raw bytes (the hex form is the HMAC key every signed request uses). */
export function readerDeviceKey(mac: string, keyVersion: number, master?: string): Buffer {
  if (!Number.isInteger(keyVersion) || keyVersion < 1) throw new RangeError("key version must be a positive integer");
  return Buffer.from(deriveDeviceKey(normalizeMac(mac), keyVersion, master), "hex");
}

/** PROVISIONED.proof: HMAC(hex(deviceKey), "CFLEET-RFID-ACK:<hex(setupId)>:<busId>:<keyVersion>"), 16 bytes. */
export function setupProof(deviceKey: Uint8Array, setupId: string, busId: number, keyVersion: number): Buffer {
  const idHex = Buffer.from(uuidToBytes(setupId)).toString("hex");
  return crypto
    .createHmac("sha256", Buffer.from(deviceKey).toString("hex"))
    .update(`CFLEET-RFID-ACK:${idHex}:${busId}:${keyVersion}`)
    .digest()
    .subarray(0, 16);
}

export function proofMatches(expected: Buffer, presentedHex: string): boolean {
  if (!/^[0-9a-f]{32}$/i.test(presentedHex)) return false;
  return crypto.timingSafeEqual(expected, Buffer.from(presentedHex, "hex"));
}

export interface ReaderEnvelopeInput {
  setupId: string;
  mac: string;
  devicePublicKey: Uint8Array;
  deviceNonce: Uint8Array;
  busId: number;
  busNumber: string;
  keyVersion: number;
  apiBase: string;
  serverTimeMs: number;
}

/** Seals the reader's settings and device key for one board. `ikmE` and `master` are for test vectors only. */
export function sealReaderEnvelope(input: ReaderEnvelopeInput, opts: { master?: string; ikmE?: Uint8Array } = {}): Buffer {
  const deviceKey = readerDeviceKey(input.mac, input.keyVersion, opts.master);
  try {
    const plaintext = encodeEnvelopeContent({
      setupId: uuidToBytes(input.setupId),
      mac: normalizeMac(input.mac),
      deviceNonce: input.deviceNonce,
      busId: input.busId,
      keyVersion: input.keyVersion,
      deviceKey,
      serverTimeMs: input.serverTimeMs,
      busNumber: input.busNumber,
      apiBase: input.apiBase,
    });
    return sealBase({ pkR: input.devicePublicKey, info: Buffer.from(HPKE_INFO, "utf8"), plaintext, ikmE: opts.ikmE });
  } finally {
    deviceKey.fill(0);
  }
}
