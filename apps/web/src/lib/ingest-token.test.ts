// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  tokens: [] as { id: string; name: string }[],
  revoke: vi.fn(),
}));
vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  listIngestTokens: async () => ({ data: api.tokens }),
  revokeIngestToken: api.revoke,
}));

const { revokeIngestTokens } = await import("./ingest-token");

beforeEach(() => {
  window.electron = {
    device: { getInfo: async () => ({ name: "desk" }) },
  } as unknown as typeof window.electron;
});
afterEach(() => {
  window.electron = undefined;
});

it("revokes this computer's WhatsApp tokens and nobody else's", async () => {
  api.tokens = [
    { id: "here", name: "whatsapp@desk" },
    { id: "old", name: "whatsapp" },
    { id: "laptop", name: "whatsapp@laptop" },
    { id: "monitor", name: "monitor@desk" },
  ];
  await revokeIngestTokens("whatsapp");
  expect(api.revoke.mock.calls.map(([call]) => call.path.token_id)).toEqual([
    "here",
    "old",
  ]);
});
