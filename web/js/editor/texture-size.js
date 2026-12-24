// The size a texture grows to for a picture larger than it, when the picture replaces it: the
// power of two nearest each side of the picture (4 to 1024), never smaller than the texture was.
// Null when the picture fits.
export function grownSize(width, height, pictureWidth, pictureHeight) {
  if (pictureWidth <= width && pictureHeight <= height) return null;
  const near = (n) => [4, 8, 16, 32, 64, 128, 256, 512, 1024].reduce((best, s) => Math.abs(Math.log2(s / n)) < Math.abs(Math.log2(best / n)) ? s : best, 4);
  const next = { width: Math.min(1024, Math.max(width, near(pictureWidth))), height: Math.min(1024, Math.max(height, near(pictureHeight))) };
  return next.width === width && next.height === height ? null : next;
}
