// Refresh the README's images of the track generator, the drive preview, sculpting, materials and bloom,
// from the game's own files (read only: nothing is saved).
// Usage: MKWII_GAME_DIR=<extracted game files> bun run scripts/capture-new-features.ts [output-dir]
import puppeteer from "puppeteer-core";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const game = process.env.MKWII_GAME_DIR;
if (!game || !existsSync(join(game, "Race", "Common.szs"))) throw new Error("Set MKWII_GAME_DIR to the extracted game's files directory");
const output = process.argv[2] || join(import.meta.dir, "..", "docs", "images");
mkdirSync(output, { recursive: true });
const settings = mkdtempSync(join(tmpdir(), "mkwii-features-"));
await Bun.write(join(settings, "settings.json"), JSON.stringify({ tourDone: true, welcomeDone: true, discordActivity: false, tracksMovedNoticeSeen: true, workspace: game }));
const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
try {
  const port: number = await new Promise((resolve) => {
    worker.onmessage = (event) => event.data?.type === "ready" && resolve(event.data.port);
    worker.postMessage({ type: "start", token: "features", settingsDir: settings, dolphin: false });
  });
  browser = await puppeteer.launch({
    executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1600,950"], protocolTimeout: 300000,
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 950, deviceScaleFactor: 1 });
  await page.goto(`http://127.0.0.1:${port}/?t=features`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => !!(window as any).app?.viewport);
  const shot = async (name: string, wait = 900) => { await sleep(wait); await page.screenshot({ path: join(output, name) as `${string}.png` }); console.log(name); };
  const button = (text: string) => page.evaluate((t) => { const b = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button, [role="alertdialog"] button')].find((e) => e.textContent?.trim() === t); b?.click(); return !!b; }, text);
  const tool = (label: string) => page.click(`[role="toolbar"] [aria-label="${label}"]`);
  const step = (id: string) => page.click(`[role="tab"][id$="-trigger-${id}"]`);
  const quiet = () => page.evaluate(() => document.querySelectorAll<HTMLElement>("[data-sonner-toast] [data-close-button]").forEach((b) => b.click()));
  const away = () => page.mouse.move(3, 400);

  // ---- The track generator ----
  await page.evaluate(() => { void (window as any).app.newTrack({ inPlace: true }); });
  await page.waitForSelector('[data-testid="generator-canvas"]');
  await sleep(600);
  await page.click('[data-template="Mountain rally"]');
  await away();
  await shot("track-generator.png", 1500);
  await page.click('[data-template="Castle crossing"]');
  await sleep(800);
  await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.trim() === "3D")?.click());
  await away();
  await shot("track-generator-3d.png", 5000);
  await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.trim() === "2D")?.click());
  await sleep(500);
  await page.click('[data-template="Grand Prix circuit"]');
  await sleep(500);
  await tool("Place item boxes");
  await away();
  await shot("track-generator-items.png");

  // A shortcut inside a loop, from one side of the road to the other: found on the drawing itself.
  await tool("Draw a shortcut");
  await sleep(300);
  const road = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="generator-canvas"]')!, rect = canvas.getBoundingClientRect();
    const scale = canvas.width / rect.width, ctx = canvas.getContext("2d")!, back = ctx.getImageData(2, 2, 1, 1).data;
    const differs = (x: number, y: number) => { const d = ctx.getImageData(x, y, 1, 1).data; return Math.abs(d[0] - back[0]) + Math.abs(d[1] - back[1]) + Math.abs(d[2] - back[2]) > 30; };
    const midY = Math.round(canvas.height / 2);
    let left = 0, right = 0;
    for (let x = 0; x < canvas.width; x++) if (differs(x, midY)) { left = x; break; }
    for (let x = canvas.width - 1; x >= 0; x--) if (differs(x, midY)) { right = x; break; }
    const at = (x: number, y: number) => ({ x: rect.left + x / scale, y: rect.top + y / scale });
    return { left: at(left + 12 * scale, midY), right: at(right - 12 * scale, midY) };
  });
  const between = (f: number, dy: number) => [road.left.x + (road.right.x - road.left.x) * f, road.left.y + dy] as const;
  await page.mouse.click(road.left.x, road.left.y);
  for (const [f, dy] of [[.3, -30], [.5, 25], [.72, -20]]) { await sleep(120); await page.mouse.click(...between(f, dy)); }
  await sleep(120);
  await page.mouse.click(road.right.x, road.right.y);
  await sleep(1500);
  await quiet();
  await away();
  await shot("track-generator-shortcut.png", 1500);

  // Drawing by hand, then what the check says about it.
  await step("layout");
  await tool("Draw by hand");
  const box = (await (await page.$('[data-testid="generator-canvas"]'))!.boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const at = (t: number) => [cx + Math.sin(t + Math.PI / 2) * box.width * .36, cy + Math.sin(t + Math.PI / 2) * Math.cos(t + Math.PI / 2) * box.height * .62] as const;
  await page.mouse.move(...at(0));
  await page.mouse.down();
  for (let i = 1; i <= 90; i++) await page.mouse.move(...at((i / 90) * Math.PI * 2 * .97));
  await shot("track-generator-draw.png", 200);
  await page.mouse.up();
  await sleep(1500);
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[role="dialog"] label')].find((l) => l.textContent?.includes("Show adjustment markers"))?.click());
  await step("road");
  await page.click('[aria-label="Automatic bridges"]');
  await sleep(800);
  await away();
  await shot("track-generator-check.png");

  // Built, in the editor, and driven.
  await step("layout");
  await page.click('[data-template="Mountain rally"]');
  await sleep(1000);
  await button("Generate track");
  await page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"] button')].some((b) => b.textContent?.includes("Start editing")), { timeout: 240000 });
  await button("Start editing");
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 20000 });
  await page.evaluate(() => (window as any).app.viewport.frameAll(true));
  await quiet();
  await shot("track-generated-model.png", 2500);

  // ---- Drive preview, on a track of the game ----
  const open = async (name: string) => {
    await page.evaluate((path) => { const app = (window as any).app; app.doc.dirty = false; return app.openPath(path); }, join(game, "Race", "Course", name));
    await page.waitForFunction((n) => (window as any).app.doc.fileName === n && (window as any).app.doc.heights, { timeout: 120000 }, name);
    await page.evaluate(() => (window as any).app.loadTrackAssets?.());
    await sleep(2500);
    await quiet();
  };
  await open("beginner_course.szs");
  await page.evaluate(() => (window as any).app.cmd("drivePreview"));
  await page.waitForSelector("[data-drive-timeline]", { timeout: 120000 });
  const bar = (await (await page.$("[data-drive-timeline]"))!.boundingBox())!;
  await page.mouse.click(bar.x + bar.width * .256, bar.y + bar.height / 2);
  await page.evaluate(() => document.querySelector<HTMLButtonElement>('[data-drive-preview] [aria-label="Pause"]')?.click());
  await shot("drive-preview.png", 1500);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("[data-drive-preview]"));

  // ---- Sculpting, with the question about the collision ----
  await page.click('[data-outliner] [aria-label="Sculpt the track model"]');
  await page.waitForSelector("[data-sculpt] canvas");
  await sleep(1500);
  const view = (await (await page.$("[data-sculpt] canvas"))!.boundingBox())!;
  const centre = [view.x + view.width / 2, view.y + view.height / 2] as const;
  await page.mouse.move(...centre);
  for (let i = 0; i < 12; i++) { await page.mouse.wheel({ deltaY: -240 }); await sleep(60); }
  await sleep(800);
  // On the sand beside the lake: with the textures shown, a hill under the water would not show.
  for (let pass = 0; pass < 3; pass++) {
    await page.mouse.move(centre[0] + 300, centre[1] + 40);
    await page.mouse.down();
    for (let i = 0; i < 30; i++) await page.mouse.move(centre[0] + 300 + i * 3, centre[1] + 40 + i * 4);
    await page.mouse.up();
  }
  await shot("sculpt.png");
  await button("Apply");
  await page.waitForSelector('[role="alertdialog"]', { timeout: 60000 });
  await shot("sculpt-collision.png", 700);
  await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find((b) => b.textContent?.trim() === "Cancel")?.click());
  await page.waitForFunction(() => !document.querySelector('[role="alertdialog"]'));
  await button("Cancel");
  await sleep(400);
  await button("Discard");
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 20000 });

  // ---- Materials and bloom ----
  await page.evaluate(() => { void (window as any).app.cmd("materials"); });
  await page.waitForSelector('[role="dialog"]');
  await shot("materials.png", 2000);
  await page.evaluate(() => { [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.trim() === "Done")?.click(); });
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 20000 });
  await page.evaluate(() => { void (window as any).app.cmd("postEffects"); });
  await page.waitForSelector('[role="dialog"]');
  await shot("bloom.png", 1200);
} catch (error) {
  await (await browser?.pages())?.at(-1)?.screenshot({ path: join(output, "failure.png") as `${string}.png` }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  worker.terminate();
  rmSync(settings, { recursive: true, force: true });
}
process.exit(0);
