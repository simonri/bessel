/** How linking goes, as the reader reports it: services/whatsapp/progress.go. */
export type LinkStep =
  | { step: "starting" }
  | { step: "code"; png: string }
  | { step: "history"; messages: number; quiet: boolean }
  | { step: "done" }
  | { step: "failed"; error: string };

function parseLine(line: string): LinkStep | null {
  let said: unknown;
  try {
    said = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof said !== "object" || said === null) return null;
  const { step, png, messages, quiet } = said as Record<string, unknown>;
  if (step === "code" && typeof png === "string") return { step, png };
  if (step === "history" && typeof messages === "number")
    return { step, messages, quiet: quiet === true };
  if (step === "done") return { step };
  return null;
}

/** Turns the reader's output, which arrives cut anywhere, into steps. */
export function stepReader(onStep: (step: LinkStep) => void) {
  let rest = "";
  return (chunk: string) => {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      const step = parseLine(line);
      if (step) onStep(step);
    }
  };
}

/** The last thing the reader complained about, for the user. */
export function readerError(stderr: string): string {
  const last = stderr.trim().split("\n").at(-1)?.trim();
  if (!last) return "The WhatsApp reader stopped without saying why";
  if (last.includes("timeout")) return "The code ran out. Try again.";
  return last.charAt(0).toUpperCase() + last.slice(1);
}
