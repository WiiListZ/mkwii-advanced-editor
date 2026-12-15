// The drive preview: a made-up drive along a track's enemy route (previewGhost), and the plain kart
// shown when the game's vehicles are not there.
import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { buildGhostDrive, ghostCamera, ghostPoseAt, PREVIEW_SPEED, previewGhost, roadWidthAt } from "../web/js/editor/ghost-drive.js";
import { COUNTDOWN_FRAMES, inputFrames, inputsAtFrame } from "../web/js/formats/rkg.js";
import { SIMPLE_KART_SIZE, simpleKart } from "../web/js/editor/simple-kart.js";

const RADIUS = 6000;
const circleTrack = (laps = 3) => {
  // Clockwise seen from above (+Y), as the game's routes go round most tracks.
  const points = Array.from({ length: 48 }, (_, i) => {
    const a = -i / 48 * Math.PI * 2;
    return { pos: [Math.cos(a) * RADIUS, 0, Math.sin(a) * RADIUS], width: 12 };
  });
  return { ENPT: [{ points, next: [0] }], KTPT: [{ pos: points[0].pos }], STGI: [{ laps }] };
};

describe("drive preview", () => {
  test("drives the track's laps at the preview speed, with the stick following the bend", () => {
    const kmp = circleTrack(3), ghost = previewGhost(kmp);
    const total = inputFrames(ghost.inputs.face);
    expect(ghost.preview).toBe(true);
    expect(ghost.laps).toBe(3);
    expect(inputFrames(ghost.inputs.direction)).toBe(total);
    for (const entry of [...ghost.inputs.face, ...ghost.inputs.direction]) expect(entry.frames).toBeLessThanOrEqual(255);
    const drive = buildGhostDrive(ghost, kmp, null);
    const lap = drive.route.length;
    // About the preview speed: three laps take three times the route at 80 units a frame.
    expect((total - COUNTDOWN_FRAMES) * PREVIEW_SPEED / (3 * lap)).toBeGreaterThan(.98);
    expect((total - COUNTDOWN_FRAMES) * PREVIEW_SPEED / (3 * lap)).toBeLessThan(1.05);
    expect(drive.distance[total - 1]).toBeCloseTo(3 * lap, 0);
    // Accelerating all the way, and steering the same way all around a circle, never at the countdown.
    const middle = inputsAtFrame(ghost.inputs, COUNTDOWN_FRAMES + 300);
    expect(middle.accelerate).toBe(true);
    expect(Math.abs(middle.stickX)).toBeGreaterThan(0);
    expect(inputsAtFrame(ghost.inputs, 10).stickX).toBe(0);
    const sides = new Set<number>();
    for (let f = COUNTDOWN_FRAMES + 120; f < total; f += 97) { const x = inputsAtFrame(ghost.inputs, f).stickX; if (x) sides.add(Math.sign(x)); }
    expect(sides.size).toBe(1);
    // The kart stays on the route's circle.
    for (let f = COUNTDOWN_FRAMES; f < total; f += 211) {
      const [x, , z] = ghostPoseAt(drive, f).position;
      expect(Math.abs(Math.hypot(x, z) - RADIUS)).toBeLessThan(800);
    }
    expect(roadWidthAt(drive, 500)).toBeNull(); // no collision to measure it on
  });

  test("uses the track's own lap count and needs an enemy route", () => {
    expect(previewGhost(circleTrack(5)).laps).toBe(5);
    expect(previewGhost({ ...circleTrack(), STGI: [] }).laps).toBe(3);
    expect(() => previewGhost({ ENPT: [], KTPT: [], STGI: [] })).toThrow(/enemy route/);
  });

  test("the driver's view looks ahead from the kart's height", () => {
    const pose = { position: [0, 1000, 0], forward: [0, 1], focusY: 1000 };
    const view = ghostCamera(pose, "driver");
    expect(view.position[1] - 1000).toBeGreaterThan(80);
    expect(view.position[1] - 1000).toBeLessThan(250);
    expect(view.target[2]).toBeGreaterThan(view.position[2]);
  });

  test("the plain kart has the size of the game's karts, front towards +Z, on the ground", () => {
    const size = new THREE.Box3().setFromObject(simpleKart()), extent = size.getSize(new THREE.Vector3());
    expect(Math.abs(extent.x - SIMPLE_KART_SIZE.width)).toBeLessThan(SIMPLE_KART_SIZE.width * .15);
    expect(Math.abs(extent.z - SIMPLE_KART_SIZE.length)).toBeLessThan(SIMPLE_KART_SIZE.length * .15);
    expect(Math.abs(extent.y - SIMPLE_KART_SIZE.height)).toBeLessThan(SIMPLE_KART_SIZE.height * .15);
    expect(size.min.y).toBeGreaterThanOrEqual(-1);
    expect(size.min.y).toBeLessThan(5);
  });
});
