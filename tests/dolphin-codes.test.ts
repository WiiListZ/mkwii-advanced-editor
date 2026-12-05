import { expect, test } from "bun:test";
import { withCheatsOn, withGeckoCode } from "../src/dolphin.ts";

const mine = ["$NoSSL", "c0000000 0000001d", "3c004e80 60000020"];

test("a Gecko code is added and enabled, the others kept", () => {
  const before = ["[Gecko]", ...mine, "[Gecko_Enabled]", "$NoSSL", ""].join("\r\n");
  const after = withGeckoCode(before, "Laps", ["C25336A4 00000001", "4E800020 00000000"]).split("\r\n");
  expect(after).toEqual(["[Gecko]", ...mine, "$Laps", "C25336A4 00000001", "4E800020 00000000", "[Gecko_Enabled]", "$NoSSL", "$Laps", ""]);
  // Put again: one copy, with the new lines.
  const again = withGeckoCode(after.join("\r\n"), "Laps", ["C25336A4 00000001", "38600003 00000000"]).split("\r\n");
  expect(again.filter((l) => l === "$Laps").length).toBe(2);
  expect(again).toContain("38600003 00000000");
  expect(again).not.toContain("4E800020 00000000");
  expect(again.slice(0, 4)).toEqual(["[Gecko]", ...mine]);
  // A file without codes gets both sections.
  expect(withGeckoCode("", "Laps", ["X"]).split("\r\n")).toEqual(["[Gecko]", "$Laps", "X", "[Gecko_Enabled]", "$Laps", ""]);
});

test("cheats are turned on in Dolphin's settings", () => {
  expect(withCheatsOn("[Core]\r\nEnableCheats = False\r\nCPUCore = 1").text).toBe("[Core]\r\nEnableCheats = True\r\nCPUCore = 1");
  expect(withCheatsOn("[Core]\r\nEnableCheats = True").changed).toBe(false);
  expect(withCheatsOn("[General]\r\nX = 1").text).toContain("[Core]\r\nEnableCheats = True");
  expect(withCheatsOn("[Core]\r\nCPUCore = 1\r\n[General]").text).toBe("[Core]\r\nEnableCheats = True\r\nCPUCore = 1\r\n[General]");
});
