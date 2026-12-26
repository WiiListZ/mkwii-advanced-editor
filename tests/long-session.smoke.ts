// A long session: models of tracks and objects that are no longer shown give their graphics memory back,
// copies of objects are made without writing their model out, and the selected collision triangles stay
// the same ones through undo and redo.
// Usage: MKWII_GAME_DIR=<extracted game>/files bun run tests/long-session.smoke.ts
import puppeteer from "puppeteer-core";
import { copyFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const game = process.env.MKWII_GAME_DIR;
if (!game) throw new Error("Set MKWII_GAME_DIR to the extracted game's files folder");
const temp = mkdtempSync(join(tmpdir(), "mkwii-long-session-")), settings = mkdtempSync(join(tmpdir(), "mkwii-long-session-settings-"));
mkdirSync(join(temp, "Race", "Course"), { recursive: true });
const track = join(temp, "Race", "Course", "farm_course.szs");
copyFileSync(join(game, "Race", "Course", "farm_course.szs"), track);
await Bun.write(join(settings, "settings.json"), JSON.stringify({ tourDone: true, discordActivity: false }));
const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
const port: number = await new Promise((resolve) => { worker.onmessage = (event) => event.data?.type === "ready" && resolve(event.data.port); worker.postMessage({ type: "start", token: "long", settingsDir: settings }); });
const browser = await puppeteer.launch({ executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"], protocolTimeout: 240000 });
const check = (ok: unknown, what: string) => { if (!ok) throw new Error(what); };
try {
  const page = await browser.newPage(), errors: string[] = [];
  page.on("pageerror", (error: any) => errors.push(error.message));
  await page.setViewport({ width: 1400, height: 900 });
  await page.goto(`http://127.0.0.1:${port}/?t=long`, { waitUntil: "networkidle0" });
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const memory = () => page.evaluate(() => { const m = (window as any).app.viewport.renderer.info.memory; return { geometries: m.geometries as number, textures: m.textures as number }; });
  await page.evaluate(async (common) => (window as any).app.loadCommonFrom(common, true), join(game, "Race", "Common.szs"));
  const open = async () => { await page.evaluate(async (path) => { const app = (window as any).app; app.doc.dirty = false; await app.openPath(path); }, track); await wait(1500); };
  await open(); await open();
  const first = await memory();
  for (let i = 0; i < 4; i++) await open();
  const opened = await memory();
  check(opened.textures < first.textures * 1.25 && opened.geometries < first.geometries * 1.25, `Opening the track again and again keeps its old models: ${JSON.stringify({ first, opened })}`);

  // Animated copies: selected, let go, shown as plain markers and back.
  const cycle = () => page.evaluate(async () => {
    const app = (window as any).app, frame = () => new Promise((resolve) => setTimeout(resolve, 120));
    for (const object of app.doc.kmp.GOBJ.slice(0, 12)) { app.doc.select(String(object.uid)); await frame(); }
    app.doc.clearSelection();
    for (const mode of ["markers", "real"]) { app.setSetting("modelMode", mode); await frame(); await frame(); }
  });
  await cycle();
  const once = await memory();
  await cycle(); await cycle(); await cycle();
  const cycled = await memory();
  check(cycled.textures <= once.textures + 5, `Copies of animated objects are never freed: ${JSON.stringify({ once, cycled })}`);
  const heavy = await page.evaluate(() => [...(window as any).app.assets.objects.values()].filter(Boolean).filter((o: any) => JSON.stringify(o.template.userData).length > 2000).map((o: any) => o.source));
  check(!heavy.length, `Copying writes out the whole model of ${heavy.join(", ")}`);

  const selection = await page.evaluate(() => {
    const app = (window as any).app, doc = app.doc;
    const corners = () => (app.geometrySelection?.tris || []).map((t: number) => [...doc.kcl.verts.subarray(t * 9, t * 9 + 9)].join());
    app.selectCollisionTriangles([10]); app.deleteCollisionTriangle();
    app.selectCollisionTriangles([50]);
    const chosen = corners()[0];
    doc.undo(); const undone = corners(); doc.redo(); const redone = corners();
    app.duplicateCollisionTriangle(); doc.undo();
    return { undone: undone.length === 1 && undone[0] === chosen, redone: redone.length === 1 && redone[0] === chosen, inside: (app.geometrySelection?.tris || []).every((t: number) => t < doc.kcl.count) };
  });
  check(selection.undone && selection.redone && selection.inside, `Undo selects other collision triangles: ${JSON.stringify(selection)}`);
  check(!errors.length, errors.join("\n"));
  console.log(`OK: ${opened.textures} textures after 6 openings (${first.textures} after 2), ${cycled.textures - once.textures} more after three rounds of selections`);
} finally {
  await browser.close();
  worker.terminate();
}
process.exit(0);
