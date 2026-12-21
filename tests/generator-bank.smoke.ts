// Track generator: a point's steepest slope and tilt across, set in the Selected point panel,
// undone with Undo and drawn in the 3D preview.
// Usage: bun run scripts/build-frontend.ts && bun run tests/generator-bank.smoke.ts [screenshot-dir]
import puppeteer from "puppeteer-core";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const out = process.argv[2] || tmpdir();
const settings = mkdtempSync(join(tmpdir(), "mkwii-bank-"));
await Bun.write(join(settings, "settings.json"), JSON.stringify({ tourDone: true, discordActivity: false, tracksMovedNoticeSeen: true }));
const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
const port: number = await new Promise((r) => { worker.onmessage = (e) => e.data?.type === "ready" && r(e.data.port); worker.postMessage({ type: "start", token: "bank", settingsDir: settings }); });
const browser = await puppeteer.launch({ executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const errors: string[] = [];
const check = (ok: boolean, text: string) => { if (!ok) throw new Error(text); console.log("ok  " + text); };
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => errors.push(e.stack || e.message));
  await page.setViewport({ width: 1500, height: 1000 });
  await page.goto(`http://127.0.0.1:${port}/?t=bank`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => !!(window as any).app?.viewport);
  await page.evaluate(() => { void (window as any).app.cmd("newTrack"); });
  await page.waitForSelector('[aria-label="Selected road point tilt across"]');
  const value = (label: string) => page.$eval(`[aria-label="${label}"]`, (e) => (e as HTMLInputElement).value);
  const status = () => page.$eval("[data-bank-status]", (e) => e.textContent);
  check(await value("Selected road point steepest slope") === "20" && await value("Selected road point tilt across") === "0" && await status() === "Flat", "a new point is flat across with the usual 20% slope");
  // Point 3 of the oval is the middle of its right-hand end: a turn.
  await page.click('[aria-label="Road control point"]');
  await page.waitForSelector('[role="option"]');
  await page.evaluate(() => ([...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === "Point 3"))!.click());
  await page.waitForFunction(() => document.querySelector('[aria-label="Road control point"]')?.textContent?.includes("Point 3"));
  await page.waitForFunction(() => !document.querySelector('[data-state="closed"][role="listbox"]'));
  check(await page.$eval('[aria-label="Bank into the turn"]', (e) => !(e as HTMLButtonElement).disabled), "a point in a turn can be banked into it");
  await page.click('[aria-label="Bank into the turn"]');
  await page.waitForFunction(() => (document.querySelector('[aria-label="Selected road point tilt across"]') as HTMLInputElement)?.value !== "0");
  const bank = Number(await value("Selected road point tilt across"));
  // The oval is driven clockwise on the map: its turns go right, so the outside edge raised is the left one.
  check(bank === 12, `Bank into the turn raises the outside edge by 12° (${bank})`);
  check(await status() === "Left edge higher", "the panel says which edge is higher");
  const enter = async (label: string, text: string) => { await page.click(`[aria-label="${label}"]`, { clickCount: 3 }); await page.keyboard.type(text); await page.keyboard.press("Enter"); };
  await enter("Selected road point steepest slope", "35");
  await page.waitForFunction(() => (document.querySelector('[aria-label="Selected road point steepest slope"]') as HTMLInputElement)?.value === "35");
  await enter("Selected road point steepest slope", "90");
  await page.waitForFunction(() => (document.querySelector('[aria-label="Selected road point steepest slope"]') as HTMLInputElement)?.value === "40");
  check(true, "the steepest slope is kept within 5–40%");
  await page.click('[aria-label="Undo"]');
  await page.waitForFunction(() => (document.querySelector('[aria-label="Selected road point steepest slope"]') as HTMLInputElement)?.value === "35");
  check(true, "Undo brings the slope back");
  await page.click('[aria-label="Make the road flat across"]');
  await page.waitForFunction(() => document.querySelector("[data-bank-status]")?.textContent === "Flat");
  await page.click('[aria-label="Undo"]');
  await page.waitForFunction((b) => (document.querySelector('[aria-label="Selected road point tilt across"]') as HTMLInputElement)?.value === String(b), {}, bank);
  check(true, "Flat makes the road flat across, and Undo tilts it again");
  // A point on the straight has no outside edge.
  await page.click('[aria-label="Road control point"]');
  await page.waitForSelector('[role="option"]');
  await page.evaluate(() => ([...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === "Point 6"))!.click());
  await page.waitForFunction(() => document.querySelector('[aria-label="Road control point"]')?.textContent?.includes("Point 6"));
  check(await page.$eval('[aria-label="Bank into the turn"]', (e) => (e as HTMLButtonElement).disabled), "a point on a straight cannot be banked into a turn");
  // The tilted turn in the 3D preview.
  await page.click('[aria-label="Show 3D preview"]');
  await new Promise((r) => setTimeout(r, 4000));
  await page.screenshot({ path: join(out, "generator-bank-3d.png") });
  check(errors.length === 0, "no page errors" + (errors.length ? ":\n" + errors.join("\n") : ""));
} finally {
  await browser.close(); worker.terminate(); rmSync(settings, { recursive: true, force: true });
}
