// Importing a 3D model into a track and giving it the game's size, in the real interface, on a copy
// of a game track in a temporary folder: the size asked after import (a model made in metres, ×100),
// the whole imported model selected by a click and one piece by Alt + click, Scale in the Inspector
// with its collision, and the collision offered to follow a gizmo move.
// MKWII_GAME_DIR=<game>/files bun run tests/model-scale.smoke.ts      (SHOT=<prefix> saves screenshots)
import puppeteer from "puppeteer-core";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const game = process.env.MKWII_GAME_DIR;
if (!game || !existsSync(join(game, "Race", "Course", "castle_course.szs"))) {
  console.log("MKWII_GAME_DIR not set (or no castle_course.szs): skipped");
  process.exit(0);
}
const temp = mkdtempSync(join(tmpdir(), "mkwii-model-scale-")), files = join(temp, "files");
mkdirSync(join(files, "Race", "Course"), { recursive: true });
copyFileSync(join(game, "Race", "Common.szs"), join(files, "Race", "Common.szs"));
copyFileSync(join(game, "Race", "Course", "castle_course.szs"), join(files, "Race", "Course", "castle_course.szs"));
await Bun.write(join(temp, "settings.json"), JSON.stringify({ tourDone: true, welcomeDone: true, discordActivity: false, tracksMovedNoticeSeen: true, workspace: files }));
// A model made in metres: a 300 × 200 m ground in one material and a 20 m block in another.
const model = join(temp, "metres.obj");
writeFileSync(join(temp, "metres.mtl"), "newmtl ground\nKd 0.3 0.6 0.3\nnewmtl block\nKd 0.8 0.3 0.2\n");
writeFileSync(model, [
  "mtllib metres.mtl",
  "v -150 0 -100", "v 150 0 -100", "v 150 0 100", "v -150 0 100",
  "v -10 0 -10", "v 10 0 -10", "v 10 0 10", "v -10 0 10", "v -10 20 -10", "v 10 20 -10", "v 10 20 10", "v -10 20 10",
  "usemtl ground", "f 1 3 2", "f 1 4 3",
  "usemtl block", "f 9 11 10", "f 9 12 11", "f 5 6 10", "f 5 10 9", "f 6 7 11", "f 6 11 10", "f 7 8 12", "f 7 12 11", "f 8 5 9", "f 8 9 12",
].join("\n"));

const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
const check = (ok: unknown, what: string) => { if (!ok) throw new Error(what); console.log("ok:", what); };
try {
  const port: number = await new Promise((res, rej) => {
    worker.onmessage = (e) => { if (e.data?.type === "ready") res(e.data.port); if (e.data?.type === "error") rej(new Error(e.data.message)); };
    worker.postMessage({ type: "start", token: "model-scale", settingsDir: temp, dolphin: false });
  });
  browser = await puppeteer.launch({
    executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1500,950"], protocolTimeout: 300000,
  });
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.setViewport({ width: 1500, height: 950 });
  await page.goto(`http://127.0.0.1:${port}/?t=model-scale`, { waitUntil: "networkidle0" });
  await page.evaluate(async (track) => { await (window as any).app.openPath(track); }, join(files, "Race", "Course", "castle_course.szs"));
  await page.waitForFunction(() => (window as any).app.doc.kmp.KTPT.length > 0);
  const dialogButton = (text: string) => page.evaluate((t) => { const b = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((e) => e.textContent?.trim() === t); b?.click(); return !!b; }, text);
  const size = () => page.$eval("[data-model-size-value]", (el) => el.getAttribute("data-model-size-value")!.split(",").map(Number));
  const pieces = () => page.evaluate(() => (window as any).app.viewport.modelSelections().length);
  const shot = (name: string) => process.env.SHOT ? page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) : null;

  // Import at the start line: the size is asked.
  await page.evaluate((path) => { const app = (window as any).app; void app.importTrackModelPath(path, app.doc.kmp.KTPT[0].pos); }, model);
  await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.textContent?.includes("How big should metres.obj be?"), { timeout: 120000 });
  const told = await page.$eval('[role="dialog"]', (el) => el.textContent || "");
  check(/300 × 20 × 200 units/.test(told) && /about 2 karts long/.test(told), "the size is told after import, in units and in karts");
  check(told.includes("the length of a track"), "the factor that makes it as long as a track is pointed out");
  await shot("ask");
  await page.click('[aria-label="Scale ×100"]');
  check(await dialogButton("Scale ×100"), "×100 is chosen");
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]') && document.querySelector("[data-model-size-value]"), { timeout: 120000 });
  let now = await size();
  check(Math.abs(now[0] - 30000) < 300 && Math.abs(now[2] - 20000) < 300 && Math.abs(now[1] - 2000) < 50, `the model is a hundred times larger (${now.join(" × ")})`);
  check(await pieces() === 2, "the whole imported model is selected, both of its materials");
  const store = await page.evaluate(() => (window as any).app.importStore().imports);
  check(store.length === 1 && store[0].name === "metres.obj" && store[0].parts.length === 2, "the track remembers which polygons the import became");
  const base = await page.evaluate(() => { const app = (window as any).app, b = app.viewport.geometryBox(app.viewport.geometrySelection); return { y: b.min.y, start: app.doc.kmp.KTPT[0].pos[1] }; });
  check(Math.abs(base.y - base.start) < 5, "it still stands on the point it was placed on");
  check(await page.evaluate(() => /^Scale metres\.obj ×100$/.test((window as any).app.doc.undoStack.at(-1)?.label || "")), "the scale is its own Ctrl+Z step, after the import");

  // A click on the model takes all of it, Alt + click one piece: on the block, in the middle.
  const block = async () => page.evaluate(() => {
    const app = (window as any).app, vp = app.viewport;
    const all = vp.modelSelections();
    const piece = all.find((p: any) => p.max[1] - p.min[1] > 1000);
    const c = [(piece.min[0] + piece.max[0]) / 2, piece.max[1], (piece.min[2] + piece.max[2]) / 2];
    vp.controls.target.set(c[0], c[1], c[2]);
    vp.camera.position.set(c[0] + 1, c[1] + 9000, c[2] + 1);
    vp.controls.update();
    vp.renderer.render(vp.scene, vp.camera);
    const r = vp.canvas.getBoundingClientRect(), v = vp.camera.position.clone().set(c[0], c[1], c[2]).project(vp.camera);
    vp.selectGeometry(null); app.doc.clearSelection();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  });
  let at = await block();
  await page.mouse.click(at.x, at.y);
  await page.waitForFunction(() => (window as any).app.viewport.modelSelections().length > 0);
  check(await pieces() === 2, "a click on one piece selects the whole imported model");
  at = await block();
  await page.keyboard.down("Alt");
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up("Alt");
  await page.waitForFunction(() => (window as any).app.viewport.modelSelections().length > 0);
  check(await pieces() === 1, "Alt + click selects only that piece");
  check(await page.$eval("[data-model-size]", (el) => el.textContent || "").then((t) => t.includes("A piece of metres.obj")), "the Inspector says it is a piece of the imported model");
  await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>("[data-model-size] button")].find((b) => b.textContent === "Select all of it")?.click());
  await page.waitForFunction(() => (window as any).app.viewport.modelSelections().length === 2);
  check(true, "Select all of it takes the whole model again");

  // Collision for it, then Scale in the Inspector scales both.
  const partsOfModel = await page.evaluate(() => [...new Set((window as any).app.viewport.modelSelections().map((p: any) => p.partIndex))]);
  await page.evaluate(() => { void (window as any).app.generateCollisionForSelection(); });
  await page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"] button')].some((b) => b.textContent?.trim() === "Generate"), { timeout: 60000 });
  const before = await page.evaluate(() => (window as any).app.doc.kcl.count);
  await dialogButton("Generate");
  await page.waitForFunction((n) => (window as any).app.doc.kcl.count > n && !document.querySelector('[role="dialog"]'), { timeout: 60000 }, before);
  const added = await page.evaluate((n) => (window as any).app.doc.kcl.count - n, before);
  check(added > 0, `collision is generated for it (${added} triangles)`);
  // Generating selects the new collision: take the model again.
  await page.evaluate((parts) => { const app = (window as any).app; app.setTab("outline"); app.stopTool(); app.viewport.selectModelParts(parts); }, partsOfModel);
  await page.waitForFunction(() => document.querySelector("[data-model-size]") && (window as any).app.viewport.modelSelections().length === 2, { timeout: 30000 });
  await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>("[data-model-size] button")].find((b) => b.textContent === "×0.5")?.click());
  await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>("[data-model-size] button")].find((b) => b.textContent === "Scale")?.click());
  await page.waitForFunction(() => document.body.textContent?.includes("collision triangles under it were scaled too"), { timeout: 60000 });
  await page.waitForFunction(() => Number(document.querySelector("[data-model-size-value]")?.getAttribute("data-model-size-value")?.split(",")[0]) < 20000, { timeout: 30000 });
  now = await size();
  check(Math.abs(now[0] - 15000) < 300, `Scale ×0.5 in the Inspector halves it (${now.join(" × ")})`);
  const kclSpan = await page.evaluate((n) => {
    const kcl = (window as any).app.doc.kcl; let lo = Infinity, hi = -Infinity;
    for (let t = kcl.count - n; t < kcl.count; t++) for (let k = 0; k < 3; k++) { const x = kcl.verts[t * 9 + k * 3]; lo = Math.min(lo, x); hi = Math.max(hi, x); }
    return hi - lo;
  }, added);
  check(Math.abs(kclSpan - 15000) < 400, `its collision was halved with it (${Math.round(kclSpan)} across)`);
  await shot("scaled");

  // A gizmo move leaves the collision, and offers to move it too.
  await page.evaluate(() => {
    const vp = (window as any).app.viewport;
    vp.setMode("translate");
    vp.onGizmoDragging(true);
    vp.pivot.position.x += 1000;
    vp.onGizmoChange();
    vp.onGizmoDragging(false);
  });
  await page.waitForFunction(() => document.body.textContent?.includes("Its collision did not move with it"), { timeout: 30000 });
  check(true, "moving it with the gizmo says its collision stayed");
  const firstX = await page.evaluate((n) => { const kcl = (window as any).app.doc.kcl; return kcl.verts[(kcl.count - n) * 9]; }, added);
  await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Move it too")?.click());
  await page.waitForFunction((n, x) => { const kcl = (window as any).app.doc.kcl; return Math.abs(kcl.verts[(kcl.count - n) * 9] - x - 1000) < 2; }, { timeout: 30000 }, added, firstX);
  check(true, "Move it too moves the collision the same way");
  check(await page.evaluate(() => (window as any).app.doc.undoStack.at(-1)?.label) === "Move the collision with the track model", "and is its own Ctrl+Z step");
  check(!errors.length, `no page errors ${errors.join(" | ")}`);
  console.log("model scale smoke: all passed");
} finally {
  await browser?.close();
  worker.terminate();
  rmSync(temp, { recursive: true, force: true });
}
process.exit(0);
