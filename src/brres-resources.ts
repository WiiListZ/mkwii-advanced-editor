// Replaces, adds or removes resources (subfiles) of a BRRES. A resource of another size cannot be
// written in place: Wiimm's wszst unpacks the archive (each subfile with its own names), the files
// change, and it packs it again, with new folders when needed. Used by the animation, scene,
// texture and other editors of the web UI.
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { wszstPath } from "./chr0-import.ts";
import { clashingNames, separateNames } from "../web/js/formats/brres-version.js";

export type BRRESChange = { folder: string; name: string; data: Uint8Array | null };

const SAFE = /^[^\0\\/:*?"<>|]+$/;

// wszst lays the files out in the order it found them in, and puts those it does not know last. A folder whose
// files are all new keeps its own place, though, and its entries then point at the data of the next folder:
// new files are listed after the others of their folder.
function orderNewFiles(setup: string, changes: BRRESChange[]) {
  const lines = setup.split(/\r?\n/), start = lines.findIndex((line) => line.trim() === "[order]");
  if (start < 0) return setup;
  const path = (line: string) => line.slice(line.indexOf("=") + 1).trim();
  for (const { folder, name, data } of changes) {
    if (!data || lines.slice(start).some((line) => path(line) === `./${folder}/${name}`)) continue;
    const last = lines.findLastIndex((line, i) => i > start && path(line).startsWith(`./${folder}/`));
    if (last >= 0) lines.splice(last + 1, 0, `${lines[last].slice(0, lines[last].indexOf("="))}= ./${folder}/${name}`);
  }
  return lines.join("\n");
}

// Every entry of a BRRES must lead to a resource of the kind its folder holds.
function checkResources(brres: Uint8Array, changes: BRRESChange[]) {
  const v = new DataView(brres.buffer, brres.byteOffset, brres.byteLength), root = v.getUint16(12) + 8;
  const text = (at: number) => { let end = at; while (brres[end]) end++; return new TextDecoder().decode(brres.subarray(at, end)); };
  const entries = (group: number) => Array.from({ length: v.getUint32(group + 4) }, (_, i) => {
    const entry = group + 24 + i * 16;
    return { name: text(group + v.getUint32(entry + 8)), at: group + v.getUint32(entry + 12) };
  });
  const magic = (data: Uint8Array, at: number) => String.fromCharCode(...data.subarray(at, at + 4)), folders = entries(root);
  for (const { folder, name, data } of changes) {
    const at = folders.find((f) => f.name === folder)?.at, found = at === undefined ? undefined : entries(at).find((e) => e.name === name);
    if (data ? !found || magic(brres, found.at) !== magic(data, 0) : found) throw new Error(`Could not rebuild the BRRES: ${folder}/${name} was not written correctly`);
  }
}

export async function changeBRRESResources(brres: Uint8Array, changes: BRRESChange[]) {
  if (!changes.length) return brres;
  // Two textures named alike but for capitals would be one file on Windows.
  const rename = clashingNames(brres);
  brres = separateNames(brres, rename);
  changes = changes.map((change) => ({ ...change, name: (change.folder === "Textures(NW4R)" ? rename.TEX0 : change.folder === "Palettes(NW4R)" ? rename.PLT0 : null)?.get(change.name) ?? change.name }));
  const exe = wszstPath();
  if (!exe) throw new Error("Changing BRRES resources requires the included Wiimm tools");
  const dir = await mkdtemp(join(tmpdir(), "mkwii-brres-"));
  try {
    const run = async (...args: string[]) => {
      const child = Bun.spawn([exe, ...args], { cwd: dir, env: process.env, stdout: "pipe", stderr: "pipe", windowsHide: true });
      const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
      if (code) throw new Error(`Could not rebuild the BRRES: ${(out + "\n" + err).trim().slice(-600)}`);
    };
    const source = join(dir, "source.brres"), extracted = join(dir, "files"), output = join(dir, "output.brres");
    await writeFile(source, brres);
    await run("EXTRACT", source, "--dest", extracted);
    for (const change of changes) {
      if (!SAFE.test(change.folder) || !SAFE.test(change.name) || change.name === "." || change.name === "..") throw new Error(`Invalid resource name ${change.folder}/${change.name}`);
      const folder = resolve(extracted, change.folder), path = resolve(folder, change.name);
      if (!folder.startsWith(resolve(extracted) + sep) || !path.startsWith(folder + sep)) throw new Error("Invalid resource path");
      if (change.data) {
        await mkdir(folder, { recursive: true });
        await writeFile(path, change.data);
      } else {
        await rm(path, { force: true });
        // An emptied folder goes too: an empty group is not valid in a BRRES.
        if (!(await readdir(folder).catch(() => [])).length) await rm(folder, { recursive: true, force: true });
      }
    }
    const setup = join(extracted, "wszst-setup.txt");
    await writeFile(setup, orderNewFiles(await readFile(setup, "utf8"), changes));
    await run("CREATE", "--brres", extracted, "--dest", output);
    const result = new Uint8Array(await readFile(output));
    checkResources(result, changes);
    // Back to the names they had, which the editor goes on using.
    const back = (names: Map<string, string>) => new Map([...names].map(([from, to]) => [to, from]));
    return separateNames(result, { TEX0: back(rename.TEX0), PLT0: back(rename.PLT0) }) as Uint8Array;
  } finally {
    if (resolve(dir).startsWith(resolve(tmpdir()) + sep)) await rm(dir, { recursive: true, force: true });
  }
}
