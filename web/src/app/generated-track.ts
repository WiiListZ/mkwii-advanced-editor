import { toast } from "sonner";
import { api } from "../../js/api.js";
import { generateTrack, generatedTrackIssues } from "../../js/editor/trackgen.js";
import { buildKCL } from "../../js/formats/kcl.js";
import { buildKMP } from "../../js/formats/kmp.js";
import { buildU8, findFile, newSzsTree, parseU8, setFile, setFilePath } from "../../js/formats/u8.js";
import { OBJECT_FILES } from "../../js/data/object-files.js";
import { dialogs } from "./dialogs-store";

// What the generator may ask while it builds: the busy screen steps aside for the question, and the
// game folder can be chosen there (it returns the tracks folder, or "" when none was chosen).
export type GeneratorHelp = { pause: () => void; resume: () => void; chooseTracksFolder: () => Promise<string> };

// Build a complete track without replacing any open document. The cup creator uses the same
// archive as the 3D editor, including real models, sky, minimap, collision and race data.
// The models of the scenery are copied from the game's tracks. Without them the scenery is left out:
// an object whose model is missing would not show, and could stop the track from loading.
async function addSceneryFiles(out: any, tree: any, coursesFolder: string, progress?: (text: string) => void) {
  if (!out.sceneryFiles?.length) return;
  progress?.("Copying the scenery from the game's tracks…");
  const sources = new Map<string, any>();
  const missing = new Set<number>();
  for (const { file, track, id } of out.sceneryFiles) {
    try {
      if (!coursesFolder) throw new Error("no game folder");
      const path = `${coursesFolder}\\${track}`;
      if (!sources.has(track)) sources.set(track, parseU8(await api.decodeArchiveBytes((await api.readPath(path)).data, path)));
      const node = findFile(sources.get(track), `${file}.brres`);
      if (!node) throw new Error(`${file} not in ${track}`);
      setFile(tree, `${file}.brres`, node.data);
    } catch { missing.add(id); }
  }
  if (!missing.size) return;
  out.kmp.GOBJ = out.kmp.GOBJ.filter((object: any) => !missing.has(object.objectId));
  toast.warning("Some scenery was left out", { description: "Its models come from the game's tracks: choose the game folder in the settings to have them." });
}

// The files the game loads from the track for its objects (itembox.brres for the item boxes…), copied
// from the game's tracks: every track archive has its own copy, and the game does not look elsewhere.
// Without them the game stops on an error when it loads the object, and then shows nothing.
// Returns the tracks folder: the one given, or the one chosen when the person was asked for it.
// skip: objects whose files come another way (the scenery's, from its own track). warn: a message
// when files are still missing at the end.
export async function addObjectFiles(out: any, tree: any, coursesFolder: string, progress?: (text: string) => void, help?: GeneratorHelp,
  { skip = new Set<number>(), warn = true }: { skip?: Set<number>; warn?: boolean } = {}): Promise<string> {
  const needed = () => [...new Set<string>(out.kmp.GOBJ.filter((o: any) => !skip.has(o.objectId)).flatMap((o: any) => OBJECT_FILES[o.objectId] || []))].filter((path) => !findFile(tree, path));
  if (!needed().length) return coursesFolder;
  progress?.("Copying the objects' files from the game's tracks…");
  await copyObjectFiles(tree, coursesFolder, needed);
  let left = needed();
  if (!left.length) return coursesFolder;
  // A track saved without them stops the game when it loads: the person chooses what to do.
  if (help) {
    help.pause();
    const names = left.slice(0, 3).join(", ") + (left.length > 3 ? "…" : "");
    const answer = await dialogs.choose({
      title: "The track needs files from the game",
      description: `Mario Kart Wii loads ${names} (the item boxes and other objects of the track) from the track itself. They are copied from the game's own tracks, ${coursesFolder ? "and they were not found in the game folder" : "and the game folder is not set"}, so the track would be built without them: the game can crash when it loads it. Choose the game folder to copy them, or build the track without these objects. Cancel builds it as it is.`,
      confirmLabel: "Choose the game folder…", otherLabel: "Leave these objects out",
    });
    help.resume();
    if (answer === "confirm") {
      const folder = await help.chooseTracksFolder();
      if (folder) { coursesFolder = folder; progress?.("Copying the objects' files from the game's tracks…"); await copyObjectFiles(tree, folder, needed); }
      left = needed();
      if (!left.length) { toast.success("The objects' files were copied from the game's tracks"); return coursesFolder; }
    } else if (answer === "other") {
      const gone = new Set(left.map((f) => f.toLowerCase()));
      const before = out.kmp.GOBJ.length;
      out.kmp.GOBJ = out.kmp.GOBJ.filter((o: any) => !(OBJECT_FILES[o.objectId] || []).some((f: string) => gone.has(f.toLowerCase())));
      toast.message(`${before - out.kmp.GOBJ.length} object${before - out.kmp.GOBJ.length === 1 ? " was" : "s were"} left out`, { description: "Choose the game folder in Settings › Game files and build the track again to have them." });
      return coursesFolder;
    }
  }
  if (warn) toast.warning(`The track needs ${left.slice(0, 3).join(", ")}${left.length > 3 ? "…" : ""}`, {
    description: "The game loads these files of its objects (the item boxes…) from the track, and they come from the game's own tracks: choose the game folder in Settings › Game files and build the track again, or add them with File › SZS contents.",
    duration: 12000,
  });
  return coursesFolder;
}

async function copyObjectFiles(tree: any, coursesFolder: string, needed: () => string[]) {
  if (coursesFolder) {
    // Luigi Circuit first (it has the item boxes), then the other tracks of the folder.
    const listed: string[] = await api.listDir(coursesFolder, ["szs"]).catch(() => []);
    const names = [...new Set(["beginner_course.szs", ...listed.filter((f) => !/_d\.szs$/i.test(f))])];
    for (const name of names) {
      const want = needed();
      if (!want.length) break;
      try {
        const path = `${coursesFolder}\\${name}`;
        if (!(await api.exists(path))) continue;
        const source = parseU8(await api.decodeArchiveBytes((await api.readPath(path)).data, path));
        for (const file of want) {
          const node = findFile(source, file);
          if (node) setFilePath(tree, file, node.data);
        }
      } catch { /* an archive that cannot be read: the next one */ }
    }
  }
}

export async function generateTrackArchive(points: any, params: any, base: any = null, progress?: (text: string) => void, coursesFolder = "", help?: GeneratorHelp) {
  const out = generateTrack(points, params);
  const issues = generatedTrackIssues(out);
  if (issues.length) throw new Error(issues.map((i: any) => i.message).join("\n"));
  const kclBytes = buildKCL(out.verts, out.flags);
  const tree = base ? parseU8(buildU8(base)) : newSzsTree();
  const missing = ["course_model.brres", "vrcorn_model.brres", "map_model.brres"].filter((name) => !findFile(tree, name));
  if (missing.length) {
    progress?.("Building the track model, sky and minimap…");
    const models = parseU8(await api.generatedTrackModels(out.model));
    for (const name of missing) {
      const file = findFile(models, name);
      if (!file) throw new Error(`The generated track is missing ${name}`);
      setFile(tree, name, file.data);
    }
  }
  // The item boxes' files first: when they are missing the game folder can be chosen, and the scenery
  // is then copied from it too. Then what the scenery itself needs besides its models (effects).
  const scenery = new Set<number>((out.sceneryFiles || []).map((s: any) => s.id));
  const folder = await addObjectFiles(out, tree, coursesFolder, progress, help, { skip: scenery, warn: false });
  await addSceneryFiles(out, tree, folder, progress);
  await addObjectFiles(out, tree, folder, progress);
  setFile(tree, "course.kmp", buildKMP(out.kmp));
  setFile(tree, "course.kcl", kclBytes);
  return { out, tree, kclBytes };
}
