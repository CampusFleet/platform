import crypto from "crypto";
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { deriveKeyPair, openAuth, sealAuth, setupAuthReceiver, setupAuthSender, x25519PublicKey } from "@/lib/bus-display/hpke";
import { busKeyHex, displayToken, proofMatches, sealKeyPair, sealPublicKeyB64, sealSetupEnvelope, setupProof } from "@/lib/bus-display/keys";
import { HPKE_INFO, decodeEnvelopeContent, displayCodeText, uuidToBytes } from "@/lib/bus-display/shared/protocol";
import { computeRollingToken } from "@/lib/rolling-bus-crypto";
import { buildVectors } from "./helpers/bus-display-vectors";

const hex = (s: string) => Buffer.from(s.replace(/\s+/g, ""), "hex");

// RFC 9180 appendix A.1.3: DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, AES-128-GCM, Auth mode.
const A13 = {
  info: "4f6465206f6e2061204772656369616e2055726e",
  ikmE: "6e6d8f200ea2fb20c30b003a8b4f433d2f4ed4c2658d5bc8ce2fef718059c9f7",
  pkEm: "23fb952571a14a25e3d678140cd0e5eb47a0961bb18afcf85896e5453c312e76",
  skEm: "ff4442ef24fbc3c1ff86375b0be1e77e88a0de1e79b30896d73411c5ff4c3518",
  ikmR: "f1d4a30a4cef8d6d4e3b016e6fd3799ea057db4f345472ed302a67ce1c20cdec",
  pkRm: "1632d5c2f71c2b38d0a8fcc359355200caa8b1ffdf28618080466c909cb69b2e",
  skRm: "fdea67cf831f1ca98d8e27b1f6abeb5b7745e9d35348b80fa407ff6958f9137e",
  ikmS: "94b020ce91d73fca4649006c7e7329a67b40c55e9e93cc907d282bbbff386f58",
  pkSm: "8b0c70873dc5aecb7f9ee4e62406a397b350e57012be45cf53b7105ae731790b",
  skSm: "dc4a146313cce60a278a5323d321f051c5707e9c45ba21a3479fecdf76fc69dd",
  sharedSecret: "2d6db4cf719dc7293fcbf3fa64690708e44e2bebc81f84608677958c0d4448a7",
  key: "b062cb2c4dd4bca0ad7c7a12bbc341e6",
  baseNonce: "a1bc314c1942ade7051ffed0",
  exporterSecret: "ee1a093e6e1c393c162ea98fdf20560c75909653550540a2700511b65c88c6f1",
  pt: "4265617574792069732074727574682c20747275746820626561757479",
  aad0: "436f756e742d30",
  ct0: "5fd92cc9d46dbf8943e72a07e42f363ed5f721212cd90bcfd072bfd9f44e06b80fd17824947496e21b680c141b",
};

describe("HPKE RFC 9180 A.1.3 (Auth, X25519, HKDF-SHA256, AES-128-GCM)", () => {
  it("derives the RFC key pairs", () => {
    for (const [ikm, sk, pk] of [
      [A13.ikmE, A13.skEm, A13.pkEm],
      [A13.ikmR, A13.skRm, A13.pkRm],
      [A13.ikmS, A13.skSm, A13.pkSm],
    ]) {
      const kp = deriveKeyPair(hex(ikm));
      expect(kp.sk.toString("hex")).toBe(sk);
      expect(kp.pk.toString("hex")).toBe(pk);
    }
  });

  it("matches the RFC key schedule and first ciphertext", () => {
    const s = setupAuthSender(hex(A13.pkRm), hex(A13.skSm), hex(A13.info), hex(A13.ikmE));
    expect(s.enc.toString("hex")).toBe(A13.pkEm);
    expect(s.sharedSecret.toString("hex")).toBe(A13.sharedSecret);
    expect(s.key.toString("hex")).toBe(A13.key);
    expect(s.baseNonce.toString("hex")).toBe(A13.baseNonce);
    expect(s.exporterSecret.toString("hex")).toBe(A13.exporterSecret);
    const envelope = sealAuth({ pkR: hex(A13.pkRm), skS: hex(A13.skSm), info: hex(A13.info), aad: hex(A13.aad0), plaintext: hex(A13.pt), ikmE: hex(A13.ikmE) });
    expect(envelope.subarray(32).toString("hex")).toBe(A13.ct0);
    const r = setupAuthReceiver(hex(A13.pkEm), hex(A13.skRm), hex(A13.pkSm), hex(A13.info));
    expect(r.key.toString("hex")).toBe(A13.key);
    expect(openAuth({ envelope, skR: hex(A13.skRm), pkS: hex(A13.pkSm), info: hex(A13.info), aad: hex(A13.aad0) })?.toString("hex")).toBe(A13.pt);
  });

  it("refuses an envelope from another sender, for another recipient, or changed in transit", () => {
    const envelope = sealAuth({ pkR: hex(A13.pkRm), skS: hex(A13.skSm), info: hex(A13.info), plaintext: hex(A13.pt) });
    const stranger = deriveKeyPair(Buffer.alloc(32, 7));
    expect(openAuth({ envelope, skR: hex(A13.skRm), pkS: stranger.pk, info: hex(A13.info) })).toBeNull();
    expect(openAuth({ envelope, skR: stranger.sk, pkS: hex(A13.pkSm), info: hex(A13.info) })).toBeNull();
    const flipped = Buffer.from(envelope);
    flipped[40] ^= 1;
    expect(openAuth({ envelope: flipped, skR: hex(A13.skRm), pkS: hex(A13.pkSm), info: hex(A13.info) })).toBeNull();
    expect(openAuth({ envelope, skR: hex(A13.skRm), pkS: hex(A13.pkSm), info: Buffer.from("other") })).toBeNull();
  });

  it("uses a fresh ephemeral key for every real seal", () => {
    const a = sealAuth({ pkR: hex(A13.pkRm), skS: hex(A13.skSm), info: hex(A13.info), plaintext: hex(A13.pt) });
    const b = sealAuth({ pkR: hex(A13.pkRm), skS: hex(A13.skSm), info: hex(A13.info), plaintext: hex(A13.pt) });
    expect(a.subarray(0, 32).equals(b.subarray(0, 32))).toBe(false);
  });

  it("rejects small-order public keys", () => {
    expect(() => sealAuth({ pkR: Buffer.alloc(32), skS: hex(A13.skSm), info: hex(A13.info), plaintext: hex(A13.pt) })).toThrow();
  });
});

describe("door display keys", () => {
  const secret = Buffer.from("vitest-bus-display-secret-0000000000000000", "utf8");

  it("needs BUS_DISPLAY_SECRET (no fallback)", () => {
    const saved = process.env.BUS_DISPLAY_SECRET;
    delete process.env.BUS_DISPLAY_SECRET;
    expect(() => sealKeyPair()).toThrow(/BUS_DISPLAY_SECRET/);
    process.env.BUS_DISPLAY_SECRET = saved;
  });

  it("gives every bus and key version its own key", () => {
    const k = busKeyHex(37, 1, secret);
    expect(k).toMatch(/^[0-9a-f]{32}$/);
    expect(busKeyHex(37, 2, secret)).not.toBe(k);
    expect(busKeyHex(38, 1, secret)).not.toBe(k);
    expect(busKeyHex(37, 1, secret)).toBe(k);
    expect(() => busKeyHex(37, 0, secret)).toThrow();
  });

  it("makes the same 16-hex token as the existing rolling QR algorithm", () => {
    const k = busKeyHex(37, 1, secret);
    expect(displayToken(k, 37, 897500001)).toMatch(/^[0-9A-F]{16}$/);
    // computeRollingToken derives its key from the legacy master; feeding the same key string gives the same token.
    const legacy = computeRollingToken("37", 897500001, "vitest-only-rolling-secret-00000");
    const legacyKey = crypto.createHmac("sha256", "vitest-only-rolling-secret-00000").update("BUS_SALT:37").digest("hex").slice(0, 32);
    expect(displayToken(legacyKey, "37", 897500001)).toBe(legacy);
  });

  it("seals an envelope only the board can open, with the bus key inside", () => {
    const board = deriveKeyPair(Buffer.alloc(32, 3));
    const id = "6f1c2b9e-3d4a-4b5c-8d7e-9f0a1b2c3d4e";
    const nonce = Buffer.alloc(16, 9);
    const env = sealSetupEnvelope({ provisionId: id, devicePublicKey: board.pk, deviceNonce: nonce, busId: 37, keyVersion: 2, busNumber: "37", serverTimeMs: 1795000000123 }, { secret });
    const pt = openAuth({ envelope: env, skR: board.sk, pkS: sealKeyPair(secret).pk, info: Buffer.from(HPKE_INFO) });
    const content = decodeEnvelopeContent(pt!);
    expect(content).not.toBeNull();
    expect(Buffer.from(content!.busKey).toString("hex")).toBe(busKeyHex(37, 2, secret));
    expect(Buffer.from(content!.provisionId).equals(Buffer.from(uuidToBytes(id)))).toBe(true);
    expect(content!.busNumber).toBe("37");
    expect(sealPublicKeyB64(secret)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("checks the board's proof in constant time", () => {
    const k = busKeyHex(37, 2, secret);
    const p = setupProof(k, "6f1c2b9e-3d4a-4b5c-8d7e-9f0a1b2c3d4e", 37, 2);
    expect(proofMatches(p, p.toString("hex"))).toBe(true);
    expect(proofMatches(p, p.toString("hex").toUpperCase())).toBe(true);
    expect(proofMatches(p, "00".repeat(16))).toBe(false);
    expect(proofMatches(p, "zz")).toBe(false);
  });

  it("formats the QR text like the display", () => {
    expect(displayCodeText(37, 897500001, "ABCDEF0123456789")).toBe("cf://b/37?t=897500001&k=ABCDEF0123456789");
  });

  it("public key matches its private key", () => {
    const kp = sealKeyPair(secret);
    expect(x25519PublicKey(kp.sk).equals(kp.pk)).toBe(true);
  });
});

describe("shared test vectors (firmware tests read the same file)", () => {
  const file = path.resolve(__dirname, "fixtures/bus-display-vectors.json");
  it("match the checked-in file", () => {
    const now = JSON.stringify(buildVectors(), null, 2) + "\n";
    if (process.env.UPDATE_BUS_DISPLAY_VECTORS === "1") fs.writeFileSync(file, now);
    expect(fs.readFileSync(file, "utf8")).toBe(now);
  });
});

describe("tools/bus-display-seal-key.mjs", () => {
  it("prints the same public key as the server", async () => {
    const tool = await import("../../tools/bus-display-seal-key.mjs");
    const secret = "vitest-tool-bus-display-secret-0000000000000";
    expect(tool.sealPublicKey(secret)).toBe(sealPublicKeyB64(Buffer.from(secret, "utf8")));
    expect(tool.sealPublicKey(tool.DEV_SECRET)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});
