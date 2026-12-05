// Finding and starting the Dolphin emulator, and the paths of its data.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export function dolphinDataFolders(env: NodeJS.ProcessEnv = process.env) {
  const home = env.USERPROFILE || env.HOME || "";
  return [env.APPDATA && join(env.APPDATA, "Dolphin Emulator"), home && join(home, "Documents", "Dolphin Emulator")].filter(Boolean) as string[];
}

// The folders in Dolphin's own settings often hold the emulator itself.
function foldersInSettings(data: string) {
  const ini = join(data, "Config", "Dolphin.ini");
  if (!existsSync(ini)) return [];
  const folders: string[] = [];
  for (const line of readFileSync(ini, "utf8").split(/\r?\n/)) {
    const value = /^\s*(?:ISOPath\d+|DefaultISO)\s*=\s*(.+?)\s*$/.exec(line)?.[1];
    if (!value) continue;
    folders.push(/\.[a-z0-9]{2,5}$/i.test(value) ? dirname(value) : value);
  }
  return folders;
}

export function findDolphin(chosen = "", env: NodeJS.ProcessEnv = process.env) {
  if (chosen && existsSync(chosen)) return resolve(chosen);
  const programs = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(Boolean) as string[];
  const candidates = [
    ...dolphinDataFolders(env).flatMap(foldersInSettings).map((folder) => join(folder, "Dolphin.exe")),
    ...programs.flatMap((folder) => [join(folder, "Dolphin-x64", "Dolphin.exe"), join(folder, "Dolphin", "Dolphin.exe")]),
  ];
  const found = candidates.find((path) => existsSync(path));
  return found ? resolve(found) : "";
}

// A game chosen by hand first; otherwise the extracted game beside the editor's `files` folder.
// Dolphin reads the files of a folder started through its sys/main.dol, so saved edits show.
export function findGame(workspace = "", chosen = "") {
  if (chosen && existsSync(chosen)) return resolve(chosen);
  if (!workspace) return "";
  const dol = join(workspace, "..", "sys", "main.dol");
  return existsSync(dol) ? resolve(dol) : "";
}

// Batch mode: only the game's window, without Dolphin's own with its game list. Dolphin closes with the game.
export function dolphinCommand(exe: string, game: string) {
  return [exe, "-b", "-e", game];
}

export function launchDolphin(exe: string, game: string) {
  // Started from its own folder, with nothing tying it to the editor: it stays open after it closes.
  const child = Bun.spawn(dolphinCommand(exe, game), { cwd: dirname(exe), stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  child.unref();
}

// ---- Gecko codes in Dolphin's settings --------------------------------------------------------
// The game ID (RMCP01…) of the extracted game beside the workspace's `files` folder.
export function gameIdOf(workspace = "") {
  const boot = workspace && join(workspace, "..", "sys", "boot.bin");
  if (!boot || !existsSync(boot)) return "";
  const id = readFileSync(boot).subarray(0, 6).toString("latin1");
  return /^[A-Z0-9]{6}$/.test(id) ? id : "";
}

// Dolphin's data folder in use: the one with its settings.
export function dolphinDataFolder(env: NodeJS.ProcessEnv = process.env) {
  const folders = dolphinDataFolders(env);
  return folders.find((folder) => existsSync(join(folder, "Config", "Dolphin.ini"))) || folders.find((folder) => existsSync(folder)) || "";
}

type IniLines = string[];
const sectionRange = (lines: IniLines, name: string) => {
  const start = lines.findIndex((line) => line.trim().toLowerCase() === `[${name.toLowerCase()}]`);
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && !/^\s*\[.*\]\s*$/.test(lines[end])) end++;
  return { start, end };
};

// A game's settings with a Gecko code added (or put again, the same name replaced) and enabled.
export function withGeckoCode(text: string, name: string, codeLines: string[]) {
  const lines = text ? text.split(/\r?\n/) : [];
  while (lines.length && lines.at(-1) === "") lines.pop();
  let gecko = sectionRange(lines, "Gecko");
  if (!gecko) { lines.push("[Gecko]"); gecko = { start: lines.length - 1, end: lines.length }; }
  // The code's own block: its "$name" line, the codes under it, up to the next code or section.
  const header = `$${name}`;
  let at = lines.findIndex((line, i) => i > gecko!.start && i < gecko!.end && line.trim() === header);
  if (at >= 0) {
    let end = at + 1;
    while (end < gecko.end && !/^\s*[$[]/.test(lines[end])) end++;
    lines.splice(at, end - at);
    gecko = sectionRange(lines, "Gecko")!;
  }
  lines.splice(gecko.end, 0, header, ...codeLines);
  let enabled = sectionRange(lines, "Gecko_Enabled");
  if (!enabled) { lines.push("[Gecko_Enabled]"); enabled = { start: lines.length - 1, end: lines.length }; }
  if (!lines.slice(enabled.start + 1, enabled.end).some((line) => line.trim() === header)) lines.splice(enabled.end, 0, header);
  return lines.join("\r\n") + "\r\n";
}

// Dolphin's settings with cheats (Gecko codes) on: [Core] EnableCheats = True.
export function withCheatsOn(text: string) {
  const lines = text ? text.split(/\r?\n/) : [];
  const core = sectionRange(lines, "Core");
  if (!core) return { text: [...lines, "[Core]", "EnableCheats = True"].join("\r\n") + "\r\n", changed: true };
  const at = lines.findIndex((line, i) => i > core.start && i < core.end && /^\s*EnableCheats\s*=/.test(line));
  if (at >= 0 && /=\s*True\s*$/i.test(lines[at])) return { text, changed: false };
  if (at >= 0) lines[at] = "EnableCheats = True"; else lines.splice(core.start + 1, 0, "EnableCheats = True");
  return { text: lines.join("\r\n"), changed: true };
}

export function geckoCodeState(folder: string, gameId: string, name: string) {
  const ini = join(folder, "GameSettings", `${gameId}.ini`), config = join(folder, "Config", "Dolphin.ini");
  const text = existsSync(ini) ? readFileSync(ini, "utf8") : "";
  const lines = text.split(/\r?\n/), header = `$${name}`;
  const enabled = sectionRange(lines, "Gecko_Enabled");
  const on = enabled ? lines.slice(enabled.start + 1, enabled.end).map((line) => line.trim()).filter((line) => line.startsWith("$")) : [];
  return {
    installed: lines.some((line) => line.trim() === header) && on.includes(header),
    // The game's other codes ticked in Dolphin: they run too once cheats are on.
    otherEnabled: on.filter((line) => line !== header).map((line) => line.slice(1)),
    cheats: existsSync(config) && /^\s*EnableCheats\s*=\s*True\s*$/im.test(readFileSync(config, "utf8")),
    ini,
  };
}
