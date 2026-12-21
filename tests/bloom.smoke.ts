// The glow of a track in the 3D view, in the real interface on a copy of Luigi Circuit: it lightens the picture as the
// game does, leaves the editor's markers alone, follows Settings, the Bloom window while it is changed, and undo.
// MKWII_GAME_DIR=<game>/files bun run tests/bloom.smoke.ts
import puppeteer from "puppeteer-core";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const game = process.env.MKWII_GAME_DIR, original = game && [".szs.bak", ".szs"].map((end) => join(game, "Race", "Course", `beginner_course${end}`)).find(existsSync);
if (!original) { console.log("MKWII_GAME_DIR not set (or no beginner_course.szs): skipped"); process.exit(0); }
const temp = mkdtempSync(join(tmpdir(), "mkwii-bloom-")), files = join(temp, "files"), track = join(files, "Race", "Course", "beginner_course.szs");
mkdirSync(join(files, "Race", "Course"), { recursive: true });
copyFileSync(join(game!, "Race", "Common.szs"), join(files, "Race", "Common.szs"));
copyFileSync(original, track);
await Bun.write(join(temp, "settings.json"), JSON.stringify({ tourDone: true, welcomeDone: true, discordActivity: false, tracksMovedNoticeSeen: true, animations: false, workspace: files }));
const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
const check = (ok: unknown, what: string) => { if (!ok) throw new Error(what); console.log("ok:", what); };
try {
  const port: number = await new Promise((res, rej) => {
    worker.onmessage = (e) => { if (e.data?.type === "ready") res(e.data.port); if (e.data?.type === "error") rej(new Error(e.data.message)); };
    worker.postMessage({ type: "start", token: "bloom", settingsDir: temp, dolphin: false });
  });
  browser = await puppeteer.launch({ executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1500,950"], protocolTimeout: 300000 });
  const page = await browser.newPage(), errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => { if (/INVALID_|Viewport frame|shader/i.test(message.text())) errors.push(message.text()); });
  await page.setViewport({ width: 1500, height: 950 });
  await page.goto(`http://127.0.0.1:${port}/?t=bloom`, { waitUntil: "networkidle0" });
  await page.evaluate(async (path) => { await (window as any).app.openPath(path); }, track);
  await page.waitForFunction(() => (window as any).app.doc.kmp.KTPT.length > 0 && (window as any).app.viewport.courseGroup.children.length, { timeout: 60000 });
  // The start straight from behind the grid; the colour of the road in the middle and of a marker drawn over it.
  const look = () => page.evaluate(() => {
    const vp = (window as any).app.viewport, k = (window as any).app.doc.kmp.KTPT[0].pos;
    vp.controls.target.set(k[0] - 300, k[1] + 200, k[2] + 3000); vp.camera.position.set(k[0] - 300, k[1] + 700, k[2] + 6500); vp.controls.update(); vp.renderNow();
    const c = document.createElement("canvas"), s = vp.renderer.domElement; c.width = s.width; c.height = s.height;
    const ctx = c.getContext("2d")!; ctx.drawImage(s, 0, 0);
    const d = ctx.getImageData(Math.round(c.width * .3), Math.round(c.height * .75), Math.round(c.width * .2), Math.round(c.height * .05)).data, sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let n = 0; n < 3; n++) sum[n] += d[i + n] / (d.length / 4);
    return sum;
  });
  const set = (values: any) => page.evaluate((v) => (window as any).app.setSettings(v), values);
  await new Promise((done) => setTimeout(done, 1500));
  const on = await look();
  await set({ showBloom: false });
  const off = await look();
  // As measured in the game: the road gains about 28, 26 and 19 levels.
  const gain = on.map((v, i) => v - off[i]);
  check(gain.every((v, i) => Math.abs(v - [28, 26, 18][i]) < 8) && gain[0] > gain[2], `the road gets the light of the game's glow (${gain.map((v) => v.toFixed(1)).join(", ")})`);
  await set({ showBloom: true });
  check((await look()).every((v, i) => Math.abs(v - on[i]) < 1), "Settings turns it off and on");

  await page.evaluate(() => { void (window as any).app.cmd("postEffects"); });
  await page.waitForSelector('[data-posteffect="PBLM"] input[aria-label="Blur 2 amount"]');
  const type = async (label: string, value: string) => { const input = (await page.$(`input[aria-label="${label}"]`))!; await input.click({ clickCount: 3 }); await page.keyboard.type(value); await page.keyboard.press("Tab"); };
  await type("Blur 2 amount", "0"); await type("Blur 1 amount", "0");
  check((await look()).every((v, i) => Math.abs(v - off[i]) < 1.5), "the 3D view follows the Bloom window while it is changed");
  const button = (text: string) => page.evaluate((t) => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.trim() === t)?.click(), text);
  await button("Cancel");
  await page.waitForFunction(() => !document.querySelector("[data-posteffect]"));
  check((await look()).every((v, i) => Math.abs(v - on[i]) < 1), "Cancel goes back to the track's own glow");
  await page.evaluate(() => { void (window as any).app.cmd("postEffects"); });
  await page.waitForSelector('[data-posteffect="PBLM"]');
  await type("Blur 2 amount", "0"); await type("Blur 1 amount", "0"); await button("Apply");
  await page.waitForFunction(() => !document.querySelector("[data-posteffect]"));
  check((await look()).every((v, i) => Math.abs(v - off[i]) < 1.5), "Apply keeps the change");
  await page.evaluate(() => (window as any).app.cmd("undo"));
  check((await look()).every((v, i) => Math.abs(v - on[i]) < 1), "undo brings the glow back");

  // The markers are drawn after it: the pixels that stay the same with and without the glow are theirs.
  const same = (markers: boolean) => page.evaluate((markers) => {
    const vp = (window as any).app.viewport, c = document.createElement("canvas"), s = vp.renderer.domElement; c.width = s.width; c.height = s.height;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    const shot = (glow: boolean) => { vp.showBloom = glow; vp.kmpGroup.visible = markers; vp.renderNow(); ctx.drawImage(s, 0, 0); return ctx.getImageData(0, 0, c.width, c.height).data; };
    const a = shot(false), b = shot(true);
    vp.kmpGroup.visible = true;
    let equal = 0;
    for (let i = 0; i < a.length; i += 4) if (a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2]) equal++;
    return equal;
  }, markers);
  const marked = await same(true), bare = await same(false);
  check(marked > bare + 2000, `markers and lines keep their own colours (${marked - bare} pixels)`);
  check(!errors.length, `no errors${errors.length ? `: ${errors.slice(0, 3).join(" | ")}` : ""}`);
  console.log("bloom smoke: passed");
} finally {
  await browser?.close(); worker.terminate();
  try { rmSync(temp, { recursive: true, force: true }); } catch {}
}
process.exit(0);
