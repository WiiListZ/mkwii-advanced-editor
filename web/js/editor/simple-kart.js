// A plain kart with a driver, made here from boxes, cylinders and spheres, at the size of the game's
// medium karts: shown in the ghost and drive previews when the game's own vehicles are not there (no
// game folder). Its front is +Z and it stands on y = 0, as the game's vehicle models do.
import * as THREE from 'three';

export const SIMPLE_KART_SIZE = { width: 150, length: 240, height: 185 };

export function simpleKart() {
  const kart = new THREE.Group();
  kart.name = 'simple-kart';
  const material = (color) => new THREE.MeshLambertMaterial({ color });
  const body = material(0xd9503f), dark = material(0x24282e), metal = material(0x9aa3ad), suit = material(0x3d6fd1), skin = material(0xe8b98a), helmet = material(0xf2f2f2);
  const add = (geometry, mat, [x, y, z], rotation = null) => {
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.position.set(x, y, z);
    if (rotation) mesh.rotation.set(...rotation);
    kart.add(mesh);
    return mesh;
  };
  // The frame, a nose and a bumper at each end.
  add(new THREE.BoxGeometry(96, 26, 200), body, [0, 32, 0]);
  add(new THREE.BoxGeometry(84, 22, 60), body, [0, 50, 72], [-.25, 0, 0]);
  add(new THREE.BoxGeometry(118, 14, 16), dark, [0, 26, 112]);
  add(new THREE.BoxGeometry(124, 16, 16), dark, [0, 30, -108]);
  // The wheels: bigger at the back.
  const wheel = (radius, width) => new THREE.CylinderGeometry(radius, radius, width, 18).rotateZ(Math.PI / 2);
  for (const side of [-1, 1]) {
    add(wheel(24, 20), dark, [side * 60, 24, 72]);
    add(wheel(30, 26), dark, [side * 62, 30, -70]);
    add(wheel(10, 22), metal, [side * 60, 24, 72]);
    add(wheel(12, 28), metal, [side * 62, 30, -70]);
  }
  // The seat, the steering wheel and an engine behind.
  add(new THREE.BoxGeometry(64, 14, 56), dark, [0, 52, -30]);
  add(new THREE.BoxGeometry(64, 60, 14), dark, [0, 82, -60], [-.15, 0, 0]);
  add(new THREE.TorusGeometry(18, 3.5, 8, 20), dark, [0, 86, 30], [-.9, 0, 0]);
  add(new THREE.CylinderGeometry(3, 3, 40, 8), metal, [0, 72, 40], [-.9, 0, 0]);
  add(new THREE.BoxGeometry(70, 34, 36), metal, [0, 60, -92]);
  // The driver: legs to the pedals, a body, arms to the wheel, a head with a helmet.
  for (const side of [-1, 1]) {
    add(new THREE.CylinderGeometry(9, 9, 70, 10), suit, [side * 15, 64, 10], [Math.PI / 2 - .25, 0, 0]);
    add(new THREE.CylinderGeometry(7, 7, 56, 10), suit, [side * 22, 98, 8], [Math.PI / 2 - .7, 0, side * .3]);
  }
  add(new THREE.CylinderGeometry(22, 26, 62, 14), suit, [0, 98, -34], [-.15, 0, 0]);
  add(new THREE.SphereGeometry(22, 16, 12), skin, [0, 144, -36]);
  add(new THREE.SphereGeometry(25, 16, 12, 0, Math.PI * 2, 0, Math.PI * .55), helmet, [0, 147, -38]);
  kart.userData.simple = true;
  return kart;
}
