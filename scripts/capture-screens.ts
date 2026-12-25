// Refresh the README's images of Game screens (beta), from the game's own files (read only: nothing is saved).
// Usage: MKWII_GAME_DIR=<extracted game files> bun run --preload ./scripts/readme-privacy.ts scripts/capture-screens.ts [output-dir]
import puppeteer from "puppeteer-core";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const game = process.env.MKWII_GAME_DIR;
if (!game || !existsSync(join(game, "Scene", "UI", "Race.szs"))) throw new Error("Set MKWII_GAME_DIR to the extracted game's files directory");
const output = process.argv[2] || join(import.meta.dir, "..", "docs", "images");
mkdirSync(output, { recursive: true });
const settings = mkdtempSync(join(tmpdir(), "mkwii-screen-shots-"));
await Bun.write(join(settings, "settings.json"), JSON.stringify({ tourDone: true, welcomeDone: true, discordActivity: false, tracksMovedNoticeSeen: true, workspace: game }));
const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
try {
  const port: number = await new Promise((resolve) => {
    worker.onmessage = (event) => event.data?.type === "ready" && resolve(event.data.port);
    worker.postMessage({ type: "start", token: "screens", settingsDir: settings, dolphin: false });
  });
  browser = await puppeteer.launch({
    executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1600,950"],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 950, deviceScaleFactor: 1 });
  page.on("pageerror", (e: any) => console.log("[pageerror]", e.message));
  await page.goto(`http://127.0.0.1:${port}/?t=screens`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => !!(window as any).app?.viewport);
  const shot = async (name: string) => { await Bun.sleep(900); await page.screenshot({ path: join(output, name) as `${string}.png` }); console.log(name); };
  const shown = (key: string) => page.waitForSelector(`canvas[data-screen-shown="${key}"]`, { timeout: 60000 });
  const outline = async () => { await Bun.sleep(200); return page.$eval("[data-screen-outline]", (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }); };
  const press = (within: string, label: string) => page.evaluate((within, label) => {
    ([...document.querySelectorAll(`${within} button`)].find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label) as HTMLElement).click();
  }, within, label);

  // The race, with the lap counter being dragged until it lines up.
  await page.evaluate(() => { void (window as any).app.cmd("gameScreens"); });
  await shown("race1");
  await page.click('[data-control*="CtrlRaceLap_1_0"]');
  await page.waitForSelector("[data-screen-outline]");
  const lap = await outline();
  await page.mouse.move(lap.x, lap.y); await page.mouse.down();
  await page.mouse.move(lap.x - 6, lap.y + 60, { steps: 8 });
  await shot("game-screens.png");
  await page.mouse.up();
  await press("[data-game-screens]", "Undo");

  // The item picture, in other colours.
  await page.evaluate(() => (document.querySelector('[aria-label="Screen"]') as HTMLElement).focus());
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  await page.waitForSelector('[data-screen-picture="tt_item_kinoko_3.tpl"]');
  await press("[data-game-screens]", "Open tt_item_kinoko_3.tpl");
  await page.waitForSelector("[data-screen-painter] canvas");
  await press("[data-screen-painter]", "Colours");
  await page.waitForSelector('[data-screen-painter] input[aria-label="Hue"]');
  await page.$eval('[data-screen-painter] input[aria-label="Hue"]', (el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, "120");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("[data-screen-painter]", "Apply colours");
  await Bun.sleep(400);
  // The sliders again, over the picture they made.
  if (!await page.$('[data-screen-painter] input[aria-label="Hue"]')) await press("[data-screen-painter]", "Colours");
  await page.mouse.move(3, 400);
  await shot("game-screens-picture.png");
} catch (error) {
  await (await browser?.pages())?.at(-1)?.screenshot({ path: join(tmpdir(), "mkwii-screens-failure.png") }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  worker.terminate();
  rmSync(settings, { recursive: true, force: true });
}
process.exit(0);
