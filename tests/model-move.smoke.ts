// Imported models moved, turned and scaled in the real interface, on a copy of a game track in a
// temporary folder: models with a skeleton, an animation, a shape animation or none. What the 3D view
// draws while dragging, after it, after Ctrl+Z, after another import and after saving and opening the
// track again must be the imported shape, moved. Needs the game files, Blender and the included tools.
// MKWII_GAME_DIR=<game>/files bun run tests/model-move.smoke.ts [kinds or model files]      (SHOT=<prefix> saves screenshots)
import puppeteer from "puppeteer-core";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const game = process.env.MKWII_GAME_DIR;
// The track as it came with the game, if it was edited since. MODEL_MOVE_BASE: another track to start from.
const original = game && [process.env.MODEL_MOVE_BASE, ...[".szs.bak", ".szs"].map((end) => join(game, "Race", "Course", `beginner_course${end}`))].find((file) => file && existsSync(file));
if (!game || !original) {
  console.log("MKWII_GAME_DIR not set (or no beginner_course.szs): skipped");
  process.exit(0);
}
const blender = process.env.MKWII_BLENDER || "C:\\Program Files\\Blender Foundation\\Blender 4.4\\blender.exe";
const temp = mkdtempSync(join(tmpdir(), "mkwii-model-move-")), files = join(temp, "files"), samples = join(temp, "samples");
mkdirSync(join(files, "Race", "Course"), { recursive: true });
mkdirSync(samples);
copyFileSync(join(game, "Race", "Common.szs"), join(files, "Race", "Common.szs"));
const chosen = process.argv.slice(2), given = chosen.filter((name) => existsSync(name)), kinds = chosen.filter((name) => !existsSync(name));
const wanted = kinds.length ? kinds : given.length ? [] : ["rig", "nested", "moving", "empty", "shapes", "still"];
await Bun.write(join(temp, "settings.json"), JSON.stringify({ tourDone: true, welcomeDone: true, discordActivity: false, tracksMovedNoticeSeen: true, askModelScale: false, workspace: files }));
let failed = 0, passed = 0;
const check = (ok: unknown, what: string) => { if (ok) passed++; else failed++; console.log(ok ? "ok:" : "FAILED:", what); };

let worker: Worker | null = null, browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null, page: any = null;
try {
  const made = Bun.spawnSync([blender, "-b", "--factory-startup", "--python", join(import.meta.dir, "model-samples.py"), "--", samples], { stdout: "pipe", stderr: "pipe", windowsHide: true });
  if (!existsSync(join(samples, "rig.glb"))) throw new Error(`Blender did not make the models: ${made.stdout.toString().slice(-500)}${made.stderr.toString().slice(-500)}`);
  worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
  const port: number = await new Promise((res, rej) => {
    worker!.onmessage = (e) => { if (e.data?.type === "ready") res(e.data.port); if (e.data?.type === "error") rej(new Error(e.data.message)); };
    worker!.postMessage({ type: "start", token: "model-move", settingsDir: temp, dolphin: false });
  });
  browser = await puppeteer.launch({
    executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1500,950"], protocolTimeout: 600000,
  });
  page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error: unknown) => errors.push(String(error)));
  await page.setViewport({ width: 1500, height: 950 });
  await page.goto(`http://127.0.0.1:${port}/?t=model-move`, { waitUntil: "networkidle0" });
  const evaluate = page.evaluate.bind(page);

  // The corners the 3D view draws for these parts at a frame of the animation, and tools to compare them.
  await evaluate(() => {
    const w = window as any, app = w.app;
    w.frame = (f: number) => { const vp = app.viewport; vp.animations = false; vp.animTime = f / 60; vp.animStep(0); };
    w.drawn = (parts: number[] | null, f = 0) => {
      const vp = app.viewport, out: Record<string, number[]> = {};
      w.frame(f);
      vp.courseGroup.updateMatrixWorld(true);
      vp.courseGroup.traverse((o: any) => {
        if (!o.isMesh || parts && !parts.includes(o.userData.partIndex) || out[o.name]) return;
        const p = o.geometry.attributes.position, v = vp.camera.position.clone(), list: number[] = [], step = parts ? 1 : 7;
        o.skeleton?.update();
        for (let i = 0; i < p.count; i += step) { if (o.isSkinnedMesh) o.getVertexPosition(i, v); else v.fromBufferAttribute(p, i); v.applyMatrix4(o.matrixWorld); list.push(v.x, v.y, v.z); }
        out[o.name] = list;
      });
      w.frame(0);
      return out;
    };
    w.box = (shape: Record<string, number[]>) => {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (const list of Object.values(shape)) list.forEach((v, i) => { min[i % 3] = Math.min(min[i % 3], v); max[i % 3] = Math.max(max[i % 3], v); });
      return { min, max, size: max.map((v, i) => v - min[i]) };
    };
    // Largest distance between two shapes; `by` first moves the first one.
    w.apart = (a: Record<string, number[]>, b: Record<string, number[]>, by: any = null) => {
      const V = app.viewport.camera.position.constructor, v = new V(), names = Object.keys(a);
      if (names.length !== Object.keys(b).length) return Infinity;
      let worst = 0;
      for (const name of names) {
        const x = a[name], y = b[name];
        if (!y || x.length !== y.length) return Infinity;
        for (let i = 0; i < x.length; i += 3) {
          v.fromArray(x, i);
          if (by) { const c = new V(...by.center); v.sub(c); if (by.scale) v.multiply(new V(...by.scale)); if (by.rotation) v.applyQuaternion(app.viewport.camera.quaternion.clone().fromArray(by.rotation)); v.add(c); if (by.translation) v.add(new V(...by.translation)); }
          worst = Math.max(worst, Math.hypot(v.x - y[i], v.y - y[i + 1], v.z - y[i + 2]));
        }
      }
      return worst;
    };
  });
  const button = (text: string) => evaluate((t) => { const b = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((e) => e.textContent?.trim() === t); b?.click(); return !!b; }, text);
  const importModel = async (path: string, animation: string | null, offset: number[] = [0, 0, 0]) => {
    const before: number = await evaluate(() => (window as any).app.doc.undoStack.length);
    const point = await evaluate((file, move) => {
      const app = (window as any).app, p = app.doc.kmp.KTPT[0].pos.map((v: number, i: number) => v + move[i]);
      (window as any).imported = false;
      void app.importTrackModelPath(file, p).then(() => { (window as any).imported = true; });
      return p;
    }, path, offset);
    if (animation !== null) {
      await page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"] button')].some((b) => b.textContent?.trim() === "Import") || (window as any).imported, { timeout: 300000 });
      await button("Import");
    }
    await page.waitForFunction(() => (window as any).imported, { timeout: 600000 });
    if (await evaluate((n) => (window as any).app.doc.undoStack.length === n, before)) throw new Error(`${basename(path)} was not imported: ${await evaluate(() => [...document.querySelectorAll("[data-sonner-toast]")].map((e) => e.textContent).join(" | "))}`);
    await page.waitForFunction(() => (window as any).app.viewport.modelSelections().length > 0, { timeout: 60000 });
    const parts: number[] = await evaluate(() => [...new Set((window as any).app.viewport.modelSelections().map((p: any) => p.partIndex))] as number[]);
    return { point, parts };
  };
  // Drags the gizmo: how far what is drawn during the drag and afterwards is from the shape moved.
  const drag = (parts: number[], mode: string, change: { translation?: number[]; rotation?: number[]; scale?: number[] }) => evaluate(async (list, kind, by) => {
    const w = window as any, app = w.app, vp = app.viewport;
    const before = [0, 20].map((f) => w.drawn(list, f)), rest = w.drawn(null);
    for (const name of Object.keys(before[0])) delete rest[name];
    vp.setMode(kind);
    const at = vp.pivot.position.toArray(), box = w.box(before[0]), centred = Math.max(...at.map((v: number, i: number) => Math.abs(v - (box.min[i] + box.max[i]) / 2)));
    const group = vp.courseGroup.children[0], steps = app.doc.undoStack.length;
    vp.onGizmoDragging(true);
    if (by.translation) vp.pivot.position.set(...at.map((v: number, i: number) => v + by.translation[i]));
    if (by.rotation) vp.pivot.quaternion.fromArray(by.rotation);
    if (by.scale) vp.pivot.scale.fromArray(by.scale);
    vp.onGizmoChange();
    const move = { center: at, ...by };
    const preview = Math.max(...[0, 20].map((f, i) => w.apart(before[i], w.drawn(list, f), move)));
    vp.onGizmoDragging(false);
    for (let i = 0; i < 600 && (vp.courseGroup.children[0] === group || app.busy); i++) await new Promise((r) => setTimeout(r, 100));
    const after = Math.max(...[0, 20].map((f, i) => w.apart(before[i], w.drawn(list, f), move))), others = w.drawn(null);
    for (const name of Object.keys(before[0])) delete others[name];
    return { preview, after, others: w.apart(rest, others), centred, size: Math.max(...box.size), steps: app.doc.undoStack.length - steps };
  }, parts, mode, change);
  const inspector = () => evaluate(() => document.querySelector("[data-model-size-value]")?.getAttribute("data-model-size-value")?.split(",").map(Number) || []);
  const shot = async (name: string) => {
    if (!process.env.SHOT) return;
    await evaluate(() => {
      const w = window as any, vp = w.app.viewport, box = w.box(w.drawn([...new Set(vp.modelSelections().map((p: any) => p.partIndex))])), c = box.min.map((v: number, i: number) => (v + box.max[i]) / 2), d = Math.max(...box.size, 200) * 1.5;
      vp.controls.target.set(c[0], c[1], c[2]); vp.camera.position.set(c[0] + d * .8, c[1] + d * .5, c[2] + d * .8); vp.controls.update(); vp.needsRender = true;
    });
    await Bun.sleep(700);
    await page.screenshot({ path: `${process.env.SHOT}-${name}.png` });
  };
  const turn = [0.1464466, 0.3535534, 0.3535534, 0.8535534].map((v, _, q) => v / Math.hypot(...q));
  const good = (r: any) => r.preview < r.size * .002 && r.after < r.size * .002 && r.others < .01 && r.centred < r.size * .01 && r.steps === 1;
  const told = (r: any) => `drawn ${r.preview.toFixed(2)} off while dragging, ${r.after.toFixed(2)} after, gizmo ${r.centred.toFixed(1)} from the middle, rest of the track ${r.others.toFixed(2)}, size ${Math.round(r.size)}${r.steps === 1 ? "" : `, ${r.steps} steps`}`;

  const jobs = [...wanted.map((kind) => ({ name: kind, path: join(samples, `${kind}.glb`) })), ...given.map((path) => ({ name: basename(path).slice(0, 24), path }))];
  for (const { name, path } of jobs) {
    const track = join(files, "Race", "Course", "beginner_course.szs");
    copyFileSync(original, track);
    await evaluate(async (t) => { const a = (window as any).app; a.doc.dirty = false; await a.openPath(t); }, track);
    await page.waitForFunction(() => (window as any).app.doc.kmp.KTPT.length > 0 && (window as any).app.viewport.courseGroup.children.length, { timeout: 60000 });
    const { point, parts } = await importModel(path, name === "still" ? null : "");
    const first = await evaluate((list) => { const w = window as any, box = w.box(w.drawn(list)); return box; }, parts);
    const size = Math.max(...first.size), foot = [(first.min[0] + first.max[0]) / 2, first.min[1], (first.min[2] + first.max[2]) / 2];
    check(Math.max(...foot.map((v: number, i: number) => Math.abs(v - point[i]))) < size * .01, `${name}: stands on the point it was placed on (${foot.map((v: number, i: number) => (v - point[i]).toFixed(1)).join(", ")} off)`);
    const measured = await inspector();
    check(measured.length === 3 && measured.every((v, i) => Math.abs(v - first.size[i]) <= Math.max(2, size * .01)), `${name}: the Inspector has its size (${measured.join(" × ")}, drawn ${first.size.map(Math.round).join(" × ")})`);
    await shot(`${name}-imported`);
    const start = await evaluate((list) => { const w = window as any; w.start = [0, 20].map((f) => w.drawn(list, f)); return w.app.doc.undoStack.length; }, parts);
    let r = await drag(parts, "translate", { translation: [700, 250, -400] });
    check(good(r), `${name}: moved, ${told(r)}`);
    r = await drag(parts, "rotate", { rotation: turn });
    check(good(r), `${name}: turned, ${told(r)}`);
    r = await drag(parts, "scale", { scale: [2.5, 2.5, 2.5] });
    check(good(r), `${name}: scaled, ${told(r)}`);
    r = await drag(parts, "scale", { scale: [1, 1.5, .6] });
    check(good(r), `${name}: scaled unevenly after being turned, ${told(r)}`);
    r = await drag(parts, "rotate", { rotation: turn });
    check(good(r), `${name}: turned again, ${told(r)}`);
    await shot(`${name}-moved`);
    // Scale in the Inspector, from the middle of its base.
    const scaled = await evaluate(async (list) => {
      const w = window as any, app = w.app, before = [0, 20].map((f) => w.drawn(list, f)), box = w.box(before[0]);
      await app.scaleModelPieces(app.viewport.modelSelections(), 2, { collision: false });
      await new Promise((r) => setTimeout(r, 300));
      const move = { center: [(box.min[0] + box.max[0]) / 2, box.min[1], (box.min[2] + box.max[2]) / 2], scale: [2, 2, 2] };
      return Math.max(...[0, 20].map((f, i) => w.apart(before[i], w.drawn(list, f), move))) / Math.max(...box.size);
    }, parts);
    check(scaled < .004, `${name}: Scale ×2 in the Inspector (${(scaled * 100).toFixed(2)}% off)`);
    // One piece of it, as with Alt + click.
    const pieces = await evaluate((list) => { const vp = (window as any).app.viewport; vp.selectModelPiece(list[0], 0); return vp.modelSelections().length; }, parts);
    const piece = await evaluate(async (list) => {
      const w = window as any, app = w.app, vp = app.viewport, chosen = vp.modelSelections()[0], mesh = chosen.mesh.name, own = new Set(chosen.vertexIndices as number[]);
      const before = w.drawn(list), steps = app.doc.undoStack.length, group = vp.courseGroup.children[0], moved = structuredClone(before);
      for (const i of own) moved[mesh][i * 3 + 1] += 300;
      vp.setMode("translate");
      vp.onGizmoDragging(true);
      vp.pivot.position.y += 300;
      vp.onGizmoChange();
      vp.onGizmoDragging(false);
      for (let i = 0; i < 50 && vp.courseGroup.children[0] === group; i++) await new Promise((r) => setTimeout(r, 100));
      const now = w.drawn(list), size = Math.max(...w.box(before).size);
      return { changed: app.doc.undoStack.length - steps, moved: w.apart(moved, now) / size, same: w.apart(before, now) / size, message: [...document.querySelectorAll("[data-sonner-toast]")].map((e) => e.textContent).join(" | ") };
    }, parts);
    if (piece.changed) check(piece.moved < .004, `${name}: one piece moved alone (${(piece.moved * 100).toFixed(2)}% off)`);
    else check(piece.same < 1e-6 && /select (all of it|the whole model)/.test(piece.message), `${name}: a piece that cannot move alone stays, and it says why (${piece.message.slice(0, 160)})`);
    // Another import puts the whole model through the conversion tools again.
    if (pieces) await evaluate((list) => { const w = window as any; w.app.viewport.selectModelParts(list); w.then = [0, 20].map((f) => w.drawn(list, f)); }, parts);
    for (const [label, other, animation] of [["an animated model", "rig.glb", ""], ["a model that stands still", "still.obj", null]] as const) {
      await importModel(join(samples, other), animation, [3000, 0, 0]);
      const kept = await evaluate((list) => { const w = window as any; return Math.max(...[0, 20].map((f, i) => w.apart(w.then[i], w.drawn(list, f)))); }, parts);
      check(kept < size * .01, `${name}: importing ${label} after it leaves it as it was (${kept.toFixed(2)} off)`);
    }
    // Saved and opened again.
    await evaluate(() => { const app = (window as any).app; void app.cmd("save"); });
    // A heavy model makes the track check ask first.
    await page.waitForFunction(() => !(window as any).app.doc.dirty || [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].some((b) => b.textContent?.trim() === "Save anyway"), { timeout: 60000 });
    if (await evaluate(() => (window as any).app.doc.dirty)) { console.log(`    ${name}: ${await evaluate(() => document.querySelector('[role="dialog"]')?.textContent?.slice(0, 700))}`); await button("Save anyway"); }
    await page.waitForFunction(() => !(window as any).app.doc.dirty, { timeout: 60000 });
    await evaluate(async (t) => { const a = (window as any).app; await a.openPath(t); }, track);
    await page.waitForFunction(() => (window as any).app.doc.undoStack.length === 0 && (window as any).app.viewport.courseGroup.children.length > 0, { timeout: 60000 });
    const opened = await evaluate((list) => { const w = window as any; return Math.max(...[0, 20].map((f, i) => w.apart(w.then[i], w.drawn(list, f)))); }, parts);
    check(opened < size * .01, `${name}: saved and opened again (${opened.toFixed(2)} off)`);
    void start;
  }
  // Deleting an animated model leaves the bones of the others as they are, also through the next import.
  if (wanted.length && existsSync(join(samples, "rig.glb"))) {
    const track = join(files, "Race", "Course", "beginner_course.szs");
    copyFileSync(original, track);
    await evaluate(async (t) => { const a = (window as any).app; a.doc.dirty = false; await a.openPath(t); }, track);
    const gone = await importModel(join(samples, "nested.glb"), ""), kept = await importModel(join(samples, "rig.glb"), "", [1500, 0, 0]);
    const height = await evaluate((list) => { const w = window as any; w.start = [0, 20].map((f) => w.drawn(list, f)); return w.box(w.start[0]).size[1]; }, kept.parts);
    const still = () => evaluate((list) => { const w = window as any; return Math.max(...[0, 20].map((f, i) => w.apart(w.start[i], w.drawn(list, f)))); }, kept.parts);
    await evaluate(async (list) => { const app = (window as any).app; app.viewport.selectModelParts(list); await app.deleteSelectedModel(); }, gone.parts);
    const off = await still();
    check(off < height * .01, `deleting an animated model leaves the other as it was (${off.toFixed(2)} off)`);
    const third = await importModel(join(samples, "rig.glb"), "", [3000, 0, 0]), after = await still();
    check(after < height * .01, `so does an import after that (${after.toFixed(2)} off)`);
    const tall = await evaluate((list) => { const w = window as any; return w.box(w.drawn(list)).size[1]; }, third.parts);
    check(Math.abs(tall - height) < height * .01, `and the model imported then has its own shape (${Math.round(tall)} high, the same one before ${Math.round(height)})`);
  }
  // Ctrl+Z, the size question and the collision, on an animated model.
  if (jobs.length && existsSync(join(samples, "rig.glb"))) {
    const track = join(files, "Race", "Course", "beginner_course.szs");
    copyFileSync(original, track);
    await evaluate(async (t) => { const a = (window as any).app; a.doc.dirty = false; await a.openPath(t); a.setSetting("askModelScale", true); }, track);
    const { parts } = await (async () => {
      const going = importModel(join(samples, "rig.glb"), "");
      await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.textContent?.includes("How big should"), { timeout: 90000 });
      check(/500 × /.test(await page.$eval('[role="dialog"]', (el: Element) => el.textContent || "")), "the size of an animated model is asked too, and is the real one");
      await page.click('[aria-label="Scale ×10"]');
      check(await button("Scale ×10"), "×10 is chosen");
      return going;
    })();
    await page.waitForFunction(() => Number(document.querySelector("[data-model-size-value]")?.getAttribute("data-model-size-value")?.split(",")[1]) > 4000, { timeout: 60000 });
    const grown = await evaluate((list) => { const w = window as any; w.start = [0, 20].map((f) => w.drawn(list, f)); return w.box(w.start[0]).size[1]; }, parts);
    check(Math.abs(grown - 5000) < 20, `it is ten times larger, and still one model (${Math.round(grown)} high)`);
    await drag(parts, "translate", { translation: [700, 250, -400] });
    await drag(parts, "rotate", { rotation: turn });
    const back = await evaluate(async (list) => {
      const w = window as any, app = w.app;
      for (let i = 0; i < 2; i++) { app.doc.undo(); await new Promise((r) => setTimeout(r, 1200)); }
      return Math.max(...[0, 20].map((f, i) => w.apart(w.start[i], w.drawn(list, f))));
    }, parts);
    check(back < 1, `Ctrl+Z twice puts it back (${back.toFixed(2)} off)`);
    await evaluate((list) => { const w = window as any; w.app.viewport.selectModelParts(list); void w.app.generateCollisionForSelection(); }, parts);
    await page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"] button')].some((b) => b.textContent?.trim() === "Generate"), { timeout: 60000 });
    const count = await evaluate(() => (window as any).app.doc.kcl.count);
    await button("Generate");
    await page.waitForFunction((n) => (window as any).app.doc.kcl.count > n && !document.querySelector('[role="dialog"]'), { timeout: 60000 }, count);
    const kcl = () => evaluate((n) => {
      const k = (window as any).app.doc.kcl, min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = n * 9; i < k.count * 9; i++) { min[i % 3] = Math.min(min[i % 3], k.verts[i]); max[i % 3] = Math.max(max[i % 3], k.verts[i]); }
      return [...min, ...max];
    }, count);
    const shape = () => evaluate((list) => { const w = window as any, b = w.box(w.drawn(list)); return [...b.min, ...b.max]; }, parts);
    const far = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
    check(far(await kcl(), await shape()) < 60, "the collision generated for it has its shape");
    await evaluate((list) => { const app = (window as any).app; app.setTab("outline"); app.stopTool(); app.viewport.selectModelParts(list); }, parts);
    await drag(parts, "translate", { translation: [1500, 0, 600] });
    await page.waitForFunction(() => document.body.textContent?.includes("Its collision did not move with it"), { timeout: 30000 });
    await evaluate(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Move it too")?.click());
    await Bun.sleep(1500);
    check(far(await kcl(), await shape()) < 60, "Move it too brings the collision under it");
  }
  check(!errors.length, `no page errors ${errors.slice(0, 3).join(" | ")}`);
  console.log(`model move smoke: ${passed} passed, ${failed} failed`);
} catch (error) {
  if (process.env.SHOT) await page?.screenshot({ path: `${process.env.SHOT}-failed.png` }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  worker?.terminate();
  try { rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}
process.exit(failed ? 1 : 0);
