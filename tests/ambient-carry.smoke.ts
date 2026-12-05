// Add a sound here: a sequenced sound is listened to, then added through an emitter, whose sound is
// pointed at it in a temporary copy of revo_kart.brsar; Restore gives the emitter its own back.
import puppeteer from "puppeteer-core";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseBRSAR, soundPlayedBy } from "../web/js/formats/brsar.js";

const game = process.env.MKWII_GAME_DIR;
if (!game) throw new Error("Set MKWII_GAME_DIR to the extracted game's files folder");
const temp = mkdtempSync(join(tmpdir(), "mkwii-ambient-carry-"));
mkdirSync(join(temp, "files", "sound"), { recursive: true });
const brsar = join(temp, "files", "sound", "revo_kart.brsar");
copyFileSync(join(game, "sound", "revo_kart.brsar"), brsar);
const original = readFileSync(brsar);
const settings = mkdtempSync(join(tmpdir(), "mkwii-ambient-carry-settings-"));
await Bun.write(join(settings, "settings.json"), JSON.stringify({ tourDone: true, welcomeDone: true, discordActivity: false }));
const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
const port: number = await new Promise((resolve) => { worker.onmessage = (e) => e.data?.type === "ready" && resolve(e.data.port); worker.postMessage({ type: "start", token: "ambient-carry", settingsDir: settings }); });
const browser = await puppeteer.launch({ executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });
const check = (ok: unknown, what: string) => { if (!ok) throw new Error(what); console.log("ok:", what); };
try {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewport({ width: 1400, height: 900 });
  await page.goto(`http://127.0.0.1:${port}/?t=ambient-carry`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => !!(window as any).app?.viewport);
  if (!(await page.evaluate((root) => (window as any).app.setWorkspace(root), temp))) throw new Error("Workspace rejected");
  await page.evaluate(() => { void (window as any).app.addAmbientSound([0, 0, 0]); });
  await page.waitForSelector("[data-sound-section=all]");
  await page.type("[data-sound-search]", "SE_ITM_BOX_BRK");
  await page.waitForSelector('[data-game-sound="SE_ITM_BOX_BRK"]');
  // Listen: the sequence is played from its notes (Stop shows while it plays, no error).
  await page.click('[data-game-sound="SE_ITM_BOX_BRK"] button[aria-label="Listen to SE_ITM_BOX_BRK"]');
  await page.waitForSelector('[data-game-sound="SE_ITM_BOX_BRK"] button[aria-label="Stop SE_ITM_BOX_BRK"]', { timeout: 5000 });
  if (process.env.MKWII_SHOT) await page.screenshot({ path: join(process.env.MKWII_SHOT, "ambient-list.png") });
  check(!(await page.evaluate(() => [...document.querySelectorAll("[data-sonner-toast]")].some((t) => /Could not play/.test(t.textContent || "")))), "a sequenced sound plays");
  // A menu sound cannot be carried into a race.
  await page.evaluate(() => { const i = document.querySelector<HTMLInputElement>("[data-sound-search]")!; i.select(); });
  await page.type("[data-sound-search]", "SE_UI_BTN_OK");
  await page.waitForSelector('[data-game-sound="SE_UI_BTN_OK"]');
  check(await page.$eval('[data-game-sound="SE_UI_BTN_OK"] [data-sound-add]', (b) => (b as HTMLButtonElement).disabled), "a menu sound's Add… is disabled");
  await page.evaluate(() => { const i = document.querySelector<HTMLInputElement>("[data-sound-search]")!; i.select(); });
  await page.type("[data-sound-search]", "SE_ITM_BOX_BRK");
  await page.waitForSelector('[data-game-sound="SE_ITM_BOX_BRK"] [data-sound-add]:not([disabled])');
  await page.click('[data-game-sound="SE_ITM_BOX_BRK"] [data-sound-add]');
  await page.waitForSelector('[data-sound-carry="SE_ITM_BOX_BRK"]');
  await page.click('[data-carrier="sound_volcano"]');
  if (process.env.MKWII_SHOT) await page.screenshot({ path: join(process.env.MKWII_SHOT, "ambient-carry.png") });
  check(await page.$eval('[data-carrier="sound_volcano"]', (b) => b.getAttribute("aria-checked") === "true"), "an emitter is chosen");
  await page.click("[data-carry-add]");
  await page.waitForFunction(() => [...document.querySelectorAll("[data-sonner-toast]")].some((t) => /Sound added/.test(t.textContent || "")), { timeout: 15000 });
  const saved = parseBRSAR(new Uint8Array(readFileSync(brsar)));
  const volcano = saved.sounds.findIndex((s: any) => s.name === "SE_CC_ENV_VOLCANO");
  check(soundPlayedBy(saved, volcano)?.name === "SE_ITM_BOX_BRK", "the volcano emitter plays SE_ITM_BOX_BRK in revo_kart.brsar");
  check(existsSync(brsar + ".bak") && Buffer.compare(readFileSync(brsar + ".bak"), original) === 0, "a .bak of the original is kept");
  check(await page.evaluate(() => (window as any).app.doc.kmp.GOBJ.some((o: any) => o.objectId === 0x00c)), "the volcano emitter is placed in the track");
  // Restore, from the list of the dialog opened again.
  await page.evaluate(() => { void (window as any).app.addAmbientSound([0, 0, 0]); });
  await page.waitForSelector('[data-ambient="sound_volcano"] [data-ambient-restore]');
  check((await page.$eval('[data-ambient="sound_volcano"]', (e) => e.textContent || "")).includes("now plays SE_ITM_BOX_BRK"), "the emitter shows what it plays");
  await page.click('[data-ambient="sound_volcano"] [data-ambient-restore]');
  await page.waitForFunction(() => !document.querySelector('[data-ambient="sound_volcano"] [data-ambient-restore]'), { timeout: 15000 });
  check(Buffer.compare(readFileSync(brsar), original) === 0, "Restore gives back the original file");
  check(!errors.length, `no page errors ${errors.join(" | ")}`);
} finally { await browser.close(); worker.terminate(); rmSync(settings, { recursive: true, force: true }); rmSync(temp, { recursive: true, force: true }); }
