// A generated track carries the files its objects need (itembox.brres for the item boxes), copied
// from the game's tracks, so the game does not stop on an error when it loads them. No game folder is
// set at first: the generator asks for it, and it is chosen there (a temporary folder with one track
// of the game, MKWII_GAME_DIR).
import puppeteer from "puppeteer-core";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const game = process.env.MKWII_GAME_DIR;
if (!game) throw new Error("Set MKWII_GAME_DIR to the extracted game's files folder");
// A track of the game as it ships (the game folder's Luigi Circuit may be a custom one: its .bak).
const source = ["castle_course.szs", "beginner_course.szs.bak"].map((f) => join(game, "Race", "Course", f)).find(existsSync);
if (!source) throw new Error("No track of the game found in Race/Course");
const temp = mkdtempSync(join(tmpdir(), "mkwii-generator-objects-"));
mkdirSync(join(temp, "files", "Race", "Course"), { recursive: true });
copyFileSync(source, join(temp, "files", "Race", "Course", "castle_course.szs"));
const settings = mkdtempSync(join(tmpdir(), "mkwii-generator-objects-settings-"));
await Bun.write(join(settings, "settings.json"), JSON.stringify({ tourDone: true, welcomeDone: true, discordActivity: false, tracksMovedNoticeSeen: true }));
const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
const port: number = await new Promise((resolve) => { worker.onmessage = (e) => e.data?.type === "ready" && resolve(e.data.port); worker.postMessage({ type: "start", token: "generator-objects", settingsDir: settings }); });
const browser = await puppeteer.launch({ executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true });
const check = (ok: unknown, what: string) => { if (!ok) throw new Error(what); console.log("ok:", what); };
try {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewport({ width: 1400, height: 1000 });
  await page.goto(`http://127.0.0.1:${port}/?t=generator-objects`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => !!(window as any).app?.viewport);
  // The folder picker answers with the temporary game folder.
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    if (request.url().includes("/api/folder-dialog")) void request.respond({ status: 200, contentType: "application/json", body: JSON.stringify({ path: join(temp, "files") }) });
    else void request.continue();
  });
  await page.evaluate(() => { void (window as any).app.newTrack({ inPlace: true }); });
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => b.textContent?.includes("Generate track") && !(b as HTMLButtonElement).disabled), { timeout: 30000 });
  await page.evaluate(() => ([...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Generate track")) as HTMLElement).click());
  await page.waitForFunction(() => [...document.querySelectorAll('[role="alertdialog"]')].some((d) => d.textContent?.includes("The track needs files from the game") && d.textContent.includes("itembox.brres")), { timeout: 120000 });
  check(await page.evaluate(() => !(window as any).app.busy), "without a game folder, the generator asks for it, with the busy screen out of the way");
  await page.evaluate(() => ([...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find((b) => b.textContent?.startsWith("Choose the game folder")))!.click());
  await page.waitForFunction(() => (window as any).app.doc.fileName === "New Track.szs" && !(window as any).app.busy, { timeout: 120000 });
  const state = await page.evaluate(() => {
    const app = (window as any).app, list = (node: any, prefix = ""): string[] => (node.children || []).flatMap((c: any) => c.children ? list(c, `${prefix}${c.name}/`) : [`${prefix}${c.name}`]);
    app.validateNow?.();
    return {
      files: list(app.doc.szs).map((p: string) => p.replace(/^\.\//, "")),
      boxes: app.doc.kmp.GOBJ.filter((o: any) => o.objectId === 0x65).length,
      issues: (app.issues || []).map((i: any) => i.msg),
    };
  });
  check(state.boxes > 0, `the generated track has item boxes (${state.boxes})`);
  check(state.files.includes("itembox.brres"), "itembox.brres is in the generated SZS, copied from the folder chosen there");
  check(await page.evaluate(() => (window as any).app.settings.workspace), "the chosen folder is the game folder from then on");
  await new Promise((r) => setTimeout(r, 1500)); // the check runs shortly after a change
  const issues: string[] = await page.evaluate(() => ((window as any).app.issues || []).map((i: any) => i.msg));
  check(!issues.some((m) => /itembox\.brres/.test(m)), "Check no longer reports itembox.brres as missing");
  check(!errors.length, `no page errors ${errors.join(" | ")}`);
} finally { await browser.close(); worker.terminate(); rmSync(settings, { recursive: true, force: true }); rmSync(temp, { recursive: true, force: true }); }
