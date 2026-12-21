// The animation of a 3D model shown playing before the import, in the real interface on a copy of a game
// track: the dialog for a GLB (loaded as it is) and a BLEND (prepared with Blender), play, pause, the
// timeline, no animation, then the import of the chosen one; and a BRRES's CHR0 on the open model.
// MKWII_GAME_DIR=<game>/files bun run tests/animation-preview.smoke.ts      (SHOT=<prefix> saves screenshots)
import puppeteer from "puppeteer-core";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { convert3DToBRRES } from "../src/model-operations.ts";
import { parseBRRES } from "../web/js/formats/brres.js";

const game = process.env.MKWII_GAME_DIR;
if (!game || !existsSync(join(game, "Race", "Course", "castle_course.szs"))) {
  console.log("MKWII_GAME_DIR not set (or no castle_course.szs): skipped");
  process.exit(0);
}
const blender = process.env.MKWII_BLENDER || "C:\\Program Files\\Blender Foundation\\Blender 4.4\\blender.exe";
const temp = mkdtempSync(join(tmpdir(), "mkwii-animation-preview-")), files = join(temp, "files"), models = join(temp, "models");
mkdirSync(join(files, "Race", "Course"), { recursive: true });
mkdirSync(models);
copyFileSync(join(game, "Race", "Common.szs"), join(files, "Race", "Common.szs"));
copyFileSync(join(game, "Race", "Course", "castle_course.szs"), join(files, "Race", "Course", "castle_course.szs"));
await Bun.write(join(temp, "settings.json"), JSON.stringify({ tourDone: true, welcomeDone: true, discordActivity: false, tracksMovedNoticeSeen: true, askModelScale: false, workspace: files }));
Bun.spawnSync([blender, "-b", "--factory-startup", "--python", join(import.meta.dir, "model-samples.py"), "--", models], { stdout: "pipe", stderr: "pipe", windowsHide: true });

const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
const check = (ok: unknown, what: string) => { if (!ok) throw new Error(what); console.log("ok:", what); };
try {
  const rig = await convert3DToBRRES(join(models, "nested.glb"), "*", "rig");
  writeFileSync(join(temp, "rig.brres"), rig);
  const port: number = await new Promise((res, rej) => {
    worker.onmessage = (e) => { if (e.data?.type === "ready") res(e.data.port); if (e.data?.type === "error") rej(new Error(e.data.message)); };
    worker.postMessage({ type: "start", token: "animation-preview", settingsDir: temp, dolphin: false });
  });
  browser = await puppeteer.launch({
    executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1500,950"], protocolTimeout: 300000,
  });
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.setViewport({ width: 1500, height: 950 });
  await page.goto(`http://127.0.0.1:${port}/?t=animation-preview`, { waitUntil: "networkidle0" });
  await page.evaluate(async (track) => { await (window as any).app.openPath(track); }, join(files, "Race", "Course", "castle_course.szs"));
  await page.waitForFunction(() => (window as any).app.doc.kmp.KTPT.length > 0);

  const PREVIEW = "[data-animation-preview]";
  const state = () => page.$eval(PREVIEW, (el: any) => ({ state: el.dataset.animationPreview, shown: el.dataset.shown, frame: Number(el.dataset.frame) }));
  const ready = async () => {
    await page.waitForFunction((s) => document.querySelector<HTMLElement>(s)?.dataset.animationPreview !== "loading", { timeout: 120000 }, PREVIEW);
    if ((await state()).state !== "ready") throw new Error(await page.$eval(PREVIEW, (el) => el.textContent || ""));
  };
  const choose = (text: string) => page.evaluate((t) => [...document.querySelectorAll<HTMLElement>('[role="dialog"] label')].find((el) => el.textContent?.startsWith(t))?.click(), text);
  const button = (text: string) => page.evaluate((t) => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((el) => el.textContent?.trim() === t)?.click(), text);
  // Where the model is drawn, as the box of the pixels that are not background.
  const drawn = () => page.$eval(`${PREVIEW} canvas`, (c: any) => {
    const copy = document.createElement("canvas"); copy.width = c.width; copy.height = c.height;
    const ctx = copy.getContext("2d")!; ctx.drawImage(c, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let x0 = c.width, x1 = 0, y0 = c.height, y1 = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) > 30) {
      const p = i / 4, x = p % c.width, y = (p - x) / c.width; n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return { share: n / (c.width * c.height), wide: (x1 - x0) / c.width, tall: (y1 - y0) / c.height };
  });
  const seek = async (frame: number) => {
    await page.$eval(`${PREVIEW} input`, (el: any, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, String(value)); el.dispatchEvent(new Event("input", { bubbles: true })); }, frame);
    await page.waitForFunction((s, f) => Number(document.querySelector<HTMLElement>(s)?.dataset.frame) === f, { timeout: 10000 }, PREVIEW, frame);
  };
  const shot = (name: string) => process.env.SHOT ? page.screenshot({ path: `${process.env.SHOT}-${name}.png` }) : null;
  const open = (file: string) => page.evaluate((path) => { const app = (window as any).app; void app.importTrackModelPath(path, app.doc.kmp.KTPT[0].pos); }, join(models, file));

  for (const file of ["nested.glb", "nested.blend"]) {
    await open(file);
    await page.waitForSelector(PREVIEW, { timeout: 120000 });
    await ready();
    const first = await state();
    check(first.shown === "Bend", `${file}: its first animation is shown`);
    await page.waitForFunction((s, f) => Number(document.querySelector<HTMLElement>(s)?.dataset.frame) !== f, { timeout: 10000 }, PREVIEW, first.frame);
    check(true, `${file}: it plays on its own`);
    await seek(0);
    const straight = await drawn();
    await seek(30);
    const bent = await drawn();
    check(straight.share > .01 && straight.tall > .4, `${file}: the model fills the preview (${straight.tall.toFixed(2)} of its height)`);
    check(bent.tall < straight.tall * .85, `${file}: in the middle it is bent (${straight.tall.toFixed(2)} → ${bent.tall.toFixed(2)})`);
    await shot(file);
    const still = (await state()).frame;
    await Bun.sleep(300);
    check((await state()).frame === still, `${file}: the timeline pauses it where it was put`);
    await choose("Nod");
    await page.waitForFunction((s) => document.querySelector<HTMLElement>(s)?.dataset.shown === "Nod", {}, PREVIEW);
    await seek(20);
    const nod = await drawn();
    check(Math.abs(nod.tall - bent.tall) > .02 || Math.abs(nod.wide - bent.wide) > .02, `${file}: another animation shows another pose`);
    await choose("No animation");
    await page.waitForFunction((s) => document.querySelector<HTMLElement>(s)?.dataset.shown === "", {}, PREVIEW);
    await Bun.sleep(200);
    const rest = await drawn();
    // Framed on its own, so only its proportions compare.
    check(Math.abs(rest.wide / rest.tall - straight.wide / straight.tall) < .05 && rest.tall > .4, `${file}: without animation it stands in its rest pose`);
    if (file.endsWith(".glb")) await button("Cancel");
    else { await choose("Nod"); await button("Import"); }
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 10000 });
  }
  await page.waitForFunction(() => document.body.textContent?.includes("Animated 3D model imported"), { timeout: 120000 });
  check(await page.evaluate(() => (window as any).app.doc.undoStack.length) === 1, "Cancel imported nothing, Import the chosen animation");

  // A file with a single animation is shown too.
  await open("moving.glb");
  await page.waitForSelector(PREVIEW, { timeout: 120000 });
  await ready();
  check((await state()).shown === "Slide", "a file with one animation is shown before the import too");
  await button("Cancel");

  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 10000 });

  // A standalone BRRES: every animation is shown in turn, then a CHR0 of a BRRES on the open model.
  let picked = join(models, "nested.glb");
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    if (request.url().includes("/api/open-dialog")) void request.respond({ status: 200, contentType: "application/json", body: JSON.stringify({ path: picked }) });
    else if (request.url().includes("/api/save-dialog")) void request.respond({ status: 200, contentType: "application/json", body: JSON.stringify({ path: join(temp, "out.brres") }) });
    else void request.continue();
  });
  await page.evaluate(async (path) => { void (window as any).app.openPath(path); }, join(temp, "rig.brres"));
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Convert 3D to BRRES…" && !b.disabled), { timeout: 60000 });
  await button("Convert 3D to BRRES…");
  await page.waitForSelector(PREVIEW, { timeout: 120000 });
  await ready();
  check((await state()).shown === "Bend", "for a BRRES the animations start from the first");
  await page.waitForFunction((s) => document.querySelector<HTMLElement>(s)?.dataset.shown === "Nod", { timeout: 20000 }, PREVIEW);
  check(true, "and go on to the next one by themselves");
  await shot("convert");
  await button("Convert");
  await page.waitForFunction(() => document.body.textContent?.includes("BRRES generated"), { timeout: 120000 });
  check([...parseBRRES(new Uint8Array(readFileSync(join(temp, "out.brres")))).chr.keys()].length === 2, "the BRRES has both animations");

  picked = join(temp, "rig.brres");
  await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => /^Animations \(/.test(b.textContent || ""))?.click());
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Import CHR0 from BRRES…" && !b.disabled), { timeout: 60000 });
  await button("Import CHR0 from BRRES…");
  await page.waitForSelector(PREVIEW, { timeout: 60000 });
  await ready();
  await choose("Bend");
  await page.waitForFunction((s) => document.querySelector<HTMLElement>(s)?.dataset.shown?.startsWith("Bend"), {}, PREVIEW);
  await seek(0);
  const before = await drawn();
  await seek(30);
  const after = await drawn();
  await shot("chr0");
  check(after.tall < before.tall * .85, `a CHR0 is shown on the open model (${before.tall.toFixed(2)} → ${after.tall.toFixed(2)})`);
  await button("Cancel");
  check(!errors.length, `no page errors ${errors.join(" | ")}`);
  console.log("animation preview smoke: all passed");
} finally {
  await browser?.close();
  worker.terminate();
  rmSync(temp, { recursive: true, force: true });
}
process.exit(0);
