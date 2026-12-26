// Edits called off or that change nothing: Esc and Ctrl+Z in the middle of a drag put everything back
// (elements, collision, track model, 2D map), a click on a handle is no edit, an emptied number box keeps
// its value, Ctrl+S saves from inside a box, and a file that cannot be read leaves the open track alone.
// Usage: MKWII_GAME_DIR=<extracted game>/files bun run tests/drag-cancel.smoke.ts
import puppeteer from "puppeteer-core";
import { copyFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const game = process.env.MKWII_GAME_DIR;
if (!game) throw new Error("Set MKWII_GAME_DIR to the extracted game's files folder");
const temp = mkdtempSync(join(tmpdir(), "mkwii-drag-cancel-")), settings = mkdtempSync(join(tmpdir(), "mkwii-drag-cancel-settings-"));
mkdirSync(join(temp, "Race", "Course"), { recursive: true });
const track = join(temp, "Race", "Course", "beginner_course.szs"), broken = join(temp, "broken.kmp");
copyFileSync(join(game, "Race", "Course", "beginner_course.szs"), track);
await Bun.write(broken, "RKMD not really a track, only something that starts like one");
await Bun.write(join(settings, "settings.json"), JSON.stringify({ tourDone: true, discordActivity: false }));
const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
const port: number = await new Promise((resolve) => { worker.onmessage = (event) => event.data?.type === "ready" && resolve(event.data.port); worker.postMessage({ type: "start", token: "drag", settingsDir: settings }); });
const browser = await puppeteer.launch({ executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"], protocolTimeout: 240000 });
const check = (ok: unknown, what: string) => { if (!ok) throw new Error(what); };
try {
  const page = await browser.newPage(), errors: string[] = [];
  page.on("pageerror", (error: any) => errors.push(error.message));
  await page.setViewport({ width: 1500, height: 900 });
  await page.goto(`http://127.0.0.1:${port}/?t=drag`, { waitUntil: "networkidle0" });
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  await page.evaluate(async (common, path) => { const app = (window as any).app; await app.loadCommonFrom(common, true); await app.openPath(path); }, join(game, "Race", "Common.szs"), track);
  await wait(1500);
  const state = () => page.evaluate(() => {
    const app = (window as any).app, doc = app.doc;
    const find = (node: any): any => node.name === "course_model.brres" ? node : node.children?.map(find).find(Boolean);
    const sum = (list: any) => { let total = 0; for (let i = 0; i < list.length; i++) total = (total * 31 + Math.round(list[i] * 8)) | 0; return total; };
    return { kmp: JSON.stringify(doc.kmp), collision: sum(doc.kcl.verts), model: sum(find(doc.szs).data), steps: doc.undoStack.length, dirty: doc.dirty as boolean };
  });
  const changed = (a: any, b: any) => Object.keys(a).filter((key) => a[key] !== b[key]).join();
  const reset = () => page.evaluate(() => { const app = (window as any).app; while (app.doc.undo()); app.doc.undoStack = []; app.doc.redoStack = []; app.doc.dirty = false; });
  // On screen, the X arrow of the gizmo.
  const arrow = () => page.evaluate(() => {
    const vp = (window as any).app.viewport, at = vp.pivot.position.clone(), camera = vp.camera;
    at.x += camera.position.distanceTo(at) * Math.min(1.9 * Math.tan(Math.PI * camera.fov / 360) / camera.zoom, 7) * vp.gizmo.size / 4 * .35;
    at.project(camera);
    const box = vp.canvas.getBoundingClientRect();
    return [box.left + (at.x + 1) / 2 * box.width, box.top + (1 - at.y) / 2 * box.height];
  });
  const selections: Record<string, () => Promise<void>> = {
    kmp: () => page.evaluate(() => { const app = (window as any).app; app.doc.select(String(app.doc.kmp.GOBJ[3].uid)); app.viewport.focusSelection(); }),
    collision: () => page.evaluate(() => { const app = (window as any).app; app.setTab("collision"); app.selectCollisionTriangles([100, 101, 102], { focus: true }); }),
    model: () => page.evaluate(() => { const app = (window as any).app; app.setTab("outline"); app.setSetting("displayMode", "visual"); app.viewport.selectModelPiece(2, 0, true); }),
  };
  for (const [what, select] of Object.entries(selections)) for (const end of ["release", "Escape", "undo", "click"]) {
    await select(); await wait(1000);
    const [x, y] = await arrow(), before = await state();
    await page.mouse.move(x, y); await wait(150); await page.mouse.down();
    if (end !== "click") for (let i = 1; i <= 6; i++) { await page.mouse.move(x + i * 15, y + i * 3); await wait(20); }
    check(await page.evaluate(() => (window as any).app.viewport.dragging), `The ${what} arrow was not taken`);
    if (end === "Escape") await page.keyboard.press("Escape");
    if (end === "undo") { await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control"); }
    if (end !== "click") await page.mouse.move(x + 130, y + 40);
    await page.mouse.up(); await wait(700);
    const difference = changed(before, await state());
    if (end === "release") { check(difference.split(",").includes(what) && difference.includes("steps"), `Dragging the ${what} changed: ${difference || "nothing"}`); await reset(); await wait(400); }
    else check(!difference, `${end} in a drag of the ${what} changed: ${difference}`);
  }

  // Number boxes of the Inspector.
  await selections.kmp(); await wait(400);
  const label = await page.evaluate(() => { const box = document.querySelector("span.cursor-ew-resize")!.getBoundingClientRect(); return [box.left + 5, box.top + 8]; });
  const before = await state();
  await page.mouse.click(label[0], label[1]); await wait(150);
  check(!changed(before, await state()), "A click on a label is an edit");
  const type = async (text: string) => { await page.mouse.click(label[0] + 40, label[1], { clickCount: 3 }); await page.keyboard.press("Backspace"); if (text) await page.keyboard.type(text); };
  await type(""); await page.keyboard.press("Enter"); await wait(150);
  check(!changed(before, await state()), "An emptied box changed the value");
  await type("1234.5");
  await page.evaluate(() => { const app = (window as any).app; app.skipSaveCheck = true; });
  await page.keyboard.down("Control"); await page.keyboard.press("s"); await page.keyboard.up("Control");
  await page.waitForFunction(() => !(window as any).app.doc.dirty && !(window as any).app.busy, { timeout: 60000 });
  check(await page.evaluate(() => (window as any).app.doc.kmp.GOBJ[3].pos[0]) === 1234.5, "Ctrl+S in a box lost what was typed");
  check((await Bun.file(track).arrayBuffer()).byteLength > 0 && await Bun.file(track + ".bak").exists(), "Ctrl+S in a box did not save");

  // 2D map.
  await page.evaluate(() => { const app = (window as any).app; app.setMap2D(true); }); await wait(800);
  for (const end of ["release", "Escape"]) {
    const point = await page.evaluate(() => {
      const app = (window as any).app, view = app.map2DView, cp = app.doc.kmp.CKPT[0].points[5];
      const box = document.querySelector('canvas[aria-label="2D track map"]')!.getBoundingClientRect();
      return [box.left + box.width / 2 + ((cp.left[0] + cp.right[0]) / 2 - view.cx) * view.scale, box.top + box.height / 2 + ((cp.left[1] + cp.right[1]) / 2 - view.cz) * view.scale];
    });
    const start = await state();
    await page.mouse.move(point[0], point[1]); await page.mouse.down();
    for (let i = 1; i < 6; i++) await page.mouse.move(point[0] + i * 8, point[1] + i * 4);
    if (end === "Escape") { await page.keyboard.press("Escape"); await page.mouse.move(point[0] + 90, point[1] + 60); }
    await page.mouse.up(); await wait(200);
    const difference = changed(start, await state());
    check(end === "release" ? difference.includes("kmp") : !difference, `2D map, ${end}: ${difference || "nothing"} changed`);
    if (end === "release") await reset();
  }

  const open = await state();
  await page.evaluate(async (path) => { void (window as any).app.openPath(path); }, broken);
  await page.waitForFunction(() => /Could not open the file/.test(document.body.innerText));
  check(!changed(open, await state()) && await page.evaluate(() => (window as any).app.doc.fileName) === "beginner_course.szs", "A file that cannot be read closed the open track");
  check(!errors.length, errors.join("\n"));
  console.log("OK: drags called off, clicks, number boxes, Ctrl+S in a box and an unreadable file");
} finally {
  await browser.close();
  worker.terminate();
}
process.exit(0);
