import { describe, expect, it } from "vitest";
import { type LinkStep, readerError, stepReader } from "./whatsapp-core.js";

describe("stepReader", () => {
  it("puts steps together from output cut anywhere, and skips the rest", () => {
    const steps: LinkStep[] = [];
    const read = stepReader((step) => steps.push(step));
    read('{"step":"co');
    read(
      'de","png":"abc"}\nnot json\n{"step":"history","messages":3}\n{"step":"history","messages":4,"quiet":true}\n',
    );
    read('{"step":"history"}\n{"step":"other"}\nnull\n{"step":"done"}');
    expect(steps).toEqual([
      { step: "code", png: "abc" },
      { step: "history", messages: 3, quiet: false },
      { step: "history", messages: 4, quiet: true },
    ]);
    read("\n");
    expect(steps.at(-1)).toEqual({ step: "done" });
  });
});

describe("readerError", () => {
  it("says the last complaint in plain words", () => {
    expect(readerError("noise\ncouldn't reach WhatsApp\n")).toBe(
      "Couldn't reach WhatsApp",
    );
    expect(readerError("not linked: timeout")).toBe(
      "The code ran out. Try again.",
    );
    expect(readerError("")).toMatch(/without saying why/);
  });
});
