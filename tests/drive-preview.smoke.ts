// The drive preview in the real interface: a kart at its real size drives the open track, then Esc
// goes back to editing with the view as it was. First without a game folder, on a track made with the
// generator: the plain kart stands in for the game's. Then, with MKWII_GAME_DIR, on a copy of a
// game track with the game's kart, in a temporary folder.
// bun run tests/drive-preview.smoke.ts            (SHOT=<prefix> saves screenshots)
// MKWII_GAME_DIR=<game>/files bun run tests/drive-preview.smoke.ts
import puppeteer from "puppeteer-core";
import { answerGeneratorFiles } from "./generator-files-answer";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const check = (ok: unknown, what: string) => { if (!ok) throw new Error(what); console.log("ok:", what); };

async function session(name: string, settings: Record<string, unknown>, temp: string, run: (page: any) => Promise<void>) {
  await Bun.write(join(temp, "settings.json"), JSON.stringify({ tourDone: true, welcomeDone: true, discordActivity: false, tracksMovedNoticeSeen: true, ...settings }));
  const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
  let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
  try {
    const port: number = await new Promise((res, rej) => {
      worker.onmessage = (e) => { if (e.data?.type === "ready") res(e.data.port); if (e.data?.type === "error") rej(new Error(e.data.message)); };
      worker.postMessage({ type: "start", token: name, settingsDir: temp, dolphin: false });
    });
    browser = await puppeteer.launch({
      executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
      headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1500,950"], protocolTimeout: 300000,
    });
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error: any) => errors.push(String(error)));
    await page.setViewport({ width: 1500, height: 950 });
    await page.goto(`http://127.0.0.1:${port}/?t=${name}`, { waitUntil: "networkidle0" });
    await run(page);
    check(!errors.length, `no errors in the page${errors.length ? ": " + errors.join(" | ") : ""}`);
  } finally {
    await browser?.close();
    worker.terminate();
  }
}

// Starts the preview from the toolbar, checks it, and leaves it with Esc.
async function drive(page: any, kart: "plain" | "game", shot: string) {
  const before = await page.evaluate(() => {
    const a = (window as any).app, vp = a.viewport;
    a.doc.select(String(a.doc.kmp.ENPT[0].points[0].uid));
    for (const objectId of [0x05, 0x66]) { const o = structuredClone(a.doc.kmp.GOBJ[0]); Object.assign(o, { uid: 9000000 + objectId, objectId, route: 0xffff, presence: 0x3f }); a.doc.kmp.GOBJ.push(o); }
    a.doc.invalidate(); vp.scheduleRebuild();
    vp.frameAll();
    return { camera: vp.camera.position.toArray(), enemy: vp.layers.ENPT, mode: a.settings.displayMode, selected: [...a.doc.selection] };
  });
  await page.waitForFunction(() => [9000005, 9000102].every((uid) => (window as any).app.viewport.pickables.some((o: any) => o.userData.key === String(uid))), { timeout: 20000 });
  check(true, "in the editor, a sound emitter and an invisible pole show as shapes");
  await page.click('[data-group="view"] [aria-label="Drive preview"]');
  await page.waitForSelector("[data-drive-preview]", { timeout: 120000 });
  check(await page.$eval("[data-drive-kart]", (el: Element) => el.getAttribute("data-drive-kart")) === kart, `the preview shows the ${kart === "plain" ? "plain kart without a game folder" : "game's kart"}`);
  check(await page.evaluate(() => !document.querySelector("[role=menubar]") && !document.querySelector("#sidebar-tabs")), "only the track and the kart show, without the menus and the panels");
  const first = await page.$eval("[data-drive-preview]", (el: Element) => Number(el.getAttribute("data-frame")));
  await page.waitForFunction((f: number) => Number(document.querySelector("[data-drive-preview]")?.getAttribute("data-frame")) > f + 60, { timeout: 60000 }, first);
  check(true, "the kart drives on its own");
  const state = await page.evaluate(() => {
    const a = (window as any).app, g = a.ghostView, k = g.kart;
    return { inScene: !!k.parent, simple: !!k.userData.simple, width: k.userData.size?.x, enemy: a.viewport.layers.ENPT, controls: a.viewport.controls.enabled };
  });
  check(state.inScene && state.simple === (kart === "plain") && state.width > 100 && state.width < 260, `the kart is in the 3D view at a kart's size (${Math.round(state.width)} units wide)`);
  check(!state.enemy && !state.controls, "the editing layers and the free camera are off during the drive");
  // Nothing the game would not draw: the sound emitter and the invisible pole added before are not there.
  const drawn = await page.evaluate(() => {
    const a = (window as any).app, vp = a.viewport, uids = new Set(vp.pickables.map((o: any) => o.userData.key));
    return { invisible: a.doc.kmp.GOBJ.filter((o: any) => [0x05, 0x66].includes(o.objectId)).map((o: any) => uids.has(String(o.uid))), overlays: vp.overlayGroup.visible };
  });
  check(drawn.invisible.length >= 2 && !drawn.invisible.includes(true) && !drawn.overlays, "sound emitters and invisible objects are not drawn");
  const width = await page.$eval("[data-road-width]", (el: Element) => Number(el.getAttribute("data-road-width")));
  check(width > 300, `the road's width is measured where the kart is (${width} units)`);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${shot}-behind.png` });
  // A click on the timeline jumps there, and the kart goes on driving from that place.
  const bar = await (await page.$("[data-drive-timeline]")).boundingBox();
  const frameNow = () => page.$eval("[data-drive-preview]", (el: Element) => ({ frame: Number(el.getAttribute("data-frame")), playing: el.getAttribute("data-playing") }));
  const total = await page.evaluate(() => (window as any).app.ghostView.drive.total);
  for (const part of [.7, .25]) {
    await page.mouse.move(bar.x + bar.width * part, bar.y + bar.height * .8);
    await page.waitForSelector("[data-drive-hover]");
    await page.mouse.click(bar.x + bar.width * part, bar.y + bar.height * .8);
    const now = await frameNow();
    check(Math.abs(now.frame / total - part) < .06 && now.playing === "true", `a click at ${part * 100}% of the timeline jumps there (${now.frame} of ${total}) and goes on driving`);
    await page.waitForFunction((f: number) => Number(document.querySelector("[data-drive-preview]")?.getAttribute("data-frame")) > f + 20, { timeout: 60000 }, now.frame);
  }
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${shot}-timeline.png` });
  await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>("[data-drive-preview] button")].find((b) => b.textContent?.trim() === "Driver")?.click());
  await page.waitForFunction(() => (window as any).app.ghostView?.kart.visible === false);
  check(true, "the driver's view hides the kart in front of the camera");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${shot}-driver.png` });
  await page.keyboard.press("Space");
  await page.waitForFunction(() => document.querySelector("[data-drive-preview]")?.getAttribute("data-playing") === "false");
  check(true, "Space pauses");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("[data-drive-preview]") && !(window as any).app.ghostView, { timeout: 10000 });
  const after = await page.evaluate(() => {
    const a = (window as any).app, vp = a.viewport;
    let karts = 0;
    vp.scene.traverse((o: any) => { if (o.name === "simple-kart" || o.name === "boost-flames") karts++; });
    return { camera: vp.camera.position.toArray(), enemy: vp.layers.ENPT, mode: a.settings.displayMode, controls: vp.controls.enabled, selected: [...a.doc.selection], menubar: !!document.querySelector("[role=menubar]"), karts };
  });
  check(after.menubar && after.controls && after.enemy === before.enemy && after.mode === before.mode, "Esc goes back to editing with the layers and the display as they were");
  check(after.camera.every((v: number, i: number) => Math.abs(v - before.camera[i]) < 1), "the camera is back where it was");
  check(JSON.stringify(after.selected) === JSON.stringify(before.selected), "the selection is back");
  check(after.karts === 0, "the kart is gone from the 3D view");
}

const temp = mkdtempSync(join(tmpdir(), "mkwii-drive-preview-"));
try {
  // Without a game folder: a generated track and the plain kart.
  await session("drive-plain", {}, join(temp), async (page) => {
    await page.evaluate(() => { (window as any).app.cmd("newTrack", true); });
    const dialogButton = (text: string) => page.evaluate((t: string) => { ([...document.querySelectorAll("[role=dialog] button")].find((b) => b.textContent?.includes(t)) as HTMLElement)?.click(); }, text);
    await page.waitForFunction(() => [...document.querySelectorAll("[role=dialog] button")].some((b) => b.textContent?.includes("Generate track")), { timeout: 30000 });
    await answerGeneratorFiles(page);
    await dialogButton("Generate track");
    await page.waitForFunction(() => [...document.querySelectorAll("[role=dialog] button")].some((b) => b.textContent?.includes("Start editing")), { timeout: 240000 });
    // The Track created window drives the new track straight away.
    await dialogButton("Drive it");
    await page.waitForSelector("[data-drive-preview]", { timeout: 120000 });
    check(!(await page.$("[role=dialog]")), "Drive it on the Track created window starts the drive preview");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("[data-drive-preview]") && document.querySelector("#sidebar-tabs"), { timeout: 10000 });
    await page.waitForFunction(() => (window as any).app.doc.kmp.ENPT.length > 0 && (window as any).app.doc.heights, { timeout: 60000 });
    await drive(page, "plain", "plain");
  });

  // With the game's files: a copy of Luigi Circuit and the Standard Kart M.
  const game = process.env.MKWII_GAME_DIR;
  if (game && existsSync(join(game, "Race", "Kart", "mdf_kart-mr.szs"))) {
    const files = join(temp, "files");
    mkdirSync(join(files, "Race", "Course"), { recursive: true });
    mkdirSync(join(files, "Race", "Kart"), { recursive: true });
    copyFileSync(join(game, "Race", "Common.szs"), join(files, "Race", "Common.szs"));
    copyFileSync(join(game, "Race", "Kart", "mdf_kart-mr.szs"), join(files, "Race", "Kart", "mdf_kart-mr.szs"));
    copyFileSync(join(game, "Race", "Course", "beginner_course.szs"), join(files, "Race", "Course", "beginner_course.szs"));
    await session("drive-game", { workspace: files }, temp, async (page) => {
      await page.evaluate(async (track: string) => { await (window as any).app.openPath(track); }, join(files, "Race", "Course", "beginner_course.szs"));
      await page.waitForFunction(() => (window as any).app.doc.kmp.ENPT.length > 0 && (window as any).app.doc.heights, { timeout: 60000 });
      await drive(page, "game", "game");
    });
  } else console.log("MKWII_GAME_DIR not set: the game's kart is not checked");
  console.log("drive preview smoke: all passed");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
process.exit(0);
