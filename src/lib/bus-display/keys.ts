import crypto from "crypto";
import { HPKE_INFO, STEP_SECONDS, encodeEnvelopeContent, uuidToBytes } from "./shared/protocol";
import { toBase64Url } from "./shared/bytes";
import { deriveKeyPair, sealAuth } from "./hpke";

/**
 * Key material for the bus door displays (docs/PROTOCOL.md in campusfleet-bus-display, "Who holds what").
 * SERVER-ONLY. Everything comes from one env secret, BUS_DISPLAY_SECRET; no key is stored in the database.
 *   seal key pair  = HPKE DeriveKeyPair(HKDF(secret, "campusfleet/bus-display/seal/v1"))   (public half is in the firmware)
 *   key master     = HKDF(secret, "campusfleet/bus-display/key-master/v1")
 *   bus key        = HMAC(key master, "CFLEET-DISPLAY-KEY:v1:<busId>:<keyVersion>")[0..16]
 * Never import this module from a "use client" component.
 */

const SEAL_LABEL = "campusfleet/bus-display/seal/v1";
const MASTER_LABEL = "campusfleet/bus-display/key-master/v1";

export function busDisplaySecret(): Buffer {
  const s = process.env.BUS_DISPLAY_SECRET || "";
  if (s.length < 32) throw new Error("BUS_DISPLAY_SECRET must be set (32+ characters) to set up bus door displays.");
  return Buffer.from(s, "utf8");
}

const hkdf32 = (ikm: Buffer, info: string) => Buffer.from(crypto.hkdfSync("sha256", ikm, Buffer.alloc(0), Buffer.from(info, "utf8"), 32));

export function sealKeyPair(secret: Buffer = busDisplaySecret()) {
  return deriveKeyPair(hkdf32(secret, SEAL_LABEL));
}

/** The public key the firmware must trust (base64url, 43 characters). */
export const sealPublicKeyB64 = (secret?: Buffer) => toBase64Url(sealKeyPair(secret).pk);

export function busKey(busId: number | string, keyVersion: number, secret: Buffer = busDisplaySecret()): Buffer {
  if (!Number.isInteger(keyVersion) || keyVersion < 1) throw new RangeError("key version must be a positive integer");
  return crypto
    .createHmac("sha256", hkdf32(secret, MASTER_LABEL))
    .update(`CFLEET-DISPLAY-KEY:v1:${busId}:${keyVersion}`)
    .digest()
    .subarray(0, 16);
}

/** The bus key as the firmware uses it: 32 lowercase hex characters, used as the HMAC key bytes. */
export const busKeyHex = (busId: number | string, keyVersion: number, secret?: Buffer) => busKey(busId, keyVersion, secret).toString("hex");

/** Same algorithm as the legacy rolling QR: HMAC(keyHex, "CFLEET:<busId>:<block>"), first 8 bytes, upper hex. */
export function displayToken(keyHex: string, busId: number | string, block: number): string {
  return crypto.createHmac("sha256", keyHex).update(`CFLEET:${busId}:${block}`).digest().subarray(0, 8).toString("hex").toUpperCase();
}

/** What the board sends back after storing the key (PROVISIONED.proof), 16 bytes. */
export function setupProof(keyHex: string, provisionId: string, busId: number | string, keyVersion: number): Buffer {
  const idHex = Buffer.from(uuidToBytes(provisionId)).toString("hex");
  return crypto.createHmac("sha256", keyHex).update(`CFLEET-ACK:${idHex}:${busId}:${keyVersion}`).digest().subarray(0, 16);
}

export function proofMatches(expected: Buffer, presentedHex: string): boolean {
  if (!/^[0-9a-f]{32}$/i.test(presentedHex)) return false;
  return crypto.timingSafeEqual(expected, Buffer.from(presentedHex, "hex"));
}

/** Seal the bus key for one board. `ikmE` is for test vectors only. */
export function sealSetupEnvelope(
  input: {
    provisionId: string;
    devicePublicKey: Uint8Array;
    deviceNonce: Uint8Array;
    busId: number;
    keyVersion: number;
    busNumber: string;
    serverTimeMs: number;
  },
  opts: { secret?: Buffer; ikmE?: Uint8Array } = {}
): Buffer {
  const secret = opts.secret ?? busDisplaySecret();
  const plaintext = encodeEnvelopeContent({
    provisionId: uuidToBytes(input.provisionId),
    deviceNonce: input.deviceNonce,
    busId: input.busId,
    keyVersion: input.keyVersion,
    busKey: busKey(input.busId, input.keyVersion, secret),
    serverTimeMs: input.serverTimeMs,
    stepSeconds: STEP_SECONDS,
    busNumber: input.busNumber,
  });
  return sealAuth({ pkR: input.devicePublicKey, skS: sealKeyPair(secret).sk, info: Buffer.from(HPKE_INFO, "utf8"), plaintext, ikmE: opts.ikmE });
}
