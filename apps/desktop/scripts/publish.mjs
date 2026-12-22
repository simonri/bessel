import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The code is private and the app updates itself without signing in, so each
// release is copied to a public repo that holds nothing else. It is done from
// here, with the user's own login, so that no workflow needs a key to that repo.
const SOURCE = "simonri/bessel";
const PUBLIC = "simonri/bessel-releases";
const BUILD_TIMEOUT_MS = 40 * 60_000;

const gh = (...args) =>
  execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", 2] });
const has = (repo, tag) => {
  try {
    execFileSync("gh", ["release", "view", tag, "-R", repo], {
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits for the build of `tag`, then puts it where installed copies look for updates. */
export async function publish(tag) {
  const deadline = Date.now() + BUILD_TIMEOUT_MS;
  console.log(`Waiting for GitHub to build ${tag}...`);
  while (!has(SOURCE, tag)) {
    const [run] = JSON.parse(
      gh(
        ...["run", "list", "-R", SOURCE, "--workflow", "release-desktop.yml"],
        ...["--branch", tag, "--limit", "1", "--json", "conclusion,url"],
      ),
    );
    if (run?.conclusion && run.conclusion !== "success")
      throw new Error(`The build ended in ${run.conclusion}: ${run.url}`);
    if (Date.now() > deadline) throw new Error("The build took too long");
    await sleep(20_000);
  }
  const dir = mkdtempSync(join(tmpdir(), "bessel-release-"));
  try {
    gh("release", "download", tag, "-R", SOURCE, "-D", dir);
    const files = readdirSync(dir).map((name) => join(dir, name));
    // A draft until every file is there, so the updater never sees half a release.
    if (!has(PUBLIC, tag))
      gh(
        ...["release", "create", tag, "-R", PUBLIC, "--draft"],
        ...["--title", tag.replace(/^v/, ""), "--notes", ""],
      );
    gh("release", "upload", tag, ...files, "-R", PUBLIC, "--clobber");
    gh("release", "edit", tag, "-R", PUBLIC, "--draft=false", "--latest");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`Published https://github.com/${PUBLIC}/releases/tag/${tag}`);
}

if (import.meta.main) {
  const [tag] = process.argv.slice(2);
  if (!/^v\d+\.\d+\.\d+$/.test(tag ?? ""))
    throw new Error("Usage: node scripts/publish.mjs v1.2.3");
  await publish(tag);
}
