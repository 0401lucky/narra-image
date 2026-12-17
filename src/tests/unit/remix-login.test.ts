import { describe, expect, it } from "vitest";

import { loginRemixHref, postLoginHref, readRemixWorkId } from "@/lib/remix-intent";

describe("public work login intent", () => {
  it("preserves an opaque work identifier on fixed internal destinations only", () => {
    expect(loginRemixHref("work_A-1")).toBe("/login?remix=work_A-1");
    expect(postLoginHref("admin", "work_A-1")).toBe("/create?remix=work_A-1");
  });

  it.each([null, ["one", "two"], "/other", "work?prompt=private", "work\n", "", "x".repeat(129)])(
    "discards a malformed or ambiguous identifier: %j",
    (input) => {
      expect(readRemixWorkId(input)).toBeNull();
      expect(loginRemixHref(input)).toBe("/login");
      expect(postLoginHref("admin", input)).toBe("/admin");
      expect(postLoginHref("user", input)).toBe("/create");
    },
  );
});
