import { deflateSync } from "node:zlib";
import { crc32 } from "../web/js/formats/pulsar.js";

export type Surface = "asphalt" | "grass" | "curb" | "barrier" | "stone" | "checker" | "boost" | "sky" | "dirt" | "sand" | "snow" | "ice" | "mud" | "lava" | "light" | "paint" | "yellow" | "ramp" | "rampside" | "woodramp" | "planks";
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const hash = (x: number, y: number) => {
  let n = Math.imul(x + 91, 374761393) ^ Math.imul(y + 157, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
};
const noise = (x: number, y: number, cells: number) => {
  const X = x * cells / 256, Y = y * cells / 256, ix = Math.floor(X), iy = Math.floor(Y);
  const fx = X - ix, fy = Y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(ix % cells, iy % cells), b = hash((ix + 1) % cells, iy % cells);
  const c = hash(ix % cells, (iy + 1) % cells), d = hash((ix + 1) % cells, (iy + 1) % cells);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
};

const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
// 1 where d is below 0, 0 above, blended over `soft`: the edges of what is painted.
const inside = (d: number, soft: number) => Math.max(0, Math.min(1, .5 - d / soft));
// A trick ramp, x and y 0..1 (y = 1: its high end), three times as wide as long, as on a road of
// the usual width: arrows towards the high end, a frame, and a bright strip where karts take off.
function rampPixel(x: number, y: number, wood: boolean, grain: number, coarse: number) {
  const X = x * 3, lane = Math.min(2, Math.floor(X)), across = Math.abs(X - lane - .5), soft = .008;
  let color: number[];
  if (wood) {
    const plank = Math.floor(y * 9), within = y * 9 - plank, tone = (hash(plank, 17) - .5) * 34;
    const fibre = (noise(x * 256, plank * 31 + within * 40, 32) - .5) * 26 + (grain - .5) * 12;
    color = [158 + tone + fibre, 112 + tone * .8 + fibre * .8, 66 + tone * .6 + fibre * .6];
    color = mix(color, [66, 43, 24], Math.max(inside(within - .06, .05), inside(.97 - within, .04)) * .8);
  } else {
    const worn = (grain - .5) * 10 + (coarse - .5) * 12;
    color = mix([24, 62, 142], [44, 112, 216], y).map((v) => v + worn);
    color = mix(color, [17, 44, 104], inside(Math.abs(X - Math.round(X)) - .012, soft) * .8);
  }
  for (let k = 0; k < 3; k++) {
    const d = Math.max(Math.abs(y - (.375 + k * .23 - across * .55)) - .052, across - .33);
    const paint = wood ? [240, 233, 214] : mix([255, 176, 32], [255, 232, 92], k / 2);
    if (!wood) color = mix(color, [13, 34, 84], inside(d - .022, soft) * .85);
    color = mix(color, paint, inside(d, soft) * (wood ? .82 - (coarse - .5) * .5 : 1));
  }
  const side = Math.min(X, 3 - X), frame = wood ? [104, 69, 38] : [240, 243, 248];
  color = mix(color, frame, Math.max(inside(side - .045, soft), inside(y - .035, soft)));
  // Where karts leave the ramp: blocks of two colours across it.
  const block = Math.floor(x * 24) % 2, lip = wood ? (block ? [206, 58, 44] : [240, 233, 214]) : (block ? [28, 32, 44] : [255, 214, 48]);
  return mix(color, lip, inside(.925 - y, soft));
}
// The side of a ramp, y = 1 along its top edge.
function rampSidePixel(x: number, y: number, wood: boolean, grain: number, coarse: number) {
  const soft = .012, post = Math.min(x, 1 - x);
  if (wood) {
    const plank = Math.floor(y * 5), within = y * 5 - plank, tone = (hash(plank, 53) - .5) * 30;
    const fibre = (noise(x * 256, plank * 37 + within * 40, 16) - .5) * 24 + (grain - .5) * 12;
    let color = [138 + tone + fibre, 96 + tone * .8 + fibre * .8, 56 + tone * .6 + fibre * .6];
    color = mix(color, [58, 38, 22], inside(within - .06, .06) * .8);
    color = mix(color, [112 + fibre, 76 + fibre * .8, 43 + fibre * .6], inside(post - .06, soft));
    return mix(color, [176 + fibre, 128 + fibre * .8, 78 + fibre * .6], inside(.86 - y, soft));
  }
  const worn = (grain - .5) * 9 + (coarse - .5) * 10;
  let color = mix([18, 44, 102], [34, 84, 176], y).map((v) => v + worn);
  color = mix(color, [13, 32, 78], inside(post - .02, soft));
  color = mix(color, [120, 160, 226], inside(Math.hypot(post - .09, (y < .4 ? y - .12 : y - .7) ) - .025, soft));
  color = mix(color, [240, 243, 248], inside(.8 - y, soft));
  return mix(color, [255, 204, 44], inside(.86 - y, soft));
}

// Original, deterministic tiles keep new-track creation fully offline even
// when the person's original game textures are unavailable.
export function generatedSurface(surface: Surface) {
  const whole = surface === "ramp" || surface === "woodramp", width = surface === "sky" || whole ? 512 : 256, height = whole ? 512 : 256;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const grain = hash(x, y), coarse = noise(x % 256, y, 16), broad = noise(x % 256, y, 4);
    let color: number[];
    if (surface === "asphalt") {
      const grit = (grain - .5) * 22 + (coarse - .5) * 12 + (broad - .5) * 8;
      const fleck = grain > .985 ? 25 : grain < .025 ? -17 : 0;
      color = [66 + grit + fleck, 68 + grit + fleck, 70 + grit + fleck];
      if (x < 3 || x > 252 || (Math.abs(x - 128) < 2 && y < 136)) color = [217 + grit * .3, 216 + grit * .3, 204 + grit * .3];
    } else if (surface === "grass") {
      const blade = (hash(Math.floor(x / 2), Math.floor(y / 7)) - .5) * 28;
      const variation = (coarse - .5) * 38 + (broad - .5) * 24 + (grain - .5) * 18 + blade;
      color = [65 + variation * .7, 113 + variation, 35 + variation * .5];
    } else if (surface === "dirt") {
      const shade = (grain - .5) * 27 + (coarse - .5) * 32 + (broad - .5) * 24;
      const pebble = grain > .97 ? 29 : 0;
      color = [127 + shade + pebble, 84 + shade * .8 + pebble, 45 + shade * .5 + pebble];
    } else if (surface === "sand") {
      const ripple = Math.sin(y * .18 + noise(x, y, 4) * 7) * 7;
      const shade = ripple + (grain - .5) * 19 + (coarse - .5) * 17;
      color = [207 + shade, 177 + shade * .9, 121 + shade * .7];
    } else if (surface === "snow") {
      const shade = (grain - .5) * 12 + (coarse - .5) * 16 + (broad - .5) * 10;
      color = [222 + shade, 233 + shade, 243 + shade];
    } else if (surface === "ice") {
      const crack = Math.abs(noise(x, y, 6) - .5) < .012 || Math.abs(noise(y, x, 9) - .5) < .01 ? 30 : 0;
      const shade = (coarse - .5) * 18 + (broad - .5) * 22 + (grain - .5) * 6;
      color = [168 + shade + crack, 210 + shade + crack, 236 + shade * .6 + crack];
    } else if (surface === "mud") {
      const wet = noise(x, y, 5) > .58 ? -18 : 0, shade = (grain - .5) * 16 + (coarse - .5) * 26 + wet;
      color = [86 + shade, 60 + shade * .8, 38 + shade * .6];
    } else if (surface === "lava") {
      const flow = noise(x, (y + Math.sin(x * .05) * 12 + 256) % 256, 8), crust = flow < .42;
      const heat = (flow - .42) * 340 + (grain - .5) * 14;
      color = crust ? [58 + (grain - .5) * 20, 34 + (grain - .5) * 12, 30] : [235 + heat * .1, 90 + heat, 18 + heat * .2];
    } else if (surface === "paint" || surface === "yellow") {
      const worn = (grain - .5) * 16 + (coarse - .5) * 14 - (grain > .97 ? 40 : 0);
      color = surface === "paint" ? [236 + worn, 236 + worn, 228 + worn] : [238 + worn, 192 + worn, 40 + worn * .5];
    } else if (surface === "light") {
      const glow = 1 - Math.min(1, Math.hypot(x - 128, y - 128) / 181);
      color = [238 + glow * 17, 226 + glow * 25, 170 + glow * 60];
    } else if (surface === "stone") {
      const row = Math.floor(y / 48), jointY = y % 48 < 3;
      const jointX = (x + (row % 2) * 48) % 96 < 3;
      const shade = (grain - .5) * 20 + (coarse - .5) * 22 + (broad - .5) * 12;
      color = jointY || jointX ? [67 + shade, 62 + shade, 54 + shade] : [125 + shade, 115 + shade, 95 + shade];
    } else if (surface === "barrier") {
      const seam = x % 128 < 3 || y % 128 < 3, shade = (grain - .5) * 16 + (coarse - .5) * 14;
      const bolt = Math.hypot(x % 128 - 12, y % 128 - 12) < 3;
      color = seam || bolt ? [72, 76, 78] : [179 + shade, 180 + shade, 174 + shade];
    } else if (whole) {
      color = rampPixel((x + .5) / width, 1 - (y + .5) / height, surface === "woodramp", grain, coarse);
    } else if (surface === "rampside" || surface === "planks") {
      color = rampSidePixel((x + .5) / width, 1 - (y + .5) / height, surface === "planks", grain, coarse);
    } else if (surface === "sky") {
      const t = y / (height - 1), cloud = Math.max(0, noise(x / 2, y, 8) - .53) * 100 * Math.sin(Math.PI * t);
      color = [71 + t * 103 + cloud, 146 + t * 62 + cloud, 217 + t * 16 + cloud * .5];
    } else {
      const wear = (grain - .5) * 14 + (coarse - .5) * 9;
      if (surface === "curb") color = y < 128 ? [191 + wear, 40 + wear, 34 + wear] : [231 + wear, 227 + wear, 210 + wear];
      else if (surface === "checker") {
        const value = ((x >> 5) + (y >> 5)) % 2 ? 34 : 235;
        color = [value + wear, value + wear, value + wear];
      } else {
        const chevron = ((y + Math.abs(x - 128) * .8) % 110) < 35;
        color = chevron ? [255, 232, 98] : [231 + wear, 113 + wear, 17 + wear];
      }
    }
    const at = (y * width + x) * 4;
    rgba[at] = clamp(color[0]); rgba[at + 1] = clamp(color[1]); rgba[at + 2] = clamp(color[2]); rgba[at + 3] = 255;
  }
  return { width, height, rgba };
}

export function rgbaPNG(width: number, height: number, rgba: Uint8Array) {
  if (rgba.length !== width * height * 4) throw new Error("Invalid generated texture pixels");
  const chunk = (name: string, data: Uint8Array) => {
    const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length); out.write(name, 4); out.set(data, 8);
    out.writeUInt32BE(crc32(out.subarray(4, out.length - 4)), out.length - 4); return out;
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const scanlines = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) scanlines.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(scanlines)), chunk("IEND", new Uint8Array())]);
}
