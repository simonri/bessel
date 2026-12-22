import { describe, expect, it } from "vitest";
import { describeIos } from "./ios-core.js";

const NOW = Date.UTC(2026, 9, 8, 12);
const inDays = (days: number) =>
  new Date(NOW + days * 86_400_000).toISOString();
const report = (extra = {}) => ({
  state: "installed" as const,
  build: "12",
  expires_at: inDays(6),
  checked_at: inDays(0),
  ...extra,
});

describe("describeIos", () => {
  it("says how long the app opens, and warns before it stops", () => {
    expect(describeIos(report(), NOW)).toEqual({
      tone: "good",
      text: "Build 12 on the phone, opens until 14 Oct",
      warn: null,
    });
    expect(describeIos(report({ expires_at: inDays(1) }), NOW).warn).toContain(
      "9 Oct",
    );
    expect(describeIos(report({ expires_at: inDays(-3) }), NOW).warn).toContain(
      "stopped opening 5 Oct",
    );
  });

  it("asks for the phone only when that is needed", () => {
    expect(describeIos(report({ state: "locked" }), NOW).warn).toContain(
      "Unlock",
    );
    expect(describeIos(report({ state: "waiting" }), NOW).warn).toBeNull();
    expect(
      describeIos(report({ state: "waiting", expires_at: inDays(1) }), NOW)
        .warn,
    ).toContain("wifi");
  });

  it("warns about what failed, with the reason", () => {
    const failed = report({ state: "failed", error: "no such type" });
    expect(describeIos(failed, NOW).warn).toContain("no such type");
  });

  it("doesn't take an old report's word for it", () => {
    const old = { checked_at: inDays(-3) };
    expect(describeIos(report(old), NOW)).toMatchObject({
      tone: "bad",
      warn: null,
    });
    expect(
      describeIos(report({ ...old, expires_at: inDays(1) }), NOW).warn,
    ).toContain("not looked");
  });
});
