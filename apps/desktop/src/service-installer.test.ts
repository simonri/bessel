import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: {}, ipcMain: {}, BrowserWindow: {} }));

const { assertIngestToken, upsertEnvVars } = await import(
  "./service-installer"
);

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "service-installer-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a service's settings file", () => {
  it("gets the new token in place of the old, with every other line kept", () => {
    const file = path.join(dir, "a.env");
    fs.writeFileSync(file, "# mine\nTOKEN=old\nURL=http://x?a=b\n", {
      mode: 0o644,
    });

    upsertEnvVars(file, { TOKEN: "new", EXTRA: "1" });

    expect(fs.readFileSync(file, "utf8")).toBe(
      "# mine\nTOKEN=new\nURL=http://x?a=b\nEXTRA=1\n",
    );
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it("is made where there was none, readable by its owner alone", () => {
    const file = path.join(dir, "new/b.env");
    upsertEnvVars(file, { TOKEN: "t" });
    expect(fs.readFileSync(file, "utf8")).toBe("TOKEN=t\n");
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });
});

it("an ingest token can't smuggle in a line of its own", () => {
  const good = `bsl_${"a".repeat(43)}`;
  expect(() => assertIngestToken(good)).not.toThrow();
  for (const bad of [`${good}\nX=1`, `${good}\n`, `x${good}`, "bsl_a", null])
    expect(() => assertIngestToken(bad)).toThrow("Invalid ingest token");
});
