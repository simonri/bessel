import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discardFiles, insideRepo } from "./repo-paths";

let base: string;
let repo: string;
let outside: string;

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), "repo-paths-"));
  repo = path.join(base, "repo");
  outside = path.join(base, "home");
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, ".bashrc"), "mine");
  fs.symlinkSync(outside, path.join(repo, "link"));
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

describe("insideRepo", () => {
  it("takes the repo's own files, new ones included", () => {
    expect(insideRepo(repo, "src/a.ts")).toBe(path.join(repo, "src/a.ts"));
    expect(insideRepo(repo, "new/dir/b.ts")).toBe(
      path.join(repo, "new/dir/b.ts"),
    );
  });

  it("refuses a path that leaves the repo, by .. or through a symlinked folder", () => {
    expect(insideRepo(repo, "../home/.bashrc")).toBeNull();
    expect(insideRepo(repo, "link/.bashrc")).toBeNull();
    expect(insideRepo(repo, "")).toBeNull();
  });

  it("takes a symlink itself, which removing only unlinks", () => {
    expect(insideRepo(repo, "link")).toBe(path.join(repo, "link"));
  });
});

describe("discardFiles", () => {
  const left = (...parts: string[]) => fs.existsSync(path.join(...parts));

  it("restores tracked files with git and deletes only the untracked ones named", async () => {
    fs.writeFileSync(path.join(repo, "src/new.ts"), "new");
    fs.writeFileSync(path.join(repo, "src/kept.ts"), "kept");
    const git = vi.fn(async () => "");

    await discardFiles(repo, ["src/a.ts", "-b.ts"], ["src/new.ts"], git);

    expect(git.mock.calls).toEqual([
      [["restore", "--", "src/a.ts", "-b.ts"], repo],
    ]);
    expect(left(repo, "src/new.ts")).toBe(false);
    expect(left(repo, "src/kept.ts")).toBe(true);
  });

  it("touches nothing at all when one of the paths leaves the repo", async () => {
    fs.writeFileSync(path.join(repo, "src/new.ts"), "new");
    const git = vi.fn(async () => "");

    for (const bad of ["../home/.bashrc", "link/.bashrc"])
      await expect(
        discardFiles(repo, ["src/a.ts"], ["src/new.ts", bad], git),
      ).rejects.toThrow("outside repository");

    expect(git).not.toHaveBeenCalled();
    expect(left(repo, "src/new.ts")).toBe(true);
    expect(left(outside, ".bashrc")).toBe(true);
  });

  it("keeps the untracked files when git can't restore the others", async () => {
    fs.writeFileSync(path.join(repo, "src/new.ts"), "new");
    const git = vi.fn().mockRejectedValue(new Error("locked"));

    await expect(
      discardFiles(repo, ["src/a.ts"], ["src/new.ts"], git),
    ).rejects.toThrow("locked");
    expect(left(repo, "src/new.ts")).toBe(true);
  });
});
