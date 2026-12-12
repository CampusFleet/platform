import { describe, expect, it } from "vitest";
import { photoRef } from "@/lib/students/photo-ref";

describe("photoRef", () => {
  it("swaps inline photos for the portrait link and keeps other urls", () => {
    expect(photoRef("data:image/jpeg;base64,AAAA", "stu-1")).toBe("/api/biometrics/portrait/stu-1");
    expect(photoRef("/api/biometrics/portrait/stu-1?k=portraits/stu-1/a.jpg", "stu-1")).toBe("/api/biometrics/portrait/stu-1?k=portraits/stu-1/a.jpg");
    expect(photoRef("https://lh3.googleusercontent.com/x", "stu-1")).toBe("https://lh3.googleusercontent.com/x");
    expect(photoRef(null, "stu-1")).toBeNull();
    expect(photoRef("data:image/jpeg;base64,AAAA", null)).toBeNull();
  });
});
