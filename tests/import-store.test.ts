// The list of 3D models imported into the track model (import-store.js): which polygons each became.
import { expect, test } from "bun:test";
import { addImport, importOfPart, importPartIndices, readImportStore, writeImportStore } from "../web/js/editor/import-store.js";

test("imported models are remembered by their polygons, and the file goes when none is left", () => {
  let store = readImportStore(null);
  expect(store.imports).toEqual([]);
  store = addImport(store, "course", "track.fbx", ["Imported_1_road", "Imported_1_grass"]);
  store = addImport(store, "course", "tree.obj", ["tree"]);
  expect(store.imports.map((e: any) => e.id)).toEqual([1, 2]);
  const again = readImportStore(writeImportStore(store));
  expect(again).toEqual(store);
  expect(importOfPart(again, "course", "Imported_1_grass")?.name).toBe("track.fbx");
  expect(importOfPart(again, "course", "polygon0")).toBeNull();
  expect(importOfPart(again, "other", "tree")).toBeNull();
  // Only the polygons still in the model (an emptied one has no triangles).
  const model = { objects: [{ name: "polygon0", triangles: 10 }, { name: "Imported_1_road", triangles: 2 }, { name: "Imported_1_grass", triangles: 0 }, { name: "tree", triangles: 8 }] };
  expect(importPartIndices(importOfPart(again, "course", "Imported_1_road"), model)).toEqual([1]);
  expect(importPartIndices(null, model)).toEqual([]);
  expect(writeImportStore({ version: 1, imports: [] })).toBeNull();
  expect(readImportStore(new TextEncoder().encode("not json")).imports).toEqual([]);
  expect(readImportStore(new TextEncoder().encode(JSON.stringify({ imports: [{ id: "x" }, { id: 3, model: "course", name: "a", parts: ["p"] }] }))).imports).toHaveLength(1);
});
