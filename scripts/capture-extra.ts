// Refresh the README's images of the characters window, the texture editor, the object picker, the 2D map,
// game text, ambient sounds, the street creator and the shortcuts, from the game's own files
// (read only: nothing is saved).
// Usage: MKWII_GAME_DIR=<extracted game files> bun run scripts/capture-extra.ts [output-dir]
import puppeteer from "puppeteer-core";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const game = process.env.MKWII_GAME_DIR;
if (!game || !existsSync(join(game, "Race", "Common.szs"))) throw new Error("Set MKWII_GAME_DIR to the extracted game's files directory");
const output = process.argv[2] || join(import.meta.dir, "..", "docs", "images");
mkdirSync(output, { recursive: true });
const settings = mkdtempSync(join(tmpdir(), "mkwii-extra-"));
await Bun.write(join(settings, "settings.json"), JSON.stringify({ tourDone: true, welcomeDone: true, discordActivity: false, tracksMovedNoticeSeen: true, keepBackups: false, workspace: game }));
const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
try {
  const port: number = await new Promise((resolve) => {
    worker.onmessage = (event) => event.data?.type === "ready" && resolve(event.data.port);
    worker.postMessage({ type: "start", token: "extra", settingsDir: settings, dolphin: false });
  });
  browser = await puppeteer.launch({
    executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1600,950"], protocolTimeout: 700000,
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 950, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.log("[pageerror]", e.message));
  await page.goto(`http://127.0.0.1:${port}/?t=extra`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => !!(window as any).app?.viewport);
  const shot = async (name: string, wait = 900) => { await sleep(wait); await page.screenshot({ path: join(output, name) as `${string}.png` }); console.log(name); };
  const quiet = () => page.evaluate(() => document.querySelectorAll<HTMLElement>("[data-sonner-toast] [data-close-button]").forEach((b) => b.click()));
  const hideToasts = () => page.evaluate(() => document.querySelectorAll<HTMLElement>("[data-sonner-toaster]").forEach((t) => (t.style.display = "none")));
  const away = () => page.mouse.move(3, 400);
  // The X of the window on top, until none is left.
  const closeAll = async () => {
    for (let i = 0; i < 6 && await page.$('[role="dialog"]'); i++) {
      await page.evaluate(() => { const all = document.querySelectorAll('[role="dialog"]'); [...all[all.length - 1].querySelectorAll<HTMLButtonElement>("button")].find((b) => /^Close/.test(b.getAttribute("aria-label") || b.title || "") || b.textContent?.trim() === "Close")?.click(); });
      await sleep(600);
      if (i >= 2) { await page.keyboard.press("Escape"); await sleep(400); }
    }
    await closed();
  };
  const closed = () => page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 20000 });
  const clickText = async (selector: string, text: string, start = false) => {
    for (const handle of await page.$$(selector)) {
      const label = (await handle.evaluate((e) => e.textContent || "")).trim();
      if (start ? label.startsWith(text) : label.includes(text)) { await handle.click(); return; }
    }
    throw Error(`No ${text} in ${selector}`);
  };
  await page.evaluate((common) => (window as any).app.loadCommonFrom(common, true), join(game, "Race", "Common.szs"));
  await hideToasts();

  // ---- Characters and models ----
  await page.evaluate(() => { void (window as any).app.cmd("assets"); });
  await page.waitForSelector('input[placeholder^="Find character"]', { timeout: 60000 });
  await page.type('input[placeholder^="Find character"]', "Dry Bowser");
  await sleep(600);
  await clickText('[role="dialog"] button', "Flame Runner - 1P");
  await page.waitForFunction(() => document.body.innerText.includes("Animations (27)"), { timeout: 60000 });
  await away();
  await shot("assets.png", 2500);
  await clickText('[role="dialog"] [role="tab"]', "Animations");
  await sleep(600);
  await shot("assets-animations.png", 1500);
  await clickText('[role="dialog"] [role="tab"]', "Textures");
  await sleep(600);
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => b.textContent?.trim().startsWith("bone_koopa"))?.click());
  await page.waitForFunction(() => document.querySelectorAll('[role="dialog"]').length === 2, { timeout: 30000 });
  await away();
  await shot("assets-texture.png", 1500);
  await closeAll();

  // ---- A track of the game ----
  const open = async (name: string) => {
    await page.evaluate((path) => { const app = (window as any).app; app.doc.dirty = false; return app.openPath(path); }, join(game, "Race", "Course", name));
    await page.waitForFunction((n) => (window as any).app.doc.fileName === n && (window as any).app.doc.heights, { timeout: 120000 }, name);
    await page.evaluate(() => (window as any).app.loadTrackAssets?.());
    await sleep(2500);
    await quiet();
  };
  await open("castle_course.szs");
  await hideToasts();

  // The 2D map, on the checkpoints.
  await page.evaluate(() => (window as any).app.setMap2D(true));
  await page.waitForSelector("[data-map2d]");
  await clickText("button[aria-pressed]", "●Checkpoints");
  await away();
  await shot("map-2d.png", 1500);
  await page.evaluate(() => (window as any).app.setMap2D(false));
  await sleep(800);

  // The object picker, on the item box.
  await page.evaluate(() => { void (window as any).app.pickObject(0x65, "add"); });
  await page.waitForSelector('input[placeholder^="Search objects"]');
  await clickText('[role="dialog"] button', "Race", true);
  await sleep(400);
  await clickText('[role="dialog"] [role="option"]', "0x0065");
  await away();
  await shot("object-picker.png", 1500);
  await page.keyboard.press("Escape");
  await closed();

  // Ambient sounds.
  await page.evaluate(() => { void (window as any).app.addAmbientSound([0, 0, 0]); });
  await page.waitForFunction(() => document.body.innerText.includes("Add a sound here"), { timeout: 30000 });
  await away();
  await shot("ambient-sounds.png", 900);
  await page.keyboard.press("Escape");
  await closed();

  // The texture editor, from a part of the track model.
  await page.evaluate(() => (window as any).app.viewport.selectModelPiece(0, 3, true));
  await sleep(900);
  await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes("Edit texture"))?.click());
  await page.waitForSelector("[data-texture-painter]", { timeout: 30000 });
  await away();
  await shot("texture-editor.png", 1500);
  await closeAll();
  await page.evaluate(() => (window as any).app.viewport.selectGeometry(null));

  // Game text: the vote question in its game screen.
  await page.evaluate(() => { void (window as any).app.cmd("gameText"); });
  await page.waitForSelector('input[placeholder^="Find text"]', { timeout: 30000 });
  await page.type('input[placeholder^="Find text"]', "0x10FE");
  await page.waitForFunction(() => document.body.innerText.includes("Drawn from the game's own files"), { timeout: 30000 });
  await away();
  await shot("game-text-popup.png", 1200);
  await closeAll();

  // ---- The street creator, on Luigi Circuit ----
  await open("beginner_course.szs");
  await hideToasts();
  await page.evaluate(() => {
    const a = (window as any).app, vp = a.viewport, p = a.doc.kmp.KTPT[0].pos;
    vp.controls.target.set(p[0], p[1], p[2]); vp.camera.position.set(p[0] - 6000, p[1] + 5000, p[2] - 6000); vp.camera.lookAt(p[0], p[1], p[2]); vp.controls.update(); vp.needsRender = true;
  });
  await page.evaluate(() => { (window as any).done = false; void (window as any).app.cmd("addStreet").then(() => { (window as any).done = true; }); });
  await page.waitForSelector("[data-street-creator]");
  await page.click('[data-street-preset="S-bend"]');
  await sleep(400);
  await clickText('[role="dialog"] [role="tab"]', "Effects");
  await page.waitForSelector('[data-effects-step][data-state="active"]');
  const choose = async (selector: string, value: string) => {
    await page.click(selector);
    await page.waitForFunction((v) => [...document.querySelectorAll('[role="option"]')].some((o) => o.getAttribute("data-value") === v), { timeout: 10000 }, value);
    await page.evaluate((v) => ([...document.querySelectorAll('[role="option"]')].find((o) => o.getAttribute("data-value") === v) as HTMLElement).click(), value);
    await sleep(300);
  };
  await choose('[aria-label="Kind of zone to draw"]', "ice");
  await page.click('[aria-label="Add a zone"]');
  await choose('[aria-label="Street lamps"]', "some");
  await clickText('[role="dialog"] [role="tab"]', "Road");
  await choose('[aria-label="Centre line"]', "dashed");
  await clickText('[role="dialog"] [role="tab"]', "Shape");
  await away();
  await shot("street-creator.png", 1500);
  await clickText('[role="dialog"] button', "Add road to track");
  await page.waitForFunction(() => (window as any).app.viewport.tool?.kind === "PICK", { timeout: 10000 });
  await page.evaluate(() => { const a = (window as any).app, p = a.doc.kmp.KTPT[0].pos; const all = a.doc.kmp.ENPT.flatMap((g: any) => g.points.map((e: any) => e.pos));
    const middle = (i: number) => (Math.min(...all.map((q: number[]) => q[i])) + Math.max(...all.map((q: number[]) => q[i]))) / 2;
    a.placeAt([middle(0), p[1] + 1500, middle(2)]); }); // over the middle of the track, clear of the stands
  // The track's walls on the road, when there are any, are taken out.
  await page.waitForFunction(() => {
    [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button, [role="dialog"] button')].find((b) => b.textContent?.trim() === "Take them out")?.click();
    return (window as any).done;
  }, { timeout: 600000, polling: 500 });
  await page.waitForSelector("[data-edit-street]", { timeout: 20000 });
  await page.evaluate(() => {
    const a = (window as any).app, vp = a.viewport, road = a.primitiveStore().primitives.find((p: any) => p.spec.shape === "street");
    const m = road.matrix, at = [m[3], m[7], m[11]];
    vp.controls.target.set(at[0], at[1], at[2]); vp.camera.position.set(at[0] - 17000, at[1] + 14000, at[2] + 15000); vp.camera.lookAt(at[0], at[1], at[2]); vp.controls.update(); vp.needsRender = true;
  });
  await quiet();
  await away();
  await shot("street-placed.png", 3000);

  // ---- Every shortcut, in Help ----
  await page.keyboard.down("Control"); await page.keyboard.press("/"); await page.keyboard.up("Control");
  await page.waitForSelector("[data-shortcuts-help]", { timeout: 10000 });
  await away();
  await shot("shortcuts.png", 900);
  await page.keyboard.press("Escape");
} catch (error) {
  await (await browser?.pages())?.at(-1)?.screenshot({ path: join(tmpdir(), "mkwii-extra-failure.png") }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  worker.terminate();
  rmSync(settings, { recursive: true, force: true });
}
process.exit(0);
