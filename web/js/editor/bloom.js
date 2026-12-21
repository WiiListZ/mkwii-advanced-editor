// The glow the game lays over a track's picture (posteffect/posteffect.bblm), drawn the way its code does:
// it lightens every colour, most of all the dark ones, so a track without it looks darker here than it is
// in the game.
//
// The game shrinks the picture (608×456) to a quarter, keeps what is brighter than the threshold, blurs it by
// adding up 8 samples on a circle, and blurs the half of that again, wider. Both blurs, each with its
// amount, are tinted and laid over the picture as a screen (1 − (1 − a)(1 − b)), except where the picture
// is already bright.
import * as THREE from 'three';

const SIZE = { width: 608, height: 456 };
// Brightness on the scale of a video signal, as the Wii gives it: 16 to 235.
const signal = (value) => (16 + 219 * value) / 255;
// The game keeps the strengths as bytes.
const byte = (value) => Math.trunc(Math.max(0, Math.min(1, value)) * 255) / 255;
export const MAX_PASSES = 4;

// What the shaders need of a parsed bloom file; null when it has no glow to show.
export function bloomSettings(values) {
  if (!values) return null;
  const passes = Math.min(MAX_PASSES, values.blurFlags & 1 ? values.blur1NumPasses : 0);
  const tint = values.compositeColor.slice(0, 3).map((c) => c / 255);
  if (!tint.some(Boolean)) return null;
  return {
    threshold: values.thresholdColor.slice(0, 3).map((c) => (c / 255) * signal(values.thresholdAmount)),
    tint, divide: values.blurFlags & 4 ? 2 : 4, additive: values.compositeBlendMode === 0,
    near: { radius: values.blur0Radius, strength: byte(values.blur0Intensity) },
    // Each further pass takes 8 more samples, twice as far and half as strong.
    far: Array.from({ length: passes }, (_, i) => ({ samples: 8 * (i + 1), radius: values.blur1Radius * 2 ** i, strength: byte(values.blur1Intensity / 2 ** i) })),
    amounts: [values.bokehColorScale0, values.bokehColorScale1],
  };
}

const VERTEX = 'varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const shader = (uniforms, body, extra = {}) => new THREE.ShaderMaterial({
  uniforms: Object.fromEntries(Object.entries({ image: null, ...uniforms }).map(([key, value]) => [key, { value }])),
  vertexShader: VERTEX, depthTest: false, depthWrite: false, toneMapped: false, ...extra,
  fragmentShader: `uniform sampler2D image; varying vec2 at;
    const float TURN = 6.283185307179586;
    vec3 circle(float samples, float radius, vec2 texel) {
      vec3 sum = vec3(0.0);
      for (float i = 0.0; i < ${8 * MAX_PASSES}.0; i += 1.0) {
        if (i >= samples) break;
        float turn = TURN * i / samples;
        sum += texture2D(image, at + vec2(cos(turn), sin(turn)) * radius * texel).rgb;
      }
      return sum;
    }
    ${body}`,
});

export class BloomPass {
  constructor(renderer) {
    this.renderer = renderer;
    this.settings = null;
    this.scene = new THREE.Scene();
    this.camera = new THREE.Camera();
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    // The colours above the threshold, with the brightness of the picture in alpha.
    this.bright = shader({ threshold: new THREE.Vector3(), step: new THREE.Vector2() }, `uniform vec3 threshold; uniform vec2 step;
      void main() {
        vec3 colour = vec3(0.0);
        for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) colour += texture2D(image, at + (vec2(float(x), float(y)) - 1.5) * step).rgb / 16.0;
        float light = (16.0 + 219.0 * dot(colour, vec3(0.299, 0.587, 0.114))) / 255.0;
        gl_FragColor = vec4(colour * clamp((light - threshold) * 2.0, 0.0, 1.0), light);
      }`);
    this.near = shader({ radius: 1, strength: 1, texel: new THREE.Vector2() }, `uniform float radius, strength; uniform vec2 texel;
      void main() { gl_FragColor = vec4(circle(8.0, radius, texel) * strength, 1.0); }`);
    this.copy = shader({}, 'void main() { gl_FragColor = texture2D(image, at); }');
    this.far = shader({ passes: 0, layers: Array.from({ length: MAX_PASSES }, () => new THREE.Vector3()), texel: new THREE.Vector2() }, `uniform int passes; uniform vec3 layers[${MAX_PASSES}]; uniform vec2 texel;
      void main() {
        vec3 sum = vec3(0.0);
        for (int i = 0; i < ${MAX_PASSES}; i++) { if (i >= passes) break; sum += circle(layers[i].x, layers[i].y, texel) * layers[i].z; }
        gl_FragColor = vec4(sum, 1.0);
      }`);
    this.mix = shader({ nearImage: null, farImage: null, amounts: new THREE.Vector2(), tint: new THREE.Vector3() }, `uniform sampler2D nearImage, farImage; uniform vec2 amounts; uniform vec3 tint;
      void main() {
        vec3 glow = clamp(texture2D(nearImage, at).rgb * amounts.x + texture2D(farImage, at).rgb * amounts.y, 0.0, 1.0);
        gl_FragColor = vec4(glow * tint * (1.0 - clamp((texture2D(image, at).a - 0.5) * 4.0, 0.0, 1.0)), 0.0);
      }`, { transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    this.frame = null;
    this.targets = null;
    this.corner = new THREE.Vector2();
  }

  // Textures for a picture of width × height pixels.
  prepare(width, height) {
    const divide = this.settings.divide;
    if (this.frame?.image.width !== width || this.frame?.image.height !== height) {
      this.frame?.dispose();
      this.frame = new THREE.FramebufferTexture(width, height, THREE.RGBAFormat);
      this.frame.minFilter = this.frame.magFilter = THREE.LinearFilter;
    }
    // The game's picture is 16:9 whatever its pixels; a view of another shape has more or fewer across.
    const h = Math.round(SIZE.height / divide), w = Math.max(1, Math.round((SIZE.width / divide) * (width / height) / (16 / 9)));
    if (this.targets?.w === w && this.targets?.h === h) return;
    this.disposeTargets();
    const target = (tw, th) => new THREE.WebGLRenderTarget(Math.max(1, tw), Math.max(1, th), { depthBuffer: false, generateMipmaps: false });
    this.targets = { w, h, bright: target(w, h), near: target(w, h), half: target(w >> 1, h >> 1), far: target(w >> 1, h >> 1) };
  }
  disposeTargets() { if (this.targets) for (const key of ['bright', 'near', 'half', 'far']) this.targets[key].dispose(); this.targets = null; }

  run(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
  }

  // Lays the glow over what was just drawn on the canvas, or in a part of it ({ x, y, w, h } in CSS pixels from the bottom).
  apply(rect = null) {
    const s = this.settings, r = this.renderer;
    if (!s) return;
    const ratio = r.getPixelRatio(), canvas = r.domElement;
    const x = rect ? Math.floor(rect.x * ratio) : 0, y = rect ? Math.floor(rect.y * ratio) : 0;
    const width = Math.min(canvas.width - x, rect ? Math.floor(rect.w * ratio) : canvas.width), height = Math.min(canvas.height - y, rect ? Math.floor(rect.h * ratio) : canvas.height);
    if (width < 8 || height < 8) return;
    this.prepare(width, height);
    r.copyFramebufferToTexture(this.corner.set(x, y), this.frame);
    const t = this.targets, autoClear = r.autoClear, u = (material, values) => { for (const [key, value] of Object.entries(values)) { const slot = material.uniforms[key]; if (Array.isArray(value)) slot.value.set(...value); else slot.value = value; } };
    r.autoClear = false;
    try {
      u(this.bright, { image: this.frame, threshold: s.threshold, step: [0.25 / t.w, 0.25 / t.h] });
      this.run(this.bright, t.bright);
      u(this.near, { image: t.bright.texture, radius: s.near.radius, strength: s.near.strength, texel: [1 / t.w, 1 / t.h] });
      this.run(this.near, t.near);
      u(this.copy, { image: t.near.texture });
      this.run(this.copy, t.half);
      s.far.forEach((layer, i) => this.far.uniforms.layers.value[i].set(layer.samples, layer.radius, layer.strength));
      u(this.far, { image: t.half.texture, passes: s.far.length, texel: [1 / t.far.width, 1 / t.far.height] });
      this.run(this.far, t.far);
      u(this.mix, { image: t.bright.texture, nearImage: t.near.texture, farImage: t.far.texture, amounts: s.amounts, tint: s.tint });
      this.mix.blendSrc = s.additive ? THREE.OneFactor : THREE.OneMinusDstColorFactor;
      this.run(this.mix, null); // the canvas, with the viewport and scissor it was left with
    } finally { r.setRenderTarget(null); r.autoClear = autoClear; }
  }
}
