// The tools taken from Lorenzi's KMP Editor and RiiStudio in the real interface, on a copy of a real
// track in a temporary folder: lap progress and Make first in the Inspector, the LE-CODE fields of a
// fall boundary, the collision highlight, the material sampler/lighting/copy sections and the bloom
// and depth of field window.
// MKWII_GAME_DIR=<game>/files bun run tests/path-material-tools.smoke.ts
import puppeteer from "puppeteer-core";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";

const game = process.env.MKWII_GAME_DIR;
if (!game || !existsSync(join(game, "Race", "Common.szs"))) {
  console.log("MKWII_GAME_DIR not set (or no Race/Common.szs): skipped");
  process.exit(0);
}
const temp = mkdtempSync(join(tmpdir(), "mkwii-path-material-")), files = join(temp, "files");
mkdirSync(join(files, "Race", "Course"), { recursive: true });
copyFileSync(join(game, "Race", "Common.szs"), join(files, "Race", "Common.szs"));
copyFileSync(join(game, "Race", "Course", "castle_course.szs"), join(files, "Race", "Course", "castle_course.szs"));
await Bun.write(join(temp, "settings.json"), JSON.stringify({ tourDone: true, welcomeDone: true, discordActivity: false, tracksMovedNoticeSeen: true, workspace: files }));
const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
const check = (ok: unknown, what: string) => { if (!ok) throw new Error(what); console.log("ok:", what); };
try {
  const port: number = await new Promise((res, rej) => {
    worker.onmessage = (e) => { if (e.data?.type === "ready") res(e.data.port); if (e.data?.type === "error") rej(new Error(e.data.message)); };
    worker.postMessage({ type: "start", token: "path-material", settingsDir: temp });
  });
  browser = await puppeteer.launch({
    executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1500,950"], protocolTimeout: 240000,
  });
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.setViewport({ width: 1500, height: 950 });
  await page.goto(`http://127.0.0.1:${port}/?t=path-material`, { waitUntil: "networkidle0" });
  await page.evaluate(async (track) => { await (window as any).app.openPath(track); }, join(files, "Race", "Course", "castle_course.szs"));
  await page.waitForFunction(() => (window as any).app.doc.kmp.CKPT.length > 0);
  const inspectorText = () => page.evaluate(() => document.body.textContent || "");
  const clickText = (text: string, root = "body") => page.evaluate((t, r) => { const b = [...document.querySelectorAll<HTMLButtonElement>(`${r} button`)].find((e) => e.textContent?.trim() === t); b?.click(); return !!b; }, text, root);
  const closeDialog = async () => {
    await page.evaluate(() => { const b = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((e) => ["Cancel", "Done"].includes(e.textContent?.trim() || "")); b?.click(); });
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
  };

  // A checkpoint shows how far into the lap it is.
  await page.evaluate(() => { const app = (window as any).app; app.doc.select(String(app.doc.kmp.CKPT[0].points[3].uid)); });
  await page.waitForSelector("[data-lap-progress]");
  check(/Lap progress: [\d.]+%/.test(await page.$eval("[data-lap-progress]", (el) => el.textContent || "")), "a checkpoint shows its lap progress");

  // Make first: the enemy point leads the section afterwards, in one undo step.
  const uid = await page.evaluate(() => { const app = (window as any).app, p = app.doc.kmp.ENPT[0].points[2]; app.doc.select(String(p.uid)); return p.uid; });
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Make first"));
  await clickText("Make first");
  await page.waitForFunction((u) => (window as any).app.doc.kmp.ENPT[0].points[0].uid === u, { timeout: 5000 }, uid);
  check(await page.evaluate(() => (window as any).app.doc.undoStack.at(-1)?.label) === "Make first point", "Make first puts the point at the front and can be undone");
  await page.evaluate(() => (window as any).app.doc.undo());

  // A fall boundary names its LE-CODE condition fields.
  await page.evaluate(() => {
    const app = (window as any).app;
    app.ops.add("AREA", [0, 0, 0], { fields: { type: 10 } });
  });
  await page.waitForFunction(() => (document.body.textContent || "").includes("Condition (LE-CODE)"), { timeout: 5000 }).catch(async (e) => {
    console.log(await page.evaluate(() => { const app = (window as any).app; return JSON.stringify({ sel: [...app.doc.selection], kind: app.doc.primary?.kind, type: app.doc.primary?.item?.type, text: document.body.innerText.match(/Setting 1.{0,200}/s)?.[0] }); }));
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-area.png` });
    throw e;
  });
  check((await inspectorText()).includes("Start checkpoint (LE-CODE)"), "a fall boundary shows the LE-CODE checkpoint range fields");

  // Collision highlight: trickable triangles are counted.
  const count = await page.evaluate(() => { const vp = (window as any).app.viewport; vp.setKCLHighlight({ mode: "custom", type: 0 }); const n = vp.kclHighlightCount; vp.setKCLHighlight({ mode: "none" }); return n; });
  check(count > 0, `the collision highlight finds road triangles (${count})`);

  // Materials: samplers, lighting, the full alpha test and copying another material's settings.
  await page.evaluate(() => { void (window as any).app.cmd("materials"); });
  await page.waitForSelector("[data-texture-settings]", { timeout: 20000 });
  check(await page.$("[data-light-channels]") && await page.$("[data-copy-material]") && await page.$("[data-alpha-compare]"), "the materials window has textures, lighting, alpha comparison and copy settings");
  await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>("[data-texture-settings] details").forEach((d, i) => { d.open = i === 0; }));
  const before = await page.evaluate(() => (window as any).app.doc.undoStack.length);
  await page.select('[aria-label="Across (U)"]', "2").catch(async () => {
    // SelectBox renders a list button: choose through it.
    await page.click('[aria-label="Across (U)"]');
    await page.waitForSelector('[role="option"][data-value="2"]');
    await page.click('[role="option"][data-value="2"]');
  });
  await page.waitForFunction((n) => (window as any).app.doc.undoStack.length > n, { timeout: 5000 }, before);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-materials.png` });
  check(/Texture wrap/.test(await page.evaluate(() => (window as any).app.doc.undoStack.at(-1)?.label)), "changing the wrap of a texture is one undoable step");
  await closeDialog();

  // Bloom and depth of field.
  await page.evaluate(() => { void (window as any).app.cmd("postEffects"); });
  await page.waitForSelector('[data-posteffect="PBLM"]', { timeout: 10000 });
  const field = '[aria-label="Threshold"]';
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-bloom.png` });
  await page.click(field, { clickCount: 3 });
  await page.keyboard.type("0.5");
  await page.keyboard.press("Enter");
  await clickText("Apply", '[role="dialog"]');
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
  check(/^Bloom: /.test(await page.evaluate(() => (window as any).app.doc.undoStack.at(-1)?.label)), "Apply stores the bloom change as one step");
  await page.evaluate(() => { void (window as any).app.cmd("postEffects"); });
  await page.waitForSelector(field);
  check(await page.$eval(field, (el: any) => el.value) === "0.5", "the bloom file keeps the new threshold");
  await closeDialog();

  check(!errors.length, `no page errors (${errors.join(" | ")})`);
} finally {
  await browser?.close();
  worker.terminate();
  const target = resolve(temp);
  if (!target.startsWith(resolve(tmpdir()) + sep)) throw new Error("Unsafe temporary test path");
  rmSync(target, { recursive: true, force: true });
}
