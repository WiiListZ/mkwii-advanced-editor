// The track generator window: Esc and clicks outside do not throw the layout away, the arrows of an
// open list do not move the selected point, a tool opens the step with its settings, and Cancel
// keeps the layout for the next time the window opens (Start over goes back to the first shape).
import puppeteer from "puppeteer-core";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const settings = mkdtempSync(join(tmpdir(), "mkwii-generator-ux-settings-"));
await Bun.write(join(settings, "settings.json"), JSON.stringify({ tourDone: true, welcomeDone: true, discordActivity: false, tracksMovedNoticeSeen: true }));
const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
const port: number = await new Promise((resolve) => { worker.onmessage = (e) => e.data?.type === "ready" && resolve(e.data.port); worker.postMessage({ type: "start", token: "generator-ux", settingsDir: settings }); });
const browser = await puppeteer.launch({ executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true });
const check = (ok: unknown, what: string) => { if (!ok) throw new Error(what); console.log("ok:", what); };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewport({ width: 1400, height: 1000 });
  await page.goto(`http://127.0.0.1:${port}/?t=generator-ux`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => !!(window as any).app?.viewport);
  const open = async () => {
    await page.evaluate(() => { void (window as any).app.newTrack({ inPlace: true }); });
    await page.waitForSelector('[data-testid="generator-canvas"]');
    await wait(400);
  };
  const dialogOpen = () => page.evaluate(() => !!document.querySelector('[data-testid="generator-canvas"]'));
  // The size is in the Shape step.
  const depth = async () => { await page.click('[role="tab"][id$="-trigger-layout"]'); await wait(100); return page.$eval('[aria-label="Track map depth"]', (el: any) => el.value); };
  const button = (text: string) => page.evaluate((t) => { const b = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((e) => e.textContent?.trim() === t); b?.click(); return !!b; }, text);
  const tool = (label: string) => page.click(`[role="toolbar"] [aria-label="${label}"]`);
  const activeTab = () => page.$eval('[role="tab"][data-state="active"]', (el) => el.textContent?.trim());
  const toolHelp = () => page.$eval("[data-tool-help]", (el) => el.textContent || "");

  await open();
  check(!(await page.$("[data-draft-restored]")), "the first time the window opens there is nothing to bring back");
  const startDepth = await depth();

  await page.keyboard.press("Escape");
  await wait(300);
  check(await dialogOpen(), "Esc does not close the window and lose the layout");
  await page.mouse.click(5, 5);
  await wait(300);
  check(await dialogOpen(), "a click outside does not close the window either");

  await tool("Place item boxes");
  check(await activeTab() === "5 · Race", "the item box tool opens the Race step with the item box settings");
  check((await toolHelp()).startsWith("Item boxes"), "the help under the drawing names the tool in use");
  await page.keyboard.press("Escape");
  check((await toolHelp()).startsWith("Edit points"), "Esc goes back to Edit points");
  await tool("Place boost panels");
  check(await activeTab() === "2 · Road", "the boost panel tool opens the Road step");
  await page.keyboard.press("Escape");

  // The arrows in the open list of points pick a point; they must not move the selected one.
  await page.click('[aria-label="Road control point"]');
  await page.waitForSelector('[role="option"]');
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await wait(200);
  check(await depth() === startDepth, "arrows in the list of points leave the layout as it is");
  check(await dialogOpen(), "Esc closing the list leaves the window open");

  // Selecting a point by clicking it is not a change to undo.
  const canvas = (await page.$('[data-testid="generator-canvas"]'))!;
  const box = (await canvas.boundingBox())!;
  check(await page.$eval('[aria-label="Undo"]', (el: any) => el.disabled), "nothing to undo before any change");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // empty space inside the oval
  check(await page.$eval('[aria-label="Undo"]', (el: any) => el.disabled), "a click on empty space far from the road adds no point");
  // A double-click there adds a point joined to the selected one, and Undo takes it back.
  const points = () => canvas.evaluate((c: any) => ({ count: Number(c.dataset.pointCount), selected: Number(c.dataset.selectedIndex) }));
  const before = await points();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { clickCount: 2 });
  await wait(200);
  const added = await points();
  check(added.count === before.count + 1 && added.selected === before.selected + 1, `a double-click off the road adds a point after the selected one (${JSON.stringify([before, added])})`);
  await page.click('[aria-label="Undo"]');
  await wait(200);
  check((await points()).count === before.count, "Undo takes the double-clicked point away");

  // Steps in the footer: Next names the step it goes to, Back returns.
  await page.click('[role="tab"]:first-child');
  check(await button("Next: Road"), "Next names the next step");
  check(await activeTab() === "2 · Road", "Next goes to Road");
  check(await button("Back"), "Back is there after the first step");
  check(await activeTab() === "1 · Shape", "Back returns to Shape");

  // Change the layout, cancel, open again: the layout is back.
  await page.click('[aria-label="Make the layout larger"]');
  const grown = await depth();
  check(grown !== startDepth, "Make larger changes the layout");
  await button("Cancel");
  await page.waitForFunction(() => !document.querySelector('[data-testid="generator-canvas"]'));
  await open();
  check(!!(await page.$("[data-draft-restored]")), "opening again says the last layout is back");
  check(await depth() === grown, "the layout is the one left on Cancel");
  check(await button("Start over"), "Start over is offered");
  await wait(200);
  check(await depth() === startDepth, "Start over goes back to the first shape");
  check(!(await page.$("[data-draft-restored]")), "the note goes away after Start over");
  // The selected point is edited in one place, under the map, whatever the step.
  await page.click('[role="tab"][id$="-trigger-race"]');
  check(!!(await page.$('[aria-label="Selected road point height"]')) && (await page.$$('[data-selected-point]')).length === 1, "the selected point has one panel, visible in every step");
  await page.click('[aria-label="Remove selected point"]');
  await page.click('[aria-label="Road control point"]');
  await page.waitForSelector('[role="option"]');
  check(await page.$$eval('[role="option"]', (els) => els.length) === 11, "Remove point takes the selected point out");
  await page.keyboard.press("Escape");
  await page.click('[role="tab"][id$="-trigger-layout"]');
  await page.mouse.move(5, 5);
  await wait(500);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

  // A shortcut anywhere: across the start line, with a bend put over the main road with Shift.
  await button("Cancel");
  await page.waitForFunction(() => !document.querySelector('[data-testid="generator-canvas"]'));
  await open();
  if (await page.$("[data-draft-restored]")) { await button("Start over"); await wait(200); }
  await tool("Draw a shortcut");
  await wait(300);
  const road = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="generator-canvas"]')!, rect = canvas.getBoundingClientRect();
    const scale = canvas.width / rect.width, ctx = canvas.getContext("2d")!, back = ctx.getImageData(2, 2, 1, 1).data;
    const differs = (x: number, y: number) => { const d = ctx.getImageData(x, y, 1, 1).data; return Math.abs(d[0] - back[0]) + Math.abs(d[1] - back[1]) + Math.abs(d[2] - back[2]) > 30; };
    const midY = Math.round(canvas.height / 2), midX = Math.round(canvas.width / 2);
    let left = 0, right = 0, top = 0;
    for (let x = 0; x < canvas.width; x++) if (differs(x, midY)) { left = x; break; }
    for (let x = canvas.width - 1; x >= 0; x--) if (differs(x, midY)) { right = x; break; }
    for (let y = 0; y < canvas.height; y++) if (differs(midX, y)) { top = y; break; }
    const at = (x: number, y: number) => ({ x: rect.left + x / scale, y: rect.top + y / scale });
    return { left: at(left + 12 * scale, midY), right: at(right - 12 * scale, midY), top: at(midX + 60 * scale, top + 14 * scale) };
  });
  await page.mouse.click(road.left.x, road.left.y);
  await wait(100);
  await page.keyboard.down("Shift");
  await page.mouse.click(road.top.x, road.top.y);
  await page.keyboard.up("Shift");
  await wait(100);
  check(!(await page.$("[data-shortcut]")), "Shift+click on the road is a bend, not the end of the shortcut");
  await page.mouse.click(road.right.x, road.right.y);
  await page.waitForFunction(() => document.body.textContent?.includes("Start line moved out of the shortcut"), { timeout: 10000 });
  check(true, "a shortcut across the start line moves the start out of its way");
  await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.textContent?.includes("1 drawn · 1 on this track"), { timeout: 30000 });
  check(true, "the shortcut is on the track, not left out");
  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
  await page.waitForFunction(() => !document.querySelector("[data-shortcut]"), { timeout: 10000 });
  check(true, "one Ctrl+Z takes back the shortcut and the start line's move together");
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(/\.png$/, "") + "-shortcut.png" });

  // Jumps from the map: a click cuts a gap, the other kind puts a trick ramp, a right-click removes.
  const zones = () => page.$$eval("[data-zone]", (els) => els.map((e) => e.textContent || ""));
  await tool("Place gaps and trick ramps");
  await wait(200);
  check(await activeTab() === "4 · Effects", "the Jumps tool opens the Effects step, where the zones are listed");
  await page.mouse.click(road.left.x, road.left.y);
  await wait(200);
  check((await zones()).length === 1 && (await zones())[0].includes("Gap"), "a click on the road with the Jumps tool cuts a gap there");
  await page.click('[aria-label="Kind of jump"] button:nth-child(2)');
  await page.mouse.click(road.right.x, road.right.y);
  await wait(200);
  check((await zones()).length === 2 && (await zones())[1].includes("Trick ramp"), "with Trick ramp chosen, a click puts a trick ramp");
  await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>("[data-jump-kind] button")].find((b) => b.textContent!.startsWith("Ramp texture"))!.click());
  await page.waitForFunction(() => !!document.querySelector('[data-texture-role="ramp"]'));
  await Bun.sleep(300);
  const card = await page.evaluate(() => { const r = document.querySelector('[data-texture-role="ramp"]')!, box = r.getBoundingClientRect(), at = document.elementFromPoint(box.x + box.width / 2, box.y + 20); return { shown: !!at && r.contains(at), image: !!r.querySelector('[aria-label="Choose image for Ramps"]') }; });
  check(await activeTab() === "3 · Textures" && card.shown && card.image, "Ramp texture… shows the ramps' texture, to change like the others");
  await tool("Place gaps and trick ramps"); // back to the zones
  await page.mouse.click(road.left.x, road.left.y, { button: "right" });
  await wait(200);
  check((await zones()).length === 1 && (await zones())[0].includes("Trick ramp"), "a right-click on the gap removes it");
  // Height: what goes under a raised road, without going to the Road step.
  await tool("Edit road height");
  await wait(200);
  await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Under raised road"] button')].find((b) => b.textContent === "Filled")!.click());
  await page.click('[role="tab"][id$="-trigger-road"]');
  await wait(200);
  check(await page.$eval('[aria-label="Fill under raised road"]', (el) => el.getAttribute("data-state")) === "checked", "Filled under the Height tool is the same setting as Fill under raised road in the Road step");
  check(!errors.length, `no page errors ${errors.join(" | ")}`);
} finally { await browser.close(); worker.terminate(); rmSync(settings, { recursive: true, force: true }); }
