#!/usr/bin/env node
/**
 * Prints the door display seal PUBLIC key (base64url, 43 characters) for BUS_DISPLAY_SECRET. Never prints the secret.
 * The firmware trusts this key (campusfleet-bus-display: GitHub Actions variable CF_SERVER_SEAL_PUBKEY, or
 * CONFIG_CF_SERVER_SEAL_PUBKEY for a local build).
 *
 *   BUS_DISPLAY_SECRET=... node tools/bus-display-seal-key.mjs
 *   node tools/bus-display-seal-key.mjs --dev      # the public development key (secret below, never for production)
 *
 * Same derivation as src/lib/bus-display/keys.ts sealKeyPair (tested in src/test/bus-display-crypto.test.ts).
 */
import crypto from "node:crypto";

export const DEV_SECRET = "campusfleet-dev-only-bus-display-secret-never-use-in-production";

const text = (s) => Buffer.from(s, "utf8");
const i2osp = (n, w) => {
  const b = Buffer.alloc(w);
  for (let i = w - 1; i >= 0; i--) {
    b[i] = n & 0xff;
    n = Math.floor(n / 256);
  }
  return b;
};
const KEM_SUITE = Buffer.concat([text("KEM"), i2osp(0x0020, 2)]);
const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();
const extract = (salt, ikm) => hmac(salt.length ? salt : Buffer.alloc(32), ikm);
function expand(prk, info, length) {
  const out = [];
  let t = Buffer.alloc(0);
  for (let i = 1; out.length * 32 < length; i++) {
    t = hmac(prk, Buffer.concat([t, info, Buffer.of(i)]));
    out.push(t);
  }
  return Buffer.concat(out).subarray(0, length);
}

export function sealPublicKey(secret) {
  const ikm = Buffer.from(crypto.hkdfSync("sha256", text(secret), Buffer.alloc(0), text("campusfleet/bus-display/seal/v1"), 32));
  const dkpPrk = extract(Buffer.alloc(0), Buffer.concat([text("HPKE-v1"), KEM_SUITE, text("dkp_prk"), ikm]));
  const sk = expand(dkpPrk, Buffer.concat([i2osp(32, 2), text("HPKE-v1"), KEM_SUITE, text("sk")]), 32);
  const priv = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b656e04220420", "hex"), sk]), format: "der", type: "pkcs8" });
  const spki = crypto.createPublicKey(priv).export({ format: "der", type: "spki" });
  return Buffer.from(spki.subarray(spki.length - 32)).toString("base64url");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dev = process.argv.includes("--dev");
  const secret = dev ? DEV_SECRET : process.env.BUS_DISPLAY_SECRET || "";
  if (secret.length < 32) {
    console.error("Set BUS_DISPLAY_SECRET (32+ characters), or pass --dev for the development key.");
    process.exit(1);
  }
  console.log(sealPublicKey(secret));
}
