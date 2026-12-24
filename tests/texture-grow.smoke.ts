// "Replace entire texture" with a picture larger than the texture: the texture grows to it.
// Usage: bun run tests/texture-grow.smoke.ts [track.szs] (a track of MKWII_GAME_DIR otherwise)
import puppeteer from "puppeteer-core";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-ignore Shared with the editor.
import { parseBRRES, textureRGBA } from "../web/js/formats/brres.js";
// @ts-ignore Shared with the editor.
import { grownSize } from "../web/js/editor/texture-size.js";

const source = process.argv[2] || (process.env.MKWII_GAME_DIR ? join(process.env.MKWII_GAME_DIR, "Race/Course/beginner_course.szs") : "");
if (!source) { console.log("Track path missing: skipped"); process.exit(0); }
const dir = mkdtempSync(join(tmpdir(), "mkwii-texture-grow-")), track = join(dir, "track.szs");
copyFileSync(source, track);
await Bun.write(join(dir, "settings.json"), JSON.stringify({ tourDone: true, discordActivity: false }));
const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
const port: number = await new Promise((resolve) => {
  worker.onmessage = (e) => e.data?.type === "ready" && resolve(e.data.port);
  worker.postMessage({ type: "start", token: "texture-grow", settingsDir: dir });
});
const browser = await puppeteer.launch({ executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/?t=texture-grow`, { waitUntil: "networkidle0" });
  await page.evaluate(async (path) => { await (window as any).app.openPath(path); }, track);
  await page.waitForFunction(() => (window as any).app.viewport?.hasCourseModel, { timeout: 30000 });
  // Textures of the course model, each on the untouched file: an orange picture twice its size.
  const results = await page.evaluate(async () => {
    const app = (window as any).app, seen = new Map<string, any>(), out: any[] = [];
    app.viewport.courseGroup.traverse((o: any) => {
      if (o.userData.partIndex === undefined) return;
      app.viewport.selectModelPiece(o.userData.partIndex, 0);
      for (const tex of app.selectedModelTextures()) seen.set(tex.name, tex);
    });
    const bytes = app.doc.snapshot().modelBytes;
    for (const tex of [...seen.values()].slice(0, 6)) {
      const canvas = document.createElement("canvas"); canvas.width = tex.width * 2; canvas.height = tex.height * 2;
      const ctx = canvas.getContext("2d")!; ctx.fillStyle = "#ff8000"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      const png = new Uint8Array(await (await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), "image/png"))).arrayBuffer());
      const result = await app.textureFromImage(bytes, tex, { data: png }, "course");
      out.push({ name: tex.name, count: seen.size, from: [tex.width, tex.height], data: btoa(Array.from(result.data as Uint8Array, (b) => String.fromCharCode(b)).join("")) });
    }
    return out;
  }).catch((e) => { throw new Error(`Replacing failed: ${e.message}`); });
  if (!results.length) throw new Error("No texture was replaced");
  for (const { name, from, data } of results) {
    const brres = parseBRRES(new Uint8Array(Buffer.from(data, "base64"))), tex: any = brres.textures.get(name), wanted = grownSize(from[0], from[1], from[0] * 2, from[1] * 2);
    const [r, g, b, a] = textureRGBA(brres, tex), [w, h] = wanted ? [wanted.width, wanted.height] : from;
    if (!from[0] || tex.width !== w || tex.height !== h) throw new Error(`${name}: ${from.join("x")} became ${tex.width}x${tex.height}, not ${w}x${h}`);
    // The I4, I8, IA4 and IA8 formats have no colours: orange is a middle grey there.
    const written = tex.format < 4 ? r === g && g === b && Math.abs(r - 151) < 12 : r > 200 && Math.abs(g - 128) < 40 && b < 60 && a === 255;
    if (!written) throw new Error(`${name}: the picture was not written (${[r, g, b, a].join()})`);
    console.log(`ok - ${name} ${from.join("x")} -> ${w}x${h}, first pixel ${[r, g, b, a].join()}`);
  }
} finally {
  await browser.close(); worker.terminate(); rmSync(dir, { recursive: true, force: true });
}
