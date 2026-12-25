import crypto from "crypto";

/**
 * HPKE (RFC 9180), the one suite the door display uses:
 *   mode Auth (0x02), DHKEM(X25519, HKDF-SHA256) (0x0020), HKDF-SHA256 (0x0001), AES-128-GCM (0x0001), single shot.
 * Server-only (Node crypto). Tested against RFC 9180 appendix A.1.3 in src/test/bus-display-crypto.test.ts; the
 * firmware's open() is tested against the same vectors (campusfleet-bus-display/docs/test-vectors).
 */

const KEM_ID = 0x0020;
const KDF_ID = 0x0001;
const AEAD_ID = 0x0001;
export const MODE_AUTH = 0x02;
const NH = 32;
const NK = 16;
const NN = 12;
const NT = 16;
export const NPK = 32;

const EMPTY = Buffer.alloc(0);
const text = (s: string) => Buffer.from(s, "utf8");

function i2osp(n: number, width: number): Buffer {
  const b = Buffer.alloc(width);
  for (let i = width - 1; i >= 0; i--) {
    b[i] = n & 0xff;
    n = Math.floor(n / 256);
  }
  return b;
}

const KEM_SUITE = Buffer.concat([text("KEM"), i2osp(KEM_ID, 2)]);
const HPKE_SUITE = Buffer.concat([text("HPKE"), i2osp(KEM_ID, 2), i2osp(KDF_ID, 2), i2osp(AEAD_ID, 2)]);

/** HKDF-Extract (RFC 5869); an empty salt means HashLen zero bytes. */
function extract(salt: Buffer, ikm: Buffer): Buffer {
  return crypto.createHmac("sha256", salt.length ? salt : Buffer.alloc(NH)).update(ikm).digest();
}

/** HKDF-Expand (RFC 5869). */
function expand(prk: Buffer, info: Buffer, length: number): Buffer {
  const blocks: Buffer[] = [];
  let t: Buffer = EMPTY;
  for (let i = 1; blocks.length * NH < length; i++) {
    t = crypto.createHmac("sha256", prk).update(Buffer.concat([t, info, Buffer.of(i)])).digest();
    blocks.push(t);
  }
  return Buffer.concat(blocks).subarray(0, length);
}

const labeledExtract = (suite: Buffer, salt: Buffer, label: string, ikm: Buffer) =>
  extract(salt, Buffer.concat([text("HPKE-v1"), suite, text(label), ikm]));

const labeledExpand = (suite: Buffer, prk: Buffer, label: string, info: Buffer, length: number) =>
  expand(prk, Buffer.concat([i2osp(length, 2), text("HPKE-v1"), suite, text(label), info]), length);

// X25519 keys as raw 32-byte strings (RFC 7748), wrapped in the fixed DER headers Node needs.
const PKCS8_X25519 = Buffer.from("302e020100300506032b656e04220420", "hex");
const SPKI_X25519 = Buffer.from("302a300506032b656e032100", "hex");

const privateKeyObject = (sk: Uint8Array) =>
  crypto.createPrivateKey({ key: Buffer.concat([PKCS8_X25519, Buffer.from(sk)]), format: "der", type: "pkcs8" });

const publicKeyObject = (pk: Uint8Array) =>
  crypto.createPublicKey({ key: Buffer.concat([SPKI_X25519, Buffer.from(pk)]), format: "der", type: "spki" });

export function x25519PublicKey(sk: Uint8Array): Buffer {
  if (sk.length !== 32) throw new RangeError("X25519 private key must be 32 bytes");
  const der = crypto.createPublicKey(privateKeyObject(sk)).export({ format: "der", type: "spki" }) as Buffer;
  return Buffer.from(der.subarray(der.length - NPK));
}

function dh(sk: Uint8Array, pk: Uint8Array): Buffer {
  if (pk.length !== NPK) throw new RangeError("X25519 public key must be 32 bytes");
  const out = crypto.diffieHellman({ privateKey: privateKeyObject(sk), publicKey: publicKeyObject(pk) });
  // RFC 9180 §7.1.4: an all-zero shared value (small-order point) must be rejected.
  if (out.every((b) => b === 0)) throw new Error("X25519 produced an all-zero shared secret");
  return out;
}

/** RFC 9180 §7.1.3 DeriveKeyPair for X25519. */
export function deriveKeyPair(ikm: Uint8Array): { sk: Buffer; pk: Buffer } {
  const dkpPrk = labeledExtract(KEM_SUITE, EMPTY, "dkp_prk", Buffer.from(ikm));
  const sk = labeledExpand(KEM_SUITE, dkpPrk, "sk", EMPTY, 32);
  return { sk, pk: x25519PublicKey(sk) };
}

function extractAndExpand(dhValue: Buffer, kemContext: Buffer): Buffer {
  const eaePrk = labeledExtract(KEM_SUITE, EMPTY, "eae_prk", dhValue);
  return labeledExpand(KEM_SUITE, eaePrk, "shared_secret", kemContext, 32);
}

interface Context {
  sharedSecret: Buffer;
  key: Buffer;
  baseNonce: Buffer;
  exporterSecret: Buffer;
}

function keySchedule(mode: number, sharedSecret: Buffer, info: Buffer): Context {
  const pskIdHash = labeledExtract(HPKE_SUITE, EMPTY, "psk_id_hash", EMPTY);
  const infoHash = labeledExtract(HPKE_SUITE, EMPTY, "info_hash", info);
  const ctx = Buffer.concat([Buffer.of(mode), pskIdHash, infoHash]);
  const secret = labeledExtract(HPKE_SUITE, sharedSecret, "secret", EMPTY);
  return {
    sharedSecret,
    key: labeledExpand(HPKE_SUITE, secret, "key", ctx, NK),
    baseNonce: labeledExpand(HPKE_SUITE, secret, "base_nonce", ctx, NN),
    exporterSecret: labeledExpand(HPKE_SUITE, secret, "exp", ctx, NH),
  };
}

/** AuthEncap + KeySchedule. `ikmE` makes the ephemeral key fixed (test vectors only). */
export function setupAuthSender(pkR: Uint8Array, skS: Uint8Array, info: Uint8Array, ikmE?: Uint8Array): Context & { enc: Buffer } {
  const eph = ikmE ? deriveKeyPair(ikmE) : deriveKeyPair(crypto.randomBytes(32));
  const pkS = x25519PublicKey(skS);
  const dhValue = Buffer.concat([dh(eph.sk, pkR), dh(skS, pkR)]);
  const kemContext = Buffer.concat([eph.pk, Buffer.from(pkR), pkS]);
  return { ...keySchedule(MODE_AUTH, extractAndExpand(dhValue, kemContext), Buffer.from(info)), enc: eph.pk };
}

export function setupAuthReceiver(enc: Uint8Array, skR: Uint8Array, pkS: Uint8Array, info: Uint8Array): Context {
  const pkR = x25519PublicKey(skR);
  const dhValue = Buffer.concat([dh(skR, enc), dh(skR, pkS)]);
  const kemContext = Buffer.concat([Buffer.from(enc), pkR, Buffer.from(pkS)]);
  return keySchedule(MODE_AUTH, extractAndExpand(dhValue, kemContext), Buffer.from(info));
}

function nonceFor(baseNonce: Buffer, seq: number): Buffer {
  const n = Buffer.from(baseNonce);
  const s = i2osp(seq, NN);
  for (let i = 0; i < NN; i++) n[i] ^= s[i];
  return n;
}

export function aeadSeal(key: Buffer, nonce: Buffer, aad: Uint8Array, plaintext: Uint8Array): Buffer {
  const c = crypto.createCipheriv("aes-128-gcm", key, nonce);
  c.setAAD(Buffer.from(aad));
  return Buffer.concat([c.update(Buffer.from(plaintext)), c.final(), c.getAuthTag()]);
}

export function aeadOpen(key: Buffer, nonce: Buffer, aad: Uint8Array, ciphertext: Uint8Array): Buffer | null {
  if (ciphertext.length < NT) return null;
  try {
    const d = crypto.createDecipheriv("aes-128-gcm", key, nonce);
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(Buffer.from(ciphertext.subarray(ciphertext.length - NT)));
    return Buffer.concat([d.update(Buffer.from(ciphertext.subarray(0, ciphertext.length - NT))), d.final()]);
  } catch {
    return null;
  }
}

/** Single-shot Auth-mode seal. Returns `enc || ciphertext` (the display's envelope wire format). */
export function sealAuth(opts: { pkR: Uint8Array; skS: Uint8Array; info: Uint8Array; aad?: Uint8Array; plaintext: Uint8Array; ikmE?: Uint8Array }): Buffer {
  const ctx = setupAuthSender(opts.pkR, opts.skS, opts.info, opts.ikmE);
  return Buffer.concat([ctx.enc, aeadSeal(ctx.key, nonceFor(ctx.baseNonce, 0), opts.aad ?? EMPTY, opts.plaintext)]);
}

/** Opposite of sealAuth (tests and the simulated board). null when it does not authenticate. */
export function openAuth(opts: { envelope: Uint8Array; skR: Uint8Array; pkS: Uint8Array; info: Uint8Array; aad?: Uint8Array }): Buffer | null {
  if (opts.envelope.length < NPK + NT) return null;
  try {
    const ctx = setupAuthReceiver(opts.envelope.subarray(0, NPK), opts.skR, opts.pkS, opts.info);
    return aeadOpen(ctx.key, nonceFor(ctx.baseNonce, 0), opts.aad ?? EMPTY, opts.envelope.subarray(NPK));
  } catch {
    return null;
  }
}

export const _test = { nonceFor };
