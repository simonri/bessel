import {
  createIngestToken,
  listIngestTokens,
  revokeIngestToken,
} from "@bessel/client";
import { client } from "@/lib/client";

/**
 * Mints an ingest token for a local daemon on this machine. Creating one
 * revokes the daemon's previous token, so reinstalling rotates it.
 */
export async function mintIngestToken(
  daemon: "monitor" | "whatsapp",
): Promise<string> {
  const { name } = await window.electron!.device.getInfo();
  const { data } = await createIngestToken({
    client,
    body: { name: `${daemon}@${name}`.slice(0, 100) },
    throwOnError: true,
  });
  return data.token;
}

/** Revokes the daemon's tokens for this machine, and one named after the daemon alone. */
export async function revokeIngestTokens(daemon: "whatsapp"): Promise<void> {
  const { name } = await window.electron!.device.getInfo();
  const names = [daemon, `${daemon}@${name}`.slice(0, 100)];
  const { data } = await listIngestTokens({ client, throwOnError: true });
  for (const token of data.filter((t) => names.includes(t.name)))
    await revokeIngestToken({
      client,
      path: { token_id: token.id },
      throwOnError: true,
    });
}
