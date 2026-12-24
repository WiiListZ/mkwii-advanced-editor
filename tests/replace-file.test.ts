import { expect, test } from "bun:test";
import { closeSync, openSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { replaceFile } from "../src/replace-file.ts";

test("a file another program has open for a moment is replaced once it is free", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mkwii-replace-")), target = join(dir, "settings.json"), next = join(dir, "next.tmp");
  try {
    await Bun.write(target, "old"); await Bun.write(next, "new");
    const handle = openSync(target, "r");
    setTimeout(() => closeSync(handle), 150);
    await replaceFile(next, target);
    expect(await Bun.file(target).text()).toBe("new");
    await expect(replaceFile(join(dir, "missing.tmp"), target)).rejects.toThrow();
  } finally { await rm(dir, { recursive: true, force: true }); }
});
