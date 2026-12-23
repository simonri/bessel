import { afterEach, expect, it, vi } from "vitest";
import { tailnetOrigin } from "./tailnet";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function openedAt(url: string) {
  vi.stubGlobal("window", { location: new URL(url) });
}

it("is the page's own address over Tailscale", () => {
  openedAt("https://computer.example.ts.net:3443/tasks");
  expect(tailnetOrigin()).toBe("https://computer.example.ts.net:3443");
});

it("leaves localhost, and names that only look alike, as they were", () => {
  openedAt("http://localhost:3001/");
  expect(tailnetOrigin()).toBeNull();
  openedAt("https://ts.net.example.com/");
  expect(tailnetOrigin()).toBeNull();
});

it("never applies to the released app", () => {
  vi.stubEnv("DEV", false);
  openedAt("https://computer.example.ts.net/");
  expect(tailnetOrigin()).toBeNull();
});
