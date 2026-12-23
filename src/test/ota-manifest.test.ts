import { describe, expect, it } from "vitest";
import { chooseUpdate, multipart, signatureHeader, type OtaIndex } from "@/lib/ota/manifest";

const u = (id: string, app: string, runtimeVersion: string, createdAt: string, disabled = false) => ({
  id, app, platform: "android", runtimeVersion, createdAt, manifest: JSON.stringify({ id }), disabled,
});

describe("OTA update choice", () => {
  const index: OtaIndex = {
    updates: [
      u("s3", "student", "fpA", "2026-12-23T12:00:00Z", true),
      u("s2", "student", "fpA", "2026-12-23T11:00:00Z"),
      u("t1", "staff", "fpB", "2026-12-23T10:00:00Z", true),
      u("s1", "student", "fpOld", "2026-12-22T10:00:00Z"),
    ],
  };
  it("serves the newest enabled update for the app and runtime", () => {
    expect(chooseUpdate(index, "student", "android", "fpA")).toMatchObject({ kind: "update", update: { id: "s2" } });
    expect(chooseUpdate(index, "student", "android", "fpOld")).toMatchObject({ kind: "update", update: { id: "s1" } });
  });
  it("never crosses apps, platforms or runtimes", () => {
    expect(chooseUpdate(index, "staff", "android", "fpA")).toEqual({ kind: "none" });
    expect(chooseUpdate(index, "student", "ios", "fpA")).toEqual({ kind: "none" });
    expect(chooseUpdate(index, "student", "android", "new")).toEqual({ kind: "none" });
    expect(chooseUpdate(null, "student", "android", "fpA")).toEqual({ kind: "none" });
  });
  it("rolls back when every update for the runtime is disabled", () => {
    expect(chooseUpdate(index, "staff", "android", "fpB")).toEqual({ kind: "rollback", at: "2026-12-23T10:00:00Z" });
  });
  it("builds a multipart body with the exact manifest string and signature", () => {
    const body = multipart("manifest", '{"id":"x"}', signatureHeader("abc"), "b1");
    expect(body).toBe('--b1\r\ncontent-disposition: form-data; name="manifest"\r\ncontent-type: application/json; charset=utf-8\r\nexpo-signature: sig="abc", keyid="main"\r\n\r\n{"id":"x"}\r\n--b1--\r\n');
  });
});
