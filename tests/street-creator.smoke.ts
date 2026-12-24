// The street creator in the real interface: a road shaped on its own (turned, mirrored, more points,
// a centre line), with an ice zone, snow, street lamps and item boxes, put on Luigi Circuit (a
// temporary copy) where it is clicked, in one step that Undo takes back; then moved with its
// collision and objects, changed again, saved and reopened.
import puppeteer from "puppeteer-core";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const game = process.env.MKWII_GAME_DIR || "";
const source = [join(game, "Race", "Course", "beginner_course.szs.bak"), join(game, "Race", "Course", "beginner_course.szs")].find((p) => game && existsSync(p));
const snowTrack = join(game, "Race", "Course", "boardcross_course.szs");
if (!source || !existsSync(snowTrack)) { console.log("skip: MKWII_GAME_DIR with beginner_course.szs and boardcross_course.szs is needed"); process.exit(0); }

const dir = await mkdtemp(join(tmpdir(), "mkwii-street-")), files = join(dir, "files"), course = join(files, "Race", "Course");
mkdirSync(course, { recursive: true });
const track = join(course, "beginner_course.szs");
copyFileSync(source, track); copyFileSync(snowTrack, join(course, "boardcross_course.szs"));
await writeFile(join(dir, "settings.json"), JSON.stringify({ tourDone: true, welcomeDone: true, discordActivity: false, tracksMovedNoticeSeen: true, keepBackups: false, workspace: files }));
const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null, failed = false;
const watchdog = setTimeout(() => { console.error("Street creator smoke timed out"); process.exit(1); }, 240000); watchdog.unref();
const check = (ok: boolean, label: string) => { if (!ok) throw Error(label); console.log("ok  " + label); };
async function chooseOption(page: any, selector: string, value: string) {
  await page.click(selector);
  await page.waitForFunction((v: string) => [...document.querySelectorAll('[role="option"]')].some((o) => o.getAttribute("data-value") === v), { timeout: 10000 }, value);
  await page.evaluate((v: string) => { ([...document.querySelectorAll('[role="option"]')].find((o) => o.getAttribute("data-value") === v) as HTMLElement).click(); }, value);
  await page.waitForFunction((s: string, v: string) => document.querySelector(s)?.getAttribute("data-value") === v, { timeout: 10000 }, selector, value);
}
try {
  const port = await new Promise<number>((done, fail) => { worker.onmessage = (e) => { if (e.data?.type === "ready") done(e.data.port); if (e.data?.type === "error") fail(Error(e.data.message)); }; worker.postMessage({ type: "start", token: "street", settingsDir: dir, dolphin: false }); });
  browser = await puppeteer.launch({ executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1500,1000"], protocolTimeout: 240000 });
  const page = await browser.newPage(), errors: string[] = [];
  await page.setViewport({ width: 1500, height: 1000 }); page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${port}/?t=street`, { waitUntil: "networkidle0" });
  const open = async () => {
    await page.evaluate(async (path) => { const a = (window as any).app; a.doc.dirty = false; await a.openPath(path); }, track);
    await page.waitForFunction(() => (window as any).app.doc.kmp?.KTPT.length > 0 && (window as any).app.viewport.courseGroup.children.length, { timeout: 60000 });
  };
  await open();
  // The view looks at the start, from behind it: the road is placed there, along the view.
  const before = await page.evaluate(() => {
    const a = (window as any).app, vp = a.viewport, p = a.doc.kmp.KTPT[0].pos;
    vp.controls.target.set(p[0], p[1], p[2]); vp.camera.position.set(p[0] - 3000, p[1] + 3000, p[2] - 3000); vp.camera.lookAt(p[0], p[1], p[2]);
    const objects = a.assets.brres(a.doc.szs, "course_model.brres").models.find((m: any) => m.name === "course").objects.length;
    return { kcl: a.doc.kcl.count, gobj: a.doc.kmp.GOBJ.length, ckpt: a.doc.kmp.CKPT.reduce((n: number, g: any) => n + g.points.length, 0), objects, y: p[1] };
  });
  await page.evaluate(() => { (window as any).done = false; void (window as any).app.cmd("addStreet").then(() => { (window as any).done = true; }); });
  await page.waitForSelector("[data-street-creator]");
  const tabs = await page.$$eval('[role="dialog"] [role="tab"]', (list) => list.map((t) => t.textContent?.trim()));
  check(tabs.length === 5 && tabs[3]!.includes("Effects") && tabs[4]!.includes("Items"), "the street creator has its own steps, with Effects");
  check(!(await page.$('[data-track-templates]')) && !(await page.$('[aria-label="Draw a shortcut"]')) && !!(await page.$('[aria-label="Draw by hand"]')), "no track templates or shortcuts, but drawing by hand");
  check(!(await page.$("[data-ground-points]")), "the road is shaped on its own, not over the track");
  check(!!(await page.$('[data-map-zoom] [aria-label="Show 2D layout"]')) && !!(await page.$('[data-map-zoom] [aria-label="Show 3D preview"]')), "2D and 3D are in the map's corner, beside the zoom");
  await page.click('[data-street-preset="Curve"]');
  // A double-click off the road, with its first end (A) selected, carries the road on from A.
  {
    const canvas = (await page.$('[data-testid="generator-canvas"]'))!, box = (await canvas.boundingBox())!;
    const points = () => canvas.evaluate((c: any) => ({ count: Number(c.dataset.pointCount), selected: Number(c.dataset.selectedIndex) }));
    const before = await points();
    await page.mouse.click(box.x + box.width * .08, box.y + box.height * .92, { clickCount: 2 });
    await Bun.sleep(200);
    const after = await points();
    check(before.selected === 0 && after.count === before.count + 1 && after.selected === 0, `a double-click off the road adds a point before A (${JSON.stringify([before, after])})`);
  }
  // Drawn by hand: an open road from where the stroke starts to where it ends, then the curve again.
  {
    await page.click('[aria-label="Draw by hand"]');
    await Bun.sleep(200);
    // The short curve would open the drawing close up, where any bend drawn is too tight for the road.
    const area = Number(await page.$eval('[aria-label="Drawing area width"]', (e: any) => e.value));
    check(area >= 2800 * 25, `drawing opens zoomed out to 25 road widths (${area})`);
    const canvas = (await page.$('[data-testid="generator-canvas"]'))!, box = (await canvas.boundingBox())!;
    const at = (t: number) => [box.x + box.width * (.5 + Math.sin(t * Math.PI * 2) * .2), box.y + box.height * (.9 - t * .8)] as const;
    await page.mouse.move(...at(0));
    await page.mouse.down();
    for (let i = 1; i <= 60; i++) await page.mouse.move(...at(i / 60));
    await page.mouse.up();
    await Bun.sleep(300);
    const drawn = await canvas.evaluate((c: any) => Number(c.dataset.pointCount));
    const open = await page.$eval('[aria-label="Closed loop"]', (e: any) => e.getAttribute("data-state") === "unchecked");
    const error = await page.evaluate(() => document.querySelector('[role="alert"]')?.textContent || "");
    check(drawn >= 4 && drawn <= 120 && open && !error, `a road drawn by hand stays open (${drawn} points${error ? `, ${error}` : ""})`);
    await page.click('[data-street-preset="Curve"]');
  }
  for (const label of ["Turn the layout right", "Mirror the layout", "Add more points", "Flatten the layout"]) await page.click(`[aria-label="${label}"]`);
  await Bun.sleep(300);
  // A real click: the steps change on the mouse press.
  const clickText = async (selector: string, text: string) => {
    for (const handle of await page.$$(selector)) if ((await handle.evaluate((e) => e.textContent || "")).includes(text)) { await handle.click(); return; }
    throw Error(`No ${text}`);
  };
  await clickText('[role="dialog"] [role="tab"]', "Road");
  await chooseOption(page, '[aria-label="Centre line"]', "dashed");
  check(await page.$eval('[aria-label="Kerbs"]', (e: any) => e.getAttribute("data-state") === "checked"), "kerbs are on by default");
  await clickText('[role="dialog"] [role="tab"]', "Effects");
  await page.waitForSelector('[data-effects-step][data-state="active"]');
  await chooseOption(page, '[aria-label="Kind of zone to draw"]', "ice");
  await page.click('[aria-label="Add a zone"]');
  await chooseOption(page, '[aria-label="Weather"]', "snow");
  await chooseOption(page, '[aria-label="Street lamps"]', "some");
  await page.waitForSelector('[data-zone="0"]');
  check(await page.$eval('[aria-label="Zone 1 kind"]', (e: any) => e.getAttribute("data-value")) === "ice", "a zone is added with the chosen kind");
  await clickText('[role="dialog"] [role="tab"]', "Items");
  check(!(await page.$('[aria-label="Laps"]')) && !(await page.evaluate(() => document.body.textContent?.includes("Key checkpoints"))), "the Items step has no laps or checkpoints");
  await page.click('[aria-label="Item box rows"]', { clickCount: 3 }); await page.keyboard.type("1"); await page.keyboard.press("Tab");
  check(await page.evaluate(() => !document.querySelector("[data-generate-blocked]")), "the road has no problems to fix");
  await clickText('[role="dialog"] button', "Add road to track");
  // Then a click on the track: over the start, 1500 up (a bridge on pillars).
  await page.waitForFunction(() => (window as any).app.viewport.tool?.kind === "PICK", { timeout: 10000 });
  await page.evaluate((y) => { const a = (window as any).app, p = a.doc.kmp.KTPT[0].pos; a.placeAt([p[0], y + 1500, p[2]]); }, before.y);
  // The bridge goes through the banner over the start line: its walls are found, and kept here.
  await page.waitForFunction(() => (window as any).done || document.body.textContent?.includes("Take out the track's walls"), { timeout: 180000 });
  const asked = await page.evaluate(() => !(window as any).done);
  if (asked) await clickText('[role="dialog"] button, [role="alertdialog"] button', "Keep them");
  check(asked, "the track's walls the bridge goes through are found and asked about");
  await page.waitForFunction(() => (window as any).done, { timeout: 180000 });
  const toasts = await page.evaluate(() => [...document.querySelectorAll("[data-sonner-toast]")].map((e) => e.textContent).join(" | "));
  check(toasts.includes("Road added"), `the road is added: ${toasts.slice(0, 200)}`);
  const state = () => page.evaluate(() => {
    const a = (window as any).app, d = a.doc, model = a.assets.brres(d.szs, "course_model.brres").models.find((m: any) => m.name === "course");
    return {
      kcl: d.kcl.count, gobj: d.kmp.GOBJ.length, ckpt: d.kmp.CKPT.reduce((n: number, g: any) => n + g.points.length, 0), objects: model.objects.length,
      road: model.objects.filter((o: any) => /^Road/.test(o.name)).length, ice: [...d.kcl.flags].some((f: number) => (f & 0x1F) === 0x05),
      snow: d.kmp.GOBJ.some((o: any) => o.objectId === 0x2ef), boxes: d.kmp.GOBJ.filter((o: any) => o.objectId === 0x65).map((o: any) => [...o.pos]),
      roads: a.primitiveStore().primitives.filter((p: any) => p.spec.shape === "street").map((p: any) => ({ id: p.id, parts: p.parts.length, objects: p.objects.length, matrix: p.matrix })),
      files: (function list(node: any, path = ""): string[] { return node.children ? node.children.flatMap((c: any) => list(c, path ? `${path}/${c.name}` : c.name)) : [path]; })(d.szs).filter((p: string) => /EnvSnow/i.test(p)),
    };
  });
  const after = await state();
  check(after.kcl > before.kcl + 200 && after.ice, `its collision is added, ice included (${before.kcl} -> ${after.kcl})`);
  check(after.road > 0 && after.objects > before.objects, `its model is in the course model (${after.road} parts)`);
  check(after.snow && after.files.length >= 2, `snow is placed with its effect files (${after.files.join(", ")})`);
  check(after.ckpt === before.ckpt, "the track's checkpoints are left as they were");
  check(after.roads.length === 1 && after.roads[0].parts === after.road && after.roads[0].objects > 0, `the road is kept as a road (${JSON.stringify(after.roads[0] && { ...after.roads[0], matrix: undefined })})`);
  check(Math.abs(after.roads[0].matrix[7] - (before.y + 1500)) < 1, "it is put at the height of the place clicked");
  check(after.boxes.length >= 4, `its item boxes are placed (${after.boxes.length})`);
  await page.waitForSelector("[data-edit-street]", { timeout: 10000 });
  check(true, "the Inspector offers Edit this road…");
  // Moving the road with the gizmo moves its collision and objects with it.
  const moved = await page.evaluate(async () => {
    const a = (window as any).app, vp = a.viewport, d = a.doc;
    const kept = a.primitiveStore().primitives[0].objects.filter((k: any) => !k.fixed);
    const ours = d.kmp.GOBJ.filter((o: any) => kept.some((k: any) => k.objectId === o.objectId && Math.hypot(o.pos[0] - k.pos[0], o.pos[1] - k.pos[1], o.pos[2] - k.pos[2]) < 1));
    const boxes = ours.map((o: any) => [...o.pos]);
    const before = d.kcl.count;
    d.beginEdit();
    const targets = new Map();
    for (const piece of vp.modelSelections(vp.geometrySelection)) {
      const t = targets.get(piece.mesh) || { mesh: piece.mesh, modelName: piece.modelName, partIndex: piece.partIndex, vertexIndices: new Set(), positionIndices: new Set() };
      for (const i of piece.vertexIndices) t.vertexIndices.add(i);
      for (const i of piece.positionIndices) t.positionIndices.add(i);
      targets.set(piece.mesh, t);
    }
    vp.emit("move-model-parts", { targets: [...targets.values()], mode: "translate", center: [0, 0, 0], translation: [0, 0, 4000], rotation: [0, 0, 0, 1], scale: [1, 1, 1], restore: () => {} });
    await new Promise((r) => setTimeout(r, 1500));
    const after = ours.map((o: any) => [...o.pos]);
    const road = a.primitiveStore().primitives.find((p: any) => p.spec.shape === "street");
    return { parts: targets.size, before, after: d.kcl.count, shift: after.map((p: number[], i: number) => p[2] - boxes[i][2]), z: road.matrix[11] };
  });
  check(moved.parts === after.road && moved.after === moved.before && moved.shift.length === 4 && moved.shift.every((s: number) => Math.abs(s - 4000) < 1) && Math.abs(moved.z - after.roads[0].matrix[11] - 4000) < 1, `the whole road moves, its item boxes and collision with it (${JSON.stringify(moved)})`);
  // Changed again: the street creator opens with the road, Apply rebuilds it where it is now.
  await page.evaluate(() => { (window as any).done = false; void (window as any).app.editStreet((window as any).app.primitiveStore().primitives[0].id).then(() => { (window as any).done = true; }); });
  await page.waitForSelector("[data-street-creator]");
  check(await page.evaluate(() => document.querySelector("[data-street-creator]")?.textContent === "Edit road"), "the street creator opens the road to change it");
  await clickText('[role="dialog"] [role="tab"]', "Road");
  await page.click('[aria-label="Kerbs"]');
  await clickText('[role="dialog"] button', "Apply");
  // Moved, the road may stand on other walls: kept too. Those kept before are not asked about again.
  await page.waitForFunction(() => (window as any).done || document.body.textContent?.includes("Take out the track's walls"), { timeout: 180000 });
  if (!(await page.evaluate(() => (window as any).done))) await clickText('[role="dialog"] button, [role="alertdialog"] button', "Keep them");
  await page.waitForFunction(() => (window as any).done, { timeout: 180000 });
  const edited = await page.evaluate(() => { const a = (window as any).app, road = a.primitiveStore().primitives; return { roads: road.length, kerbs: road[0].spec.params.kerbs, z: road[0].matrix[11], kcl: a.doc.kcl.count, boxes: a.doc.kmp.GOBJ.filter((o: any) => o.objectId === 0x65).length }; });
  check(edited.roads === 1 && edited.kerbs === false && Math.abs(edited.z - moved.z) < 1 && edited.boxes === after.boxes.length, `Apply changes the road where it stands, without a second copy (${JSON.stringify(edited)})`);
  await page.evaluate(async () => { const a = (window as any).app; await a.cmd("undo"); await a.cmd("undo"); await a.assets.setTrack(a.doc.szs); });
  const back = await page.evaluate(() => (window as any).app.doc.kcl.count);
  check(back === after.kcl, "Undo takes back the change and the move");
  await page.evaluate(async () => { const a = (window as any).app; await a.cmd("undo"); await a.assets.setTrack(a.doc.szs); });
  const undone = await state();
  check(undone.kcl === before.kcl && undone.gobj === before.gobj && undone.objects === before.objects && !undone.files.length, "one Undo takes away the model, collision, objects and files");
  await page.evaluate(async () => { const a = (window as any).app; await a.cmd("redo"); await a.assets.setTrack(a.doc.szs); });
  check((await state()).kcl === after.kcl, "Redo puts it back");
  await page.evaluate(() => { (window as any).saved = false; void (window as any).app.save().then(() => { (window as any).saved = true; }); });
  await page.waitForFunction(() => { const b = [...document.querySelectorAll('[role="dialog"] button')].find((e) => e.textContent?.trim() === "Save anyway") as any; b?.click(); return (window as any).saved; }, { timeout: 120000, polling: 300 });
  await open();
  const reopened = await state();
  check(reopened.kcl === after.kcl && reopened.road === after.road && reopened.snow, "the saved track has the road, its collision and the snow");
  // A second road from the end of the first to the start line, both ends joined. A wall put across
  // its way is found, taken out when the person agrees, and comes back when the road is removed.
  {
    const ends = await page.evaluate(() => {
      const a = (window as any).app, road = a.primitiveStore().primitives[0], m = road.matrix, p = road.spec.points[road.spec.points.length - 1];
      const apply = (v: number[]) => [0, 1, 2].map((r) => m[r * 4] * v[0] + m[r * 4 + 1] * v[1] + m[r * 4 + 2] * v[2] + m[r * 4 + 3]);
      return { a: apply([p.x, p.y || 0, p.z]), b: [...a.doc.kmp.KTPT[0].pos] };
    });
    const wall = await page.evaluate((ends) => {
      const d = (window as any).app.doc, mid = [0, 1, 2].map((i) => (ends.a[i] + ends.b[i]) / 2);
      const along = [ends.b[0] - ends.a[0], ends.b[2] - ends.a[2]], l = Math.hypot(along[0], along[1]), across = [-along[1] / l * 3000, along[0] / l * 3000];
      const tri = [mid[0] - across[0], mid[1] - 200, mid[2] - across[1], mid[0] + across[0], mid[1] - 200, mid[2] + across[1], mid[0], mid[1] + 900, mid[2]];
      const verts = new Float32Array(d.kcl.count * 9 + 9), flags = new Uint16Array(d.kcl.count + 1);
      verts.set(d.kcl.verts.subarray(0, d.kcl.count * 9)); verts.set(tri, d.kcl.count * 9);
      flags.set(d.kcl.flags.subarray(0, d.kcl.count)); flags[d.kcl.count] = 0x0c;
      d.kcl.verts = verts; d.kcl.flags = flags; d.kcl.count += 1;
      return Array.from(verts.subarray(verts.length - 9));
    }, ends);
    const hasWall = () => page.evaluate((w) => { const k = (window as any).app.doc.kcl; for (let t = 0; t < k.count; t++) { let same = true; for (let c = 0; c < 9 && same; c++) same = Math.abs(k.verts[t * 9 + c] - w[c]) < 5; if (same) return true; } return false; }, wall);
    check(await hasWall(), "a wall is put across the way of the second road");
    await page.evaluate(() => { (window as any).done = false; void (window as any).app.addStreet().then(() => { (window as any).done = true; }); });
    await page.waitForSelector("[data-street-creator]");
    await page.click('[data-street-preset="Straight"]');
    await chooseOption(page, '[aria-label="How the road is put on the track"]', "ab");
    await clickText('[role="dialog"] button', "Add road to track");
    for (const end of [ends.a, ends.b]) {
      await page.waitForFunction(() => (window as any).app.viewport.tool?.kind === "PICK", { timeout: 10000 });
      // End A a little off the first road's end: it snaps onto it.
      await page.evaluate((p) => (window as any).app.placeAt(p), end === ends.a ? [end[0] + 300, end[1], end[2] - 200] : end);
    }
    await page.waitForFunction(() => [...document.querySelectorAll('[role="alertdialog"], [role="dialog"]')].some((e) => e.textContent?.includes("Take out the track's walls")), { timeout: 180000 });
    await clickText('[role="dialog"] button, [role="alertdialog"] button', "Take them out");
    await page.waitForFunction(() => (window as any).done, { timeout: 180000 });
    const joined = await page.evaluate(() => {
      const a = (window as any).app, roads = a.primitiveStore().primitives.filter((p: any) => p.spec.shape === "street"), road = roads[roads.length - 1], m = road.matrix;
      const apply = (v: any) => [0, 1, 2].map((r) => m[r * 4] * v.x + m[r * 4 + 1] * (v.y || 0) + m[r * 4 + 2] * v.z + m[r * 4 + 3]);
      return { roads: roads.length, id: road.id, a: apply(road.spec.points[0]), b: apply(road.spec.points[road.spec.points.length - 1]), join: road.spec.params.join, removed: road.removedWalls?.length || 0 };
    });
    const close = (p: number[], q: number[]) => p.every((v, i) => Math.abs(v - q[i]) < 2);
    check(joined.roads === 2 && joined.join === "ab" && close(joined.a, ends.a) && close(joined.b, ends.b), `the second road runs from the end of the first to the start line (${JSON.stringify(joined)})`);
    check(joined.removed >= 1 && !(await hasWall()), `the wall on its way is taken out (${joined.removed} triangles)`);
    await page.evaluate((id) => (window as any).app.removeStreet(id), joined.id);
    check(await hasWall(), "removing the road puts the wall back");
  }
  if (process.env.STREET_OUT) copyFileSync(track, process.env.STREET_OUT);
  check(!errors.length, `no page errors ${errors.join(" | ")}`);
} catch (e) {
  failed = true; console.error(e);
} finally {
  await browser?.close(); worker.terminate();
  await rm(dir, { recursive: true, force: true }).catch(() => {});
}
process.exit(failed ? 1 : 0);
