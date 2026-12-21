import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { SHORTCUT_GROUPS, filterShortcuts } from "../web/js/data/shortcuts.js";

const all = SHORTCUT_GROUPS.flatMap((g: any) => g.items.map((i: any) => ({ ...i, group: g.title })));
const listed = new Set(all.flatMap((i: any) => i.keys.split(" / ")));

test("every shortcut has keys, an action and a group", () => {
  expect(SHORTCUT_GROUPS.length).toBeGreaterThan(5);
  for (const item of all) {
    expect(item.keys.trim().length).toBeGreaterThan(0);
    expect(item.action.trim().length).toBeGreaterThan(2);
  }
});

test("every shortcut shown in the menus is in the list", () => {
  const menus = readFileSync(new URL("../web/src/app/TitleBar.tsx", import.meta.url), "utf8");
  const shown = [...menus.matchAll(/<MenubarShortcut>([^<]+)<\/MenubarShortcut>/g)].map((m) => m[1].trim());
  expect(shown.length).toBeGreaterThan(10);
  for (const keys of shown) expect(listed.has(keys) ? keys : `missing: ${keys}`).toBe(keys);
});

test("the keys the editor handles are in the list", () => {
  for (const keys of ["Ctrl+Z", "Ctrl+Y", "Ctrl+Shift+Z", "Ctrl+S", "Ctrl+Shift+S", "Ctrl+O", "Ctrl+N", "Ctrl+D", "Ctrl+X", "Ctrl+C", "Ctrl+V", "Ctrl+A", "Ctrl+,", "Ctrl+/", "F1",
    "Ctrl+PageUp", "Ctrl+PageDown", "Delete", "Backspace", "Esc", "W", "E", "R", "G", "F", "Home", "T", "A", "Q", "K", "Space", "Enter", "Double-click"]) {
    expect(listed.has(keys) ? keys : `missing: ${keys}`).toBe(keys);
  }
});

test("the search finds shortcuts by key, action or group", () => {
  expect(filterShortcuts("").length).toBe(SHORTCUT_GROUPS.length);
  const undo = filterShortcuts("undo").flatMap((g: any) => g.items);
  expect(undo.some((i: any) => i.keys === "Ctrl+Z")).toBe(true);
  const map = filterShortcuts("2d map");
  expect(map.find((g: any) => g.title === "2D map")?.items.some((i: any) => i.keys === "Q / E")).toBe(true);
  expect(map.flatMap((g: any) => g.items).every((i: any) => `${i.keys} ${i.action}`.toLowerCase().includes("2d map") || map.some((g: any) => g.title === "2D map" && g.items.includes(i)))).toBe(true);
  expect(filterShortcuts("double-click off the road").flatMap((g: any) => g.items).length).toBe(1);
  expect(filterShortcuts("zzzz nothing")).toEqual([]);
});
