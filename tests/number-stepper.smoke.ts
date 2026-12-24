// The up and down arrows of number boxes: a click steps once, holding keeps stepping (one Undo step
// for the whole press), Shift steps ten, the wheel steps the focused box, and limits stop them.
// Checked on the track generator's boxes and on the Inspector's position.
// Usage: bun run scripts/build-frontend.ts && bun run tests/number-stepper.smoke.ts [screenshot-dir]
import puppeteer from "puppeteer-core";
import { answerGeneratorFiles } from "./generator-files-answer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const out = process.argv[2] || tmpdir();
const settings = mkdtempSync(join(tmpdir(), "mkwii-stepper-"));
await Bun.write(join(settings, "settings.json"), JSON.stringify({ tourDone: true, discordActivity: false, tracksMovedNoticeSeen: true }));
const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
const port: number = await new Promise((r) => { worker.onmessage = (e) => e.data?.type === "ready" && r(e.data.port); worker.postMessage({ type: "start", token: "stepper", settingsDir: settings }); });
const browser = await puppeteer.launch({ executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const errors: string[] = [];
const check = (ok: boolean, text: string) => { if (!ok) throw new Error(text); console.log("ok  " + text); };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => errors.push(e.stack || e.message));
  await page.setViewport({ width: 1500, height: 1000 });
  await page.goto(`http://127.0.0.1:${port}/?t=stepper`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => !!(window as any).app?.viewport);
  await page.evaluate(() => { void (window as any).app.cmd("newTrack", true); });
  const slope = '[aria-label="Selected road point steepest slope"]', tilt = '[aria-label="Selected road point tilt across"]';
  await page.waitForSelector(slope);
  await page.$eval('[role="dialog"]', async (el) => { await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))); });
  const value = (field: string) => page.$eval(field, (e) => Number((e as HTMLInputElement).value));
  const arrow = async (field: string, label: "Increase" | "Decrease") => {
    const handle = await page.evaluateHandle((f, l) => document.querySelector(f)!.closest("[data-number-field]")!.querySelector(`[aria-label="${l}"]`), field, label);
    return handle.asElement()! as any;
  };
  check(await page.$$eval("[data-number-field] [data-number-stepper]", (els) => els.length) >= 5, "the generator's number boxes have arrows");
  await (await arrow(slope, "Increase")).click();
  await page.waitForFunction((f) => (document.querySelector(f) as HTMLInputElement).value === "21", {}, slope);
  check(true, "a click on the up arrow steps the value once");
  await page.keyboard.down("Shift");
  await (await arrow(slope, "Decrease")).click();
  await page.keyboard.up("Shift");
  await page.waitForFunction((f) => (document.querySelector(f) as HTMLInputElement).value === "11", {}, slope);
  check(true, "Shift steps ten at a time");
  await page.click('[aria-label="Undo"]');
  await page.waitForFunction((f) => (document.querySelector(f) as HTMLInputElement).value === "21", {}, slope);
  check(true, "each click is one Undo step");
  // Holding: many steps, faster and faster, one Undo step.
  const box = (await (await arrow(slope, "Increase")).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await wait(1100);
  await page.mouse.up();
  const held = await value(slope);
  check(held >= 30 && held <= 40, `holding the arrow keeps stepping (21 → ${held})`);
  await page.click('[aria-label="Undo"]');
  await page.waitForFunction((f) => (document.querySelector(f) as HTMLInputElement).value === "21", {}, slope);
  check(true, "a whole press is undone in one step");
  // Held up to the limit: it stops there, the arrow turns off, and the value is kept.
  const up = (await (await arrow(tilt, "Increase")).boundingBox())!;
  await page.mouse.move(up.x + up.width / 2, up.y + up.height / 2);
  await page.mouse.down();
  await wait(2500);
  await page.mouse.up();
  check(await value(tilt) === 30, "holding stops at the box's maximum");
  check(await (await arrow(tilt, "Increase")).evaluate((b) => (b as HTMLButtonElement).disabled), "the up arrow turns off at the maximum");
  check(await page.$eval("[data-bank-status]", (e) => e.textContent) === "Left edge higher", "the value reached at the limit is applied");
  // Holding and moving: the value follows the pointer up and down, as one Undo step.
  const drag = async (field: string, label: "Increase" | "Decrease", moves: number[]) => {
    const b = (await (await arrow(field, label)).boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (const dy of moves) { await page.mouse.move(x, y + dy, { steps: 6 }); await wait(60); seen.push(await value(field)); }
    await page.mouse.up();
  };
  const seen: number[] = [];
  check(await (await arrow(slope, "Increase")).evaluate((b) => getComputedStyle(b).cursor) === "ns-resize", "the arrows have the vertical resize cursor");
  await drag(slope, "Increase", [-40, 20]);
  check(seen[0] > 28 && seen[0] <= 33 && seen[1] < 21, `dragging up raises the value and down lowers it (21 → ${seen.join(" → ")})`);
  check(await value(slope) === seen[1], "letting go after a drag adds no step");
  await page.click('[aria-label="Undo"]');
  await page.waitForFunction((f) => (document.querySelector(f) as HTMLInputElement).value === "21", {}, slope);
  check(true, "a whole drag is undone in one step");
  seen.length = 0;
  await drag(tilt, "Increase", [40]);
  check(seen[0] < 25 && seen[0] > 15, `a value at its maximum can be dragged down from the arrow that is off (30 → ${seen[0]})`);
  // The wheel steps the focused box only.
  await page.click(slope);
  const field = (await (await page.$(slope))!.boundingBox())!;
  await page.mouse.move(field.x + field.width / 2, field.y + field.height / 2);
  for (let i = 0; i < 3; i++) { await page.mouse.wheel({ deltaY: -100 }); await wait(40); }
  await page.waitForFunction((f) => (document.querySelector(f) as HTMLInputElement).value === "24", {}, slope);
  check(true, "the wheel steps the focused box");
  await page.click('[aria-label="Road control point"]');
  await page.keyboard.press("Escape");
  await wait(300);
  await page.mouse.move(field.x + field.width / 2, field.y + field.height / 2);
  await page.mouse.wheel({ deltaY: -100 });
  await wait(400);
  check(await value(slope) === 24, "the wheel does not change a box without the focus");
  await page.screenshot({ path: join(out, "number-stepper-generator.png") });
  // The Inspector's position: arrows on X, Y and Z.
  await answerGeneratorFiles(page);
  await page.evaluate(() => ([...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => b.textContent?.trim() === "Generate track"))!.click());
  await page.waitForFunction(() => [...document.querySelectorAll('[role=dialog] button, [role=alertdialog] button')].some((b) => b.textContent?.includes("Start editing")), { timeout: 180000 });
  await page.evaluate(() => ([...document.querySelectorAll<HTMLElement>('[role=dialog] button, [role=alertdialog] button')].find((b) => b.textContent?.includes("Start editing")))!.click());
  await page.waitForFunction(() => (window as any).app.doc?.kmp?.GOBJ?.length > 0 && !document.querySelector('[role="dialog"]'), { timeout: 60000 });
  await page.evaluate(() => { const app = (window as any).app; app.setTab("outline"); app.doc.select(app.doc.kmp.GOBJ[0].uid); });
  await page.waitForFunction(() => [...document.querySelectorAll("span")].some((s) => s.textContent === "Y" && s.closest("div")?.querySelector("[data-number-stepper]")));
  const y0 = await page.evaluate(() => (window as any).app.doc.kmp.GOBJ[0].pos[1]);
  await page.evaluate(() => ([...document.querySelectorAll("span")].find((s) => s.textContent === "Y" && s.closest("div")?.querySelector("[data-number-stepper]"))!.closest("div")!.querySelector<HTMLElement>('[aria-label="Increase"]'))!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })));
  await page.evaluate(() => window.dispatchEvent(new PointerEvent("pointerup")));
  const y1 = await page.evaluate(() => (window as any).app.doc.kmp.GOBJ[0].pos[1]);
  check(y1 === y0 + 10, `the Inspector's arrow moves the object up (${y0} → ${y1})`);
  await page.evaluate(() => (window as any).app.cmd("undo"));
  check(await page.evaluate(() => (window as any).app.doc.kmp.GOBJ[0].pos[1]) === y0, "Undo puts it back");
  const inspectorY = async () => { const h = await page.evaluateHandle(() => [...document.querySelectorAll("span")].find((s) => s.textContent === "Y" && s.closest("div")?.querySelector("[data-number-stepper]"))!.closest("div")!.querySelector('[aria-label="Increase"]')); return (await (h.asElement() as any).boundingBox())!; };
  const yBox = await inspectorY();
  await page.mouse.move(yBox.x + yBox.width / 2, yBox.y + yBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(yBox.x + yBox.width / 2, yBox.y + yBox.height / 2 - 60, { steps: 8 });
  await page.mouse.up();
  const y2 = await page.evaluate(() => (window as any).app.doc.kmp.GOBJ[0].pos[1]);
  check(y2 >= y0 + 100, `dragging the Inspector's arrows moves the object up (${y0} → ${y2})`);
  await page.evaluate(() => (window as any).app.cmd("undo"));
  check(await page.evaluate(() => (window as any).app.doc.kmp.GOBJ[0].pos[1]) === y0, "one Undo puts it back");
  await page.screenshot({ path: join(out, "number-stepper-inspector.png") });
  check(errors.length === 0, "no page errors" + (errors.length ? ":\n" + errors.join("\n") : ""));
} finally {
  await browser.close(); worker.terminate(); rmSync(settings, { recursive: true, force: true });
}
