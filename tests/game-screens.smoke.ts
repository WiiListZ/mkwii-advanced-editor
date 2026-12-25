// The screen editor on a temporary copy of the game's menus: select, drag, arrows, pieces, pictures,
// Undo, and what Save writes in every archive.
// MKWII_GAME_DIR=<extracted files> bun tests/game-screens.smoke.ts [folder for screenshots]
import puppeteer from "puppeteer-core";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { parseBRCTR, parseBRLYT, parseTPL, findPane } from "../web/js/formats/brlyt.js";
import { decodeTexture } from "../web/js/formats/brres.js";
import { findFile, parseU8 } from "../web/js/formats/u8.js";
import { yaz0Decompress } from "../web/js/formats/yaz0.js";

const game = process.env.MKWII_GAME_DIR, shots = process.argv[2];
if (!game) throw Error("Set MKWII_GAME_DIR to the extracted game files");
const temp = mkdtempSync(join(tmpdir(), "mkwii-screens-")), files = join(temp, "files"), ui = join(files, "Scene", "UI");
mkdirSync(ui, { recursive: true }); mkdirSync(join(files, "Race", "Course"), { recursive: true });
const NAMES = readdirSync(join(game, "Scene/UI")).filter((n) => /\.szs$/i.test(n));
for (const name of NAMES) copyFileSync(join(game, "Scene/UI", name), join(ui, name));
await Bun.write(join(temp, "settings.json"), JSON.stringify({ tourDone: true, discordActivity: false, workspace: files, keepBackups: true }));
const fileOf = (dir: string, archive: string, name: string): Uint8Array => findFile(parseU8(yaz0Decompress(new Uint8Array(readFileSync(join(dir, archive))))), name)!.data;
const variantOf = (dir: string, archive: string, control: string, variant: string) => parseBRCTR(fileOf(dir, archive, `${control}.brctr`)).variants.find((v: any) => v.name === variant)!;
const original = join(game, "Scene/UI");
// A PNG of one colour.
const png = (w: number, h: number, colour: number[]) => {
  const raw = Buffer.alloc(h * (1 + w * 4)); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(colour, y * (1 + w * 4) + 1 + x * 4);
  const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(Bun.hash.crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 6], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
};
const picture = join(temp, "red.png"); await Bun.write(picture, png(32, 32, [255, 0, 0, 255]));

const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
const check = (ok: unknown, text: string) => { if (!ok) throw Error(text); console.log("ok: " + text); };
const near = (a: number, b: number, by = .6) => Math.abs(a - b) <= by;
try {
  const port = await new Promise<number>((done) => { worker.onmessage = (e) => e.data?.type === "ready" && done(e.data.port); worker.postMessage({ type: "start", token: "screens", settingsDir: temp }); });
  browser = await puppeteer.launch({ executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const page = await browser.newPage(), errors: string[] = [];
  page.on("pageerror", (e: any) => errors.push(e.message));
  // The file window of the system: always the red picture.
  await page.setRequestInterception(true);
  page.on("request", (r) => { if (r.url().includes("/open-dialog")) void r.respond({ contentType: "application/json", body: JSON.stringify({ path: picture }) }); else void r.continue(); });
  await page.setViewport({ width: 1600, height: 1000 });
  await page.goto(`http://127.0.0.1:${port}/?t=screens`, { waitUntil: "networkidle0" });
  // The pause menu in Game text, before and after: its preview is made of the same files.
  const inGameText = async () => {
    await page.evaluate(() => { void (window as any).app.cmd("gameText"); });
    await page.waitForSelector('textarea[aria-label="Message text"]:not([disabled])', { timeout: 60000 });
    await page.type('input[placeholder^="Find text"]', "0x03EC");
    await page.waitForFunction(() => document.body.innerText.includes("Race.bmg · 0x03EC"));
    await page.waitForSelector('canvas[data-preview-state="screen"]', { timeout: 60000 }); await Bun.sleep(400);
    const picture = await page.$eval('canvas[data-preview-state="screen"]', (el) => (el as HTMLCanvasElement).toDataURL());
    await page.click('[aria-label="Close game text editor"]'); await page.waitForSelector('[aria-label="Close game text editor"]', { hidden: true });
    return picture;
  };
  const textBefore = await inGameText();
  await page.evaluate(() => { void (window as any).app.cmd("gameScreens"); });
  const shown = (key: string) => page.waitForSelector(`canvas[data-screen-shown="${key}"]`, { timeout: 60000 });
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) as `${string}.png` }); };
  const settled = () => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 30)))));
  const value = async (label: string) => { await settled(); return page.$eval(`[aria-label="Values"] input[aria-label="${label}"]`, (el) => Number((el as HTMLInputElement).value)); };
  const outline = async () => { await settled(); return page.$eval("[data-screen-outline]", (el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height, x: r.left + r.width / 2, y: r.top + r.height / 2 }; }); };
  const click = (label: string) => page.evaluate((label) => { ([...document.querySelectorAll("[data-game-screens] button")].find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label) as HTMLElement).click(); }, label);
  const chosen = () => page.$eval('[aria-label="Values"]', (el) => el.textContent || "");
  const control = (name: string) => page.click(`[data-control*="${name}"]`);
  await shown("race1");
  await shot("race1");

  // The lap counter: chosen in the list, then on the picture.
  const LAP = "CtrlRaceLap_1_0", before = variantOf(original, "Race.szs", "lap_number", LAP);
  await control(LAP);
  await page.waitForSelector("[data-screen-outline]");
  check(near(await value("X"), before.wide.x) && near(await value("Y"), before.wide.y), "the values are the ones of the game's file");
  const lap = await outline();
  await page.keyboard.press("Tab"); // away from the list
  await page.evaluate(() => (document.querySelector('[aria-label="Screen"]') as HTMLElement).focus());
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("[data-screen-outline]"));
  check(true, "Esc leaves the control");
  await page.mouse.click(lap.x, lap.y);
  await page.waitForSelector("[data-screen-outline]");
  check((await chosen()).includes("lap_number"), "a click on the picture selects the control");

  // Dragged, with nothing to line up with.
  const scale = await page.$eval("canvas[data-screen-shown]", (el) => el.getBoundingClientRect().height / 456);
  await page.keyboard.down("Alt");
  await page.mouse.move(lap.x, lap.y); await page.mouse.down(); await page.mouse.move(lap.x + 20 * scale, lap.y - 10 * scale, { steps: 4 }); await page.mouse.move(lap.x + 40 * scale, lap.y - 30 * scale, { steps: 4 }); await page.mouse.up();
  await page.keyboard.up("Alt");
  await shot("drag");
  check(near(await value("X"), before.wide.x + 40, 1) && near(await value("Y"), before.wide.y + 30, 1), "a drag moves it by as much as the pointer");
  const moved = await outline();
  check(near(moved.x, lap.x + 40 * scale, 2) && near(moved.y, lap.y - 30 * scale, 2), "and the picture goes with it");
  await click("Undo");
  check(near(await value("X"), before.wide.x) && near(await value("Y"), before.wide.y), "Undo takes the whole drag back");
  await click("Redo");
  await page.evaluate(() => (document.querySelector('[aria-label="Screen"]') as HTMLElement).focus());
  const x = await value("X");
  await page.keyboard.press("ArrowRight"); await page.keyboard.down("Shift"); await page.keyboard.press("ArrowRight"); await page.keyboard.up("Shift");
  check(near(await value("X"), x + 11, .01), "the arrows move by 1, with Shift by 10");
  const wide = await value("X"), high = await value("Y");
  await page.click('[aria-label="Television"]'); await page.click('[data-value="standard"][role="option"]');
  await page.waitForFunction((x) => Math.abs(Number((document.querySelector('[aria-label="Values"] input[aria-label="X"]') as HTMLInputElement).value) - x) < 1.5, {}, before.standard.x + wide - before.wide.x);
  check(true, "the 4:3 place followed the 16:9 one");
  await shot("race1-standard");
  await page.click('[aria-label="Television"]'); await page.click('[data-value="wide"][role="option"]');

  // Its corner: bigger in both directions.
  const box = await outline();
  await page.mouse.move(box.l + box.w, box.t + box.h); await page.mouse.down(); await page.mouse.move(box.l + box.w + 60, box.t + box.h + 40, { steps: 5 }); await page.mouse.up();
  const grown = await value("Width %");
  check(grown > before.wide.sx * 100 + 5 && near(grown / (before.wide.sx * 100), await value("Height %") / (before.wide.sy * 100), .01), "the corner resizes it in proportion");
  await click("Undo");

  // Its pieces, and the picture of one of them.
  const again = await outline();
  // On its word, where the time is not over it.
  await page.mouse.click(again.l + again.w * .55, again.t + again.h * .8, { count: 2 });
  await page.waitForFunction(() => /(picture|text|window) of lap_number/.test(document.querySelector('[aria-label="Values"]')!.textContent || ""));
  check(true, "a double click reaches a piece");
  await shot("piece");
  const piece = await page.$eval("[data-piece].bg-accent", (el) => (el as HTMLElement).dataset.piece!);
  const name = await page.$eval("[data-screen-picture]", (el) => (el as HTMLElement).dataset.screenPicture!);
  await click(`Replace ${name}`);
  await page.waitForSelector(`[aria-label="Restore ${name}"]`);
  await page.$eval('[aria-label="Values"] input[aria-label="Opacity"]', (el) => (el as HTMLElement).focus());
  await page.keyboard.down("Control"); await page.keyboard.press("a"); await page.keyboard.up("Control"); await page.keyboard.type("99999"); await page.keyboard.press("Enter");
  check(await value("Opacity") === 255, "a value stops at its limit");
  const pieceX = await value("X");
  await page.$eval('[aria-label="Values"] input[aria-label="X"]', (el) => (el as HTMLElement).focus());
  await page.keyboard.down("Control"); await page.keyboard.press("a"); await page.keyboard.up("Control"); await page.keyboard.type(String(Math.round(pieceX) + 7)); await page.keyboard.press("Enter");
  await shot("picture");

  // Painted on: the screen shows it at once, and Undo takes it back.
  await page.evaluate(() => (document.querySelector('[aria-label="Screen"]') as HTMLElement).focus());
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  const ITEM = "tt_item_kinoko_3.tpl";
  await page.waitForSelector(`[data-screen-picture="${ITEM}"]`);
  await page.type('[aria-label="Find a picture"]', "item_star"); await settled();
  check(await page.$('[data-screen-picture="tt_item_star.tpl"]') && !await page.$(`[data-screen-picture="${ITEM}"]`), "any picture of the files can be found by name");
  await page.click('[aria-label="Find a picture"]', { count: 3 }); await page.keyboard.press("Backspace"); await settled();
  await click(`Replace ${ITEM}`); await page.waitForSelector(`[aria-label="Restore ${ITEM}"]`);
  await click(`Open ${ITEM}`);
  const sheet = await page.waitForSelector("[data-screen-painter] canvas");
  const pixel = () => page.$eval("[data-screen-painter] canvas", (el) => { const c = el as HTMLCanvasElement; return [...c.getContext("2d")!.getImageData(c.width >> 1, c.height >> 1, 1, 1).data]; });
  const drawnScreen = () => page.$eval("canvas[data-screen-shown]", (el) => (el as HTMLCanvasElement).toDataURL());
  const red = await pixel(), screenBefore = await drawnScreen();
  await page.$eval('[data-screen-painter] input[aria-label="Brush color"]', (el) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, "#00ff00"); el.dispatchEvent(new Event("input", { bubbles: true })); });
  const canvasBox = (await sheet!.boundingBox())!;
  await page.mouse.click(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2); await settled(); await settled();
  await shot("painter");
  const green = await pixel();
  check(red[0] > 200 && red[1] < 60 && green[1] > 200 && green[0] < 60, `a stroke paints the picture (${red} → ${green})`);
  check(await drawnScreen() !== screenBefore, "and the screen shows it at once");
  await page.evaluate(() => { ([...document.querySelectorAll("[data-screen-painter] button")].find((b) => b.textContent!.trim() === "Undo") as HTMLElement).click(); }); await settled(); await settled();
  check((await pixel()).join() === red.join() && await drawnScreen() === screenBefore, "Undo takes the stroke back");
  // Its colours, tried and then applied: red turned by 120 degrees is green.
  await page.evaluate(() => { ([...document.querySelectorAll("[data-screen-painter] button")].find((b) => b.textContent!.trim() === "Colours") as HTMLElement).click(); });
  await page.waitForSelector('[data-screen-painter] input[aria-label="Hue"]');
  await page.$eval('[data-screen-painter] input[aria-label="Hue"]', (el) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, "120"); el.dispatchEvent(new Event("input", { bubbles: true })); }); await settled();
  const tried = await pixel();
  await shot("colours");
  await click("Cancel"); await settled();
  check(tried[1] > tried[0] && (await pixel()).join() === red.join(), `the hue is tried on the picture, and Cancel leaves it as it was (${tried})`);
  await click("Close the picture");
  // Another screen keeps the changes.
  await page.evaluate(() => { ([...document.querySelectorAll("[data-game-screens] button")].find((b) => b.textContent === "Menus") as HTMLElement).click(); });
  await page.click('[data-screen="mainMenu"]'); await shown("mainMenu"); await shot("mainMenu");
  await page.click('[data-screen="pauseTT"]'); await shown("pauseTT"); await shot("pauseTT");
  const buttons = await page.$$eval("[data-control]", (all) => all.map((one) => (one as HTMLElement).dataset.control!));
  check(buttons.some((id) => id.endsWith("|ButtonContinue")) && buttons.some((id) => id.endsWith("|ButtonQuit")), "the pause menu has its buttons");
  await control("ButtonQuit");
  const quit = await outline();
  await page.mouse.move(quit.x, quit.y); await page.mouse.down(); await page.mouse.move(quit.x + 3, quit.y + 45, { steps: 6 });
  check(await page.$$eval("[data-game-screens] svg line", (all) => all.length) > 0, "a drag shows what it lines up with");
  await shot("lines-up");
  await page.mouse.up();
  const quitVariant = variantOf(original, "Race.szs", "PauseMenuTimeAttack", "ButtonQuit"), quitX = await value("X"), quitY = await value("Y");
  check(near(quitX, quitVariant.wide.x, .01), "and stays in line");

  // Save: the list of archives, one left out.
  await click("Save…");
  await page.waitForFunction(() => document.querySelector('[aria-label="Values"]')!.textContent!.includes("These archives"), { timeout: 60000 });
  await shot("save");
  const reached = await page.$$eval('[aria-label="Values"] [role=checkbox]', (all) => all.map((one) => one.getAttribute("aria-label")!));
  console.log("   " + reached.join(", "));
  check(reached.includes("Race.szs"), "Save lists the archives that change");
  await page.evaluate(() => { ([...document.querySelectorAll('[aria-label="Values"] button')].find((b) => /^Save \d+$/.test(b.textContent!.trim())) as HTMLElement).click(); });
  await page.waitForFunction(() => document.body.innerText.includes("Screens saved in"), { timeout: 60000 });
  await shown("pauseTT");
  const now = variantOf(ui, "Race.szs", "lap_number", LAP);
  check(near(now.wide.x, wide, .01) && near(now.wide.y, high, .01) && near(now.standard.x - before.standard.x, now.wide.x - before.wide.x, .01), "Race.szs has the new places, 4:3 and 16:9");
  check(near(now.wide.sx, before.wide.sx, 1e-6), "the size undone stayed as it was");
  check(near(variantOf(ui, "Race.szs", "PauseMenuTimeAttack", "ButtonQuit").wide.y, quitY, .01), "so has the pause menu");
  const others = parseBRCTR(fileOf(original, "Race.szs", "lap_number.brctr")).variants.filter((v: any) => v.name !== LAP), kept = parseBRCTR(fileOf(ui, "Race.szs", "lap_number.brctr")).variants.filter((v: any) => v.name !== LAP);
  check(JSON.stringify(others) === JSON.stringify(kept), "the places for more players are untouched");
  const layoutName = parseBRCTR(fileOf(ui, "Race.szs", "lap_number.brctr")).layout + ".brlyt";
  for (const archive of reached.filter((one) => { try { fileOf(ui, one, layoutName); return true; } catch { return false; } })) {
    const was = findPane(parseBRLYT(fileOf(original, archive, layoutName)), piece)!, is = findPane(parseBRLYT(fileOf(ui, archive, layoutName)), piece)!;
    check(near(is.trans[0] - was.trans[0], 7, 1.01), `${archive}: the piece moved by as much`);
  }
  const holder = reached.find((one) => { try { fileOf(ui, one, name); return true; } catch { return false; } })!;
  const [{ image, palette }] = parseTPL(fileOf(ui, holder, name)), rgba = decodeTexture(image, palette), middle = ((image.height >> 1) * image.width + (image.width >> 1)) * 4;
  console.log(`   ${name} in ${holder}: ${image.width}×${image.height}, format ${image.format}, ${[...rgba.slice(middle, middle + 4)]}`);
  const [{ image: old }] = parseTPL(fileOf(original, holder, name));
  const [icon] = parseTPL(fileOf(ui, "Race.szs", "tt_item_kinoko_3.tpl")), inside = decodeTexture(icon.image, icon.palette), centre = ((icon.image.height >> 1) * icon.image.width + (icon.image.width >> 1)) * 4;
  check(inside[centre] > 200 && inside[centre + 1] < 60, "the new item picture is in the archive");
  check(image.width === old.width && image.height === old.height && image.format === old.format, "the picture keeps its size and format");
  check(readFileSync(join(ui, "Race.szs.bak")).equals(readFileSync(join(original, "Race.szs"))), "the first save keeps the original as .bak");
  check(await page.$eval('[data-game-screens] button[aria-label="Undo"]', (el) => (el as HTMLButtonElement).disabled), "after saving there is nothing left to undo");
  await page.click('[data-screen="race1"]'); await shown("race1");
  await control(LAP);
  check(near(await value("X"), wide, .01), "the saved screen is shown again");
  await shot("saved");

  // Every screen of the list can be drawn.
  for (const key of await page.$$eval("[data-screen]", (all) => all.map((one) => (one as HTMLElement).dataset.screen!))) {
    await page.click(`[data-screen="${key}"]`); await shown(key);
    const bad = await page.$eval("[data-game-screens]", (el) => el.querySelector(".text-destructive")?.textContent || "");
    if (bad) throw Error(`${key}: ${bad}`);
  }
  check(true, "every screen of the open groups is drawn");
  await page.click('[aria-label="Close the screen editor"]'); await page.waitForSelector("[data-game-screens]", { hidden: true });
  check(await inGameText() !== textBefore, "Game text shows the pause menu with the button in its new place");
  check(!errors.length, "no errors in the page" + errors.join("; "));
} finally {
  await browser?.close(); worker.terminate();
  rmSync(temp, { recursive: true, force: true });
}
process.exit(0);
