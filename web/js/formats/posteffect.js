// Bloom (posteffect.bblm, magic PBLM, 0xA4 bytes) and depth of field (posteffect.bdof, magic PDOF,
// 0x50 bytes) of a track. Both are fixed-size big-endian records; the layouts follow RiiStudio's
// librii/egg (PBLM.hpp, BDOF.hpp). Fields nobody has named are kept as they are.

export const POSTEFFECT_FORMATS = {
  PBLM: {
    title: 'Bloom',
    size: 0xA4,
    fields: [
      { key: 'thresholdAmount', label: 'Threshold', at: 0x10, type: 'f32', help: 'How bright a pixel must be before it glows.' },
      { key: 'thresholdColor', label: 'Threshold colour', at: 0x14, type: 'rgba', help: 'Colour the brightness is measured against.' },
      { key: 'compositeColor', label: 'Glow colour', at: 0x18, type: 'rgba', help: 'Colour the glow is tinted with when it is added back.' },
      { key: 'blurFlags', label: 'Blur flags', at: 0x1C, type: 'u16', help: 'Which blur passes are drawn (bit flags).' },
      { key: 'blur0Radius', label: 'Blur 1 radius', at: 0x20, type: 'f32' },
      { key: 'blur0Intensity', label: 'Blur 1 strength', at: 0x24, type: 'f32' },
      { key: 'blur1Radius', label: 'Blur 2 radius', at: 0x40, type: 'f32' },
      { key: 'blur1Intensity', label: 'Blur 2 strength', at: 0x44, type: 'f32' },
      { key: 'unknown60', label: 'Unknown 0x60', at: 0x60, type: 'f32' },
      { key: 'unknown64', label: 'Unknown 0x64', at: 0x64, type: 'f32' },
      { key: 'compositeBlendMode', label: 'Blend mode', at: 0x80, type: 'u8', help: 'How the glow is mixed into the picture.' },
      { key: 'blur1NumPasses', label: 'Blur 2 passes', at: 0x81, type: 'u8' },
      { key: 'bokehColorScale0', label: 'Bokeh colour scale 1', at: 0x9C, type: 'f32' },
      { key: 'bokehColorScale1', label: 'Bokeh colour scale 2', at: 0xA0, type: 'f32' },
    ],
  },
  PDOF: {
    title: 'Depth of field',
    size: 0x50,
    fields: [
      { key: 'flags', label: 'Flags', at: 0x10, type: 'u16', help: 'Bit 1 (value 2) uses the indirect texture warp.' },
      { key: 'blurAlpha0', label: 'Blur alpha 1', at: 0x12, type: 'u8' },
      { key: 'blurAlpha1', label: 'Blur alpha 2', at: 0x13, type: 'u8' },
      { key: 'drawMode', label: 'Draw mode', at: 0x14, type: 'u8', options: ['Mode 0', 'Mode 1', 'Mode 2'] },
      { key: 'blurDrawAmount', label: 'Blur taps', at: 0x15, type: 'u8', options: ['4 taps', '2 taps'] },
      { key: 'depthCurveType', label: 'Depth curve', at: 0x16, type: 'u8' },
      { key: 'unknown17', label: 'Unknown 0x17', at: 0x17, type: 'u8' },
      { key: 'focusCenter', label: 'Focus centre', at: 0x18, type: 'f32', help: 'Depth that stays sharp.' },
      { key: 'focusRange', label: 'Focus range', at: 0x1C, type: 'f32', help: 'How far either side of the focus stays sharp.' },
      { key: 'unknown20', label: 'Unknown 0x20', at: 0x20, type: 'f32' },
      { key: 'blurRadius', label: 'Blur radius', at: 0x24, type: 'f32' },
      { key: 'indTexTransSScroll', label: 'Warp scroll S', at: 0x28, type: 'f32' },
      { key: 'indTexTransTScroll', label: 'Warp scroll T', at: 0x2C, type: 'f32' },
      { key: 'indTexIndScaleS', label: 'Warp strength S', at: 0x30, type: 'f32' },
      { key: 'indTexIndScaleT', label: 'Warp strength T', at: 0x34, type: 'f32' },
      { key: 'indTexScaleS', label: 'Warp texture scale S', at: 0x38, type: 'f32' },
      { key: 'indTexScaleT', label: 'Warp texture scale T', at: 0x3C, type: 'f32' },
    ],
  },
};

export const posteffectKind = (data) => {
  if (!data || data.length < 0x10) return null;
  const magic = String.fromCharCode(data[0], data[1], data[2], data[3]);
  const format = POSTEFFECT_FORMATS[magic];
  return format && data.length >= format.size ? magic : null;
};

export function parsePostEffect(data) {
  const kind = posteffectKind(data);
  if (!kind) throw new Error('Not a bloom (PBLM) or depth of field (PDOF) file');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength), values = {};
  for (const f of POSTEFFECT_FORMATS[kind].fields) {
    if (f.type === 'f32') values[f.key] = view.getFloat32(f.at);
    else if (f.type === 'u16') values[f.key] = view.getUint16(f.at);
    else if (f.type === 'u8') values[f.key] = view.getUint8(f.at);
    else values[f.key] = [0, 1, 2, 3].map((c) => data[f.at + c]);
  }
  return { kind, values };
}

// Writes the named fields over a copy of the file; everything else stays byte for byte.
export function buildPostEffect(data, values) {
  const kind = posteffectKind(data);
  if (!kind) throw new Error('Not a bloom (PBLM) or depth of field (PDOF) file');
  const out = data.slice(), view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const whole = (v, max) => { if (!Number.isInteger(v) || v < 0 || v > max) throw new Error(`Value ${v} out of range 0-${max}`); return v; };
  for (const f of POSTEFFECT_FORMATS[kind].fields) {
    const v = values[f.key];
    if (v === undefined) continue;
    if (f.type === 'f32') { if (!Number.isFinite(v)) throw new Error(`${f.label} is not a number`); view.setFloat32(f.at, v); }
    else if (f.type === 'u16') view.setUint16(f.at, whole(v, 0xFFFF));
    else if (f.type === 'u8') view.setUint8(f.at, whole(v, 0xFF));
    else v.forEach((c, i) => { out[f.at + i] = whole(c, 255); });
  }
  return out;
}
