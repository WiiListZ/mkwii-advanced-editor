// Changes to the pixels of a whole picture (RGBA, 8 bits each): its colours, and mirroring or turning it.

// hue: degrees; the rest from -100 to 100, 0 leaving the picture as it is.
export const NO_ADJUSTMENT = { hue: 0, saturation: 0, brightness: 0, contrast: 0, opacity: 0 };
export const isAdjusted = (values) => Object.keys(NO_ADJUSTMENT).some((key) => values[key]);

export function adjustColours(pixels, { hue = 0, saturation = 0, brightness = 0, contrast = 0, opacity = 0 }) {
  const out = new Uint8ClampedArray(pixels.length);
  const turn = hue * Math.PI / 180, c = Math.cos(turn), s = Math.sin(turn);
  // Turned about the greys, which keeps them and the lightness as they are (as the filters of a browser do).
  const m = [
    .213 + c * .787 - s * .213, .715 - c * .715 - s * .715, .072 - c * .072 + s * .928,
    .213 - c * .213 + s * .143, .715 + c * .285 + s * .140, .072 - c * .072 - s * .283,
    .213 - c * .213 - s * .787, .715 - c * .715 + s * .715, .072 + c * .928 + s * .072,
  ];
  const vivid = 1 + saturation / 100, steep = contrast >= 0 ? 1 + contrast / 50 : 1 + contrast / 100, lift = brightness * 2.55, seen = 1 + opacity / 100;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const turned = [m[0] * r + m[1] * g + m[2] * b, m[3] * r + m[4] * g + m[5] * b, m[6] * r + m[7] * g + m[8] * b];
    const grey = .213 * turned[0] + .715 * turned[1] + .072 * turned[2];
    for (let k = 0; k < 3; k++) out[i + k] = ((grey + (turned[k] - grey) * vivid) - 127.5) * steep + 127.5 + lift;
    out[i + 3] = pixels[i + 3] * seen;
  }
  return out;
}

// how: 'mirror' (left and right), 'flip' (top and bottom) or 'turn' (half a turn).
export function turned(pixels, width, height, how) {
  const out = new Uint8ClampedArray(pixels.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const from = ((how === 'mirror' ? y : height - 1 - y) * width + (how === 'flip' ? x : width - 1 - x)) * 4;
    out.set(pixels.subarray(from, from + 4), (y * width + x) * 4);
  }
  return out;
}
