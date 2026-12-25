// BRRES geometry operations through ABMatt, invoked as a separate program.
// The Windows build includes its CLI distribution under the upstream GPL license.
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import { attachCHR0, type ImportedAnimation } from "./chr0-import.ts";
import { attachMaterialAnimations, type MaterialAnimation } from "./material-animations.ts";
import { mergeWeightedModel } from "./weighted-model.ts";
import type { ImportedShape, ShapeController } from "./weighted-model.ts";
import { attachSHP0 } from "./shp0-import.ts";
import { changeBRRESResources } from "./brres-resources.ts";
// @ts-ignore Shared JavaScript animation tools.
import { joinedMotion } from "../web/js/formats/anim-merge.js";
import { separateNames, upgradeBRRES } from "../web/js/formats/brres-version.js";
// @ts-ignore Shared with the editor.
import { readModel, writeModel } from "../web/js/formats/mdl0-merge.js";
import { hasBRRESModelAnimations, needsBRRESPaletteConversion, normalizeBRRESPalettes, preserveBRRESPatterns, preserveExistingBRRESTextures, staticBRRESModelSource, transplantBRRESTextures } from "./brres-palettes.ts";
import { solidTexturePNG } from "./solid-texture.ts";
import { preserveImportedImageAlpha } from "./imported-textures.ts";
import { normalizeOBJFaces, vertexColoredOBJToDAE } from "./obj-geometry.ts";
// @ts-ignore Shared JavaScript BRRES reader.
import { parseBRRES, polygonPieces, removeBRRESTriangles } from "../web/js/formats/brres.js";
// @ts-ignore Shared JavaScript model reader.
import { invert34, vertexMatrix } from "../web/js/formats/model-pose.js";

export const abmattPath = () => {
  const candidates = [process.env.MKWII_ABMATT, join(homedir(), "Documents", "abmatt", "bin", "abmatt.exe"), Bun.which("abmatt")].filter(Boolean) as string[];
  return candidates.find(existsSync) || null;
};

// What the conversion tools read: the game's versions of every resource, and no palettes.
async function paletteInput(source: Uint8Array) {
  const data = separateNames(upgradeBRRES(source));
  if (!needsBRRESPaletteConversion(data)) return data;
  const dir = await mkdtemp(join(tmpdir(), "mkwii-palettes-"));
  try { return await normalizeBRRESPalettes(data, dir); }
  finally {
    if (!resolve(dir).startsWith(resolve(tmpdir()) + sep)) throw new Error("Unsafe palette temporary directory");
    await rm(dir, { recursive: true, force: true });
  }
}

const MODEL_EXTENSIONS = new Set([".obj", ".fbx", ".gltf", ".glb", ".dae", ".stl", ".ply", ".blend"]);

// Every Blender found, preferred first: MKWII_BLENDER, PATH, then installed versions newest first.
async function blenderPaths() {
  const candidates = [process.env.MKWII_BLENDER, Bun.which("blender")].filter(Boolean) as string[];
  if (process.platform === "win32") {
    for (const root of [process.env.ProgramW6432, process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter(Boolean) as string[]) {
      const folder = join(root, "Blender Foundation");
      const versions = await readdir(folder).catch(() => []);
      versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const version of versions) candidates.push(join(folder, version, "blender.exe"));
    }
  }
  const seen = new Set<string>();
  return candidates.filter((path) => {
    const key = resolve(path).toLowerCase();
    if (seen.has(key) || !existsSync(path)) return false;
    seen.add(key);
    return true;
  });
}

async function blenderPath() {
  return (await blenderPaths())[0] || null;
}

// Runs BLENDER_IMPORT_SCRIPT. A model that needs COLLADA (removed in Blender 5) is retried
// with the next installed Blender. Lines starting with MKWII_WARNING are returned as warnings.
async function runBlenderScript(dir: string, args: string[]) {
  const script = join(dir, "convert.py");
  await writeFile(script, BLENDER_IMPORT_SCRIPT);
  for (const blender of await blenderPaths()) {
    const child = Bun.spawn([blender, "--background", "--factory-startup", "--python", script, "--", ...args], {
      cwd: dir, stdout: "pipe", stderr: "pipe", windowsHide: true,
    });
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    if (stdout.includes("MKWII_NEEDS_COLLADA")) continue;
    const warnings = [...stdout.matchAll(/^MKWII_WARNING (.+)$/gm)].map((match) => match[1].trim());
    return { code, log: (stdout + "\n" + stderr).trim(), warnings };
  }
  throw new Error("This model needs COLLADA support (DAE files, rigged or animated models, standalone BRRES conversion), which Blender 5 removed. Install Blender 4.5 LTS next to your current Blender (the editor finds it automatically) or set MKWII_BLENDER to its blender.exe.");
}

const BLENDER_IMPORT_SCRIPT = `import bpy, json, math, os, sys, traceback
from mathutils import Matrix, Vector
args = sys.argv[sys.argv.index('--') + 1:]
source, target, placement, unique_prefix = args[:4]
choice = args[4] if len(args) > 4 else ''
# '*' converts every animation of the armature: the default one as usual, the others as extra CHR0s.
import_all = choice == '*'
if import_all:
    choice = ''
extension = os.path.splitext(source)[1].lower()
TRANSFORM_PATHS = ('location', 'rotation_euler', 'rotation_quaternion', 'scale')

# Blender 5 removed COLLADA. DAE files, rigged or animated models and standalone conversion
# need it: the editor then retries with an older Blender installation.
def need_collada():
    try:
        bpy.ops.wm.collada_export.get_rna_type()
    except Exception:
        print('MKWII_NEEDS_COLLADA')
        sys.exit(3)

# Blender 4.4+ "slotted" actions: one action (one glTF animation) holds a slot per object,
# so the curves and the assignment must use the object's own slot.
def slot_for(obj, action, hint=None):
    slots = getattr(action, 'slots', None)
    if not slots:
        return None
    if hint is not None:
        return hint
    ad = obj.animation_data
    if ad is not None and ad.action == action and getattr(ad, 'action_slot', None) is not None:
        return ad.action_slot
    for slot in slots:
        try:
            if obj in slot.users():
                return slot
        except Exception:
            pass
    for slot in slots:
        if getattr(slot, 'identifier', '') == 'OB' + obj.name:
            return slot
    return slots[0] if len(slots) == 1 else None

def action_fcurves(action, obj=None, slot=None):
    layers = getattr(action, 'layers', None)
    if layers is not None and len(layers):
        slot = slot_for(obj, action, slot) if obj is not None else slot
        curves = []
        for layer in layers:
            for strip in layer.strips:
                try:
                    bag = strip.channelbag(slot) if slot is not None else None
                except Exception:
                    bag = None
                if bag is not None:
                    curves += list(bag.fcurves)
        return curves
    try:
        return list(action.fcurves)
    except Exception:
        return []

def assign(obj, action, slot):
    ad = obj.animation_data or obj.animation_data_create()
    ad.action = action
    if action is not None and slot is not None and hasattr(ad, 'action_slot'):
        try:
            ad.action_slot = slot
        except Exception:
            pass

def useful(obj, action, slot=None):
    curves = action_fcurves(action, obj, slot)
    if getattr(obj, 'type', None) == 'ARMATURE':
        return any(c.data_path.startswith('pose.bones[') for c in curves)
    if getattr(obj, 'type', None) in ('MESH', 'EMPTY'):
        return any(c.data_path.split('.')[0] in TRANSFORM_PATHS for c in curves)
    if hasattr(obj, 'key_blocks'):
        return any(c.data_path.startswith('key_blocks[') and c.data_path.endswith('.value') for c in curves)
    if hasattr(obj, 'nodes') or hasattr(obj, 'diffuse_color'):
        return any('default_value' in c.data_path or 'diffuse_color' in c.data_path for c in curves)
    return False

# glTF animation names per node, read from the file itself: Blender names the imported
# actions per object, so the shared animation name ("Walk") would otherwise be lost.
def gltf_animations():
    try:
        with open(source, 'rb') as handle:
            data = handle.read()
        if data[:4] == b'glTF':
            import struct
            length = struct.unpack_from('<I', data, 12)[0]
            doc = json.loads(data[20:20 + length].decode('utf-8'))
        else:
            doc = json.loads(data.decode('utf-8'))
        nodes = doc.get('nodes', [])
        name = lambda i: nodes[i].get('name', 'node_%d' % i)
        parent = {}
        for i, node in enumerate(nodes):
            for child in node.get('children', []):
                parent[child] = i
        # Joints belong to their armature: Blender names it after the node above the skeleton root.
        owner = {}
        for skin in doc.get('skins', []):
            joints = skin.get('joints', [])
            if not joints:
                continue
            root = skin.get('skeleton')
            if root is None:
                root = next((j for j in joints if parent.get(j) not in joints), joints[0])
            armature = name(parent[root]) if root in parent and parent[root] not in joints else name(root)
            for j in joints:
                owner[j] = armature
        out = []
        for i, anim in enumerate(doc.get('animations', [])):
            targets = set()
            for channel in anim.get('channels', []):
                node = channel.get('target', {}).get('node')
                if node is not None and node < len(nodes):
                    targets.add(owner.get(node, name(node)))
            out.append((anim.get('name') or 'Animation_%d' % i, targets))
        return out
    except Exception:
        return []
GLTF_ANIMATIONS = gltf_animations() if extension in ('.gltf', '.glb') else []

def gltf_names_for(obj):
    return [name for name, targets in GLTF_ANIMATIONS if obj.name in targets]

# Animations an object can play, as (name, action): glTF keeps one NLA track per animation,
# FBX names its takes "Object|Take"; anything else uses the action name.
def animations_of(obj):
    out, seen = [], set()
    ad = obj.animation_data
    if ad:
        tracks = [(track.name, strip.action, getattr(strip, 'action_slot', None)) for track in ad.nla_tracks for strip in track.strips[:1] if strip.action]
        names = {name for name, _, _ in tracks}
        gltf_names = gltf_names_for(obj)
        # Track names are the glTF animation names in Blender 4.4+; older versions name them per object.
        if gltf_names and len(gltf_names) == len(tracks) and not names <= set(gltf_names):
            tracks = [(gltf_names[i], action, slot) for i, (_, action, slot) in enumerate(tracks)]
        for name, action, slot in tracks:
            if name not in seen:
                seen.add(name)
                out.append((name, action, slot))
        # The active action is usually one of the tracks, under Blender's own name for it.
        if ad.action and not any(action == ad.action for _, action, _ in out):
            name = ad.action.name.split('|')[-1]
            if name not in seen:
                seen.add(name)
                out.append((name, ad.action, getattr(ad, 'action_slot', None)))
    for action in bpy.data.actions:
        name = action.name.split('|')[-1]
        if '|' in action.name and action.name.split('|')[0] == obj.name and name not in seen:
            seen.add(name)
            out.append((name, action, None))
    return [(name, action, slot_for(obj, action, slot)) for name, action, slot in out if useful(obj, action, slot)]

def ancestors(obj):
    obj = obj.parent
    while obj is not None:
        yield obj
        obj = obj.parent

def armature_of(mesh):
    return next((mod.object for mod in mesh.modifiers if mod.type == 'ARMATURE' and mod.object is not None), None)

# Keeps an object where it is in the world under another parent (or none).
def reparent(obj, parent):
    place = obj.matrix_world.copy()
    obj.parent = parent
    obj.parent_type = 'OBJECT'
    if parent is not None:
        obj.matrix_parent_inverse = parent.matrix_world.inverted()
    obj.matrix_world = place

# Collada and ABMatt do not agree on names such as 'Bone.001' or 'Arm.L': ABMatt then finds no bone and
# binds the whole mesh to the first one, without an error. Bones get names both can read.
def clean_bones():
    def all_curves(action):
        layers = getattr(action, 'layers', None)
        if layers is None or not len(layers):
            return list(getattr(action, 'fcurves', []))
        return [curve for layer in layers for strip in layer.strips for bag in strip.channelbags for curve in bag.fcurves]
    for data in {obj.data for obj in bpy.context.scene.objects if obj.type == 'ARMATURE'}:
        taken = {bone.name for bone in data.bones}
        renamed = {}
        for old in sorted(taken):
            new = ''.join(char if char.isascii() and (char.isalnum() or char == '_') else '_' for char in old)
            if new == old:
                continue
            while new in taken:
                new += '_'
            taken.add(new)
            renamed[old] = new
        if not renamed:
            continue
        for old, new in renamed.items():
            data.bones[old].name = new
        rigs = [obj for obj in bpy.context.scene.objects if obj.type == 'ARMATURE' and obj.data == data]
        # Blender follows the new names only in part (not in actions nobody is playing).
        for obj in bpy.context.scene.objects:
            if obj.parent in rigs and obj.parent_bone in renamed:
                obj.parent_bone = renamed[obj.parent_bone]
            if obj.type == 'MESH' and armature_of(obj) in rigs:
                for group in obj.vertex_groups:
                    if group.name in renamed:
                        group.name = renamed[group.name]
        for action in bpy.data.actions:
            for curve in all_curves(action):
                if curve.data_path.startswith('pose.bones["'):
                    old = curve.data_path[12:].split('"]')[0]
                    if old in renamed:
                        curve.data_path = 'pose.bones["' + renamed[old] + curve.data_path[12 + len(old):]
            # Without this, older versions go on playing the curves under the old names.
            action.update_tag()
    bpy.context.view_layer.update()

# The pose the file shows becomes the skeleton's own. Files often bind the mesh in another one (a quadruped
# upright, for one), which is what the game would draw without an animation.
def keep_pose():
    for rig in [obj for obj in bpy.context.scene.objects if obj.type == 'ARMATURE']:
        rest = Matrix.Identity(4)
        if all((bone.matrix_basis[row][col] - rest[row][col]) ** 2 < 1e-10 for bone in rig.pose.bones for row in range(4) for col in range(4)):
            continue
        skinned = [obj for obj in bpy.context.scene.objects if obj.type == 'MESH' and armature_of(obj) == rig]
        # A bone's rest has no scale, and a mesh with shape keys cannot be posed for good.
        if any(abs(value - 1) > 1e-3 for bone in rig.pose.bones for value in bone.matrix.to_scale()) or any(obj.data.shape_keys for obj in skinned):
            continue
        if any(not any(mod.type == 'ARMATURE' and mod.object == rig for mod in obj.modifiers) for obj in skinned):
            continue
        for obj in skinned:
            obj.data = obj.data.copy()
            obj.hide_viewport = False
            obj.hide_set(False)
            bpy.context.view_layer.objects.active = obj
            for name in [mod.name for mod in obj.modifiers if mod.type == 'ARMATURE' and mod.object == rig]:
                bpy.ops.object.modifier_apply(modifier=name)
        rig.hide_viewport = False
        rig.hide_set(False)
        bpy.context.view_layer.objects.active = rig
        bpy.ops.object.mode_set(mode='POSE')
        bpy.ops.pose.armature_apply(selected=False)
        bpy.ops.object.mode_set(mode='OBJECT')
        for obj in skinned:
            obj.modifiers.new('Armature', 'ARMATURE').object = rig
    bpy.context.view_layer.update()

# A mesh hung on a bone (horns on a head, a sword in a hand) becomes a mesh weighted to that bone,
# and every weighted mesh hangs directly on its armature: the only form the DAE keeps whole.
def attach_to_bones():
    scene_rigs = [obj for obj in bpy.context.scene.objects if obj.type == 'ARMATURE']
    if not scene_rigs:
        return
    before = [(rig, rig.data.pose_position) for rig in scene_rigs]
    for rig in scene_rigs:
        rig.data.pose_position = 'REST'
    bpy.context.view_layer.update()
    for obj in [item for item in bpy.context.scene.objects if item.type == 'MESH']:
        rig = armature_of(obj)
        if rig is None:
            link = next((item for item in [obj, *ancestors(obj)] if item.parent_type == 'BONE' and item.parent is not None and item.parent_bone), None)
            if link is None or link.parent.type != 'ARMATURE' or link.parent_bone not in link.parent.data.bones:
                continue
            rig, bone = link.parent, link.parent_bone
            obj.vertex_groups.clear()
            obj.vertex_groups.new(name=bone).add(list(range(len(obj.data.vertices))), 1.0, 'REPLACE')
            obj.modifiers.new('Armature', 'ARMATURE').object = rig
            obj.animation_data_clear()
        reparent(obj, rig)
    for rig, position in before:
        rig.data.pose_position = position
    bpy.context.view_layer.update()

# The exporter leaves out what hangs on an object it does not write: a model nested in empty nodes
# (as Sketchfab and FBX converters leave it) came out with no geometry at all.
def flatten():
    bpy.context.view_layer.update()
    kept = [obj for obj in bpy.context.scene.objects if obj.type in ('ARMATURE', 'MESH')]
    for obj in kept:
        if obj.parent is not None and not (obj.type == 'MESH' and armature_of(obj) == obj.parent):
            reparent(obj, None)
    for obj in list(bpy.context.scene.objects):
        if obj.type not in ('ARMATURE', 'MESH'):
            bpy.data.objects.remove(obj, do_unlink=True)
    bpy.context.view_layer.update()

# Far more triangles than the console can draw, and a mesh BRRES cannot index: a very detailed model is
# reduced to what a whole track could have, and large meshes are split in pieces.
MAX_TRIANGLES = 60000
MAX_MESH_TRIANGLES = 20000
def fit_geometry():
    import bmesh
    def triangles(obj):
        return sum(polygon.loop_total - 2 for polygon in obj.data.polygons)
    meshes = [obj for obj in bpy.context.scene.objects if obj.type == 'MESH' and len(obj.data.polygons)]
    def drop_loose():
        # Edges and points without a face draw nothing, and ABMatt cannot read them.
        for data in {obj.data for obj in meshes}:
            faced = {index for polygon in data.polygons for index in polygon.vertices}
            if len(faced) == len(data.vertices) and not any(edge.is_loose for edge in data.edges):
                continue
            mesh = bmesh.new()
            mesh.from_mesh(data)
            bmesh.ops.delete(mesh, geom=[edge for edge in mesh.edges if not edge.link_faces], context='EDGES')
            bmesh.ops.delete(mesh, geom=[vert for vert in mesh.verts if not vert.link_faces], context='VERTS')
            mesh.to_mesh(data)
            mesh.free()
    drop_loose()
    total = sum(triangles(obj) for obj in meshes)
    plain = [obj for obj in meshes if obj.data.shape_keys is None]
    # Small parts have nothing to spare and stay whole, unless there are too many of them.
    reducible = [obj for obj in plain if triangles(obj) > 1000]
    if total - sum(triangles(obj) for obj in reducible) > MAX_TRIANGLES / 2:
        reducible = plain
    fixed = total - sum(triangles(obj) for obj in reducible)
    if total > MAX_TRIANGLES and total > fixed:
        ratio = max(0.01, (MAX_TRIANGLES - fixed) / (total - fixed))
        for obj in reducible:
            obj.data = obj.data.copy()
            mesh = bmesh.new()
            mesh.from_mesh(obj.data)
            # Files store a point once per texture seam; left apart, the reduction would open the seams.
            size = max((max(v.co[i] for v in mesh.verts) - min(v.co[i] for v in mesh.verts)) for i in range(3))
            bmesh.ops.remove_doubles(mesh, verts=mesh.verts, dist=size * 1e-6)
            bmesh.ops.triangulate(mesh, faces=mesh.faces)
            mesh.to_mesh(obj.data)
            mesh.free()
            modifier = obj.modifiers.new('Reduce', 'DECIMATE')
            modifier.ratio = ratio
            # Applied, not copied from the evaluated object: that loses the bone weights.
            obj.hide_viewport = False
            obj.hide_set(False)
            bpy.context.view_layer.objects.active = obj
            bpy.ops.object.modifier_move_to_index(modifier=modifier.name, index=0)
            bpy.ops.object.modifier_apply(modifier=modifier.name)
        drop_loose()
        print('MKWII_WARNING The model had {:,} triangles, too many for the game: it was reduced to {:,}'.format(total, sum(triangles(obj) for obj in meshes)))
    for obj in plain:
        count = triangles(obj)
        if count <= MAX_MESH_TRIANGLES:
            continue
        pieces = math.ceil(count / MAX_MESH_TRIANGLES)
        source_mesh = obj.data
        share = math.ceil(len(source_mesh.polygons) / pieces)
        for piece in range(pieces):
            part = source_mesh.copy()
            mesh = bmesh.new()
            mesh.from_mesh(part)
            mesh.faces.ensure_lookup_table()
            bmesh.ops.delete(mesh, geom=[face for face in mesh.faces if face.index // share != piece], context='FACES')
            mesh.to_mesh(part)
            mesh.free()
            if not len(part.polygons):
                continue
            if piece == 0:
                obj.data = part
                continue
            copy = obj.copy()
            copy.data = part
            for collection in obj.users_collection:
                collection.objects.link(copy)
    # ABMatt joins the meshes of one material back together: past the limit they get a copy of it.
    # It does the same with meshes that have none (an STL), so those get a white one to copy.
    bare = [obj for obj in bpy.context.scene.objects if obj.type == 'MESH' and not any(obj.data.materials)]
    if sum(triangles(obj) for obj in bare) > MAX_MESH_TRIANGLES:
        white = bpy.data.materials.new('White')
        white.diffuse_color = (1, 1, 1, 1)
        for obj in bare:
            obj.data.materials.clear()
            obj.data.materials.append(white)
            for polygon in obj.data.polygons:
                polygon.material_index = 0
    used, current = {}, {}
    for obj in [item for item in bpy.context.scene.objects if item.type == 'MESH']:
        counts = {}
        for polygon in obj.data.polygons:
            counts[polygon.material_index] = counts.get(polygon.material_index, 0) + polygon.loop_total - 2
        for index, count in counts.items():
            material = obj.data.materials[index] if index < len(obj.data.materials) else None
            if material is None:
                continue
            name = material.name
            if used.get(name, 0) and used[name] + count > MAX_MESH_TRIANGLES:
                current[name] = material.copy()
                current[name]['mkwii_copy_of'] = name
                used[name] = 0
            used[name] = used.get(name, 0) + count
            if name in current:
                if obj.data.users > 1:
                    obj.data = obj.data.copy()
                obj.data.materials[index] = current[name]
    bpy.context.view_layer.update()

# Every different mix of bone weights is one matrix the game blends on each frame, and the model holds
# at most 4095. Detailed models have one per vertex: their weights are rounded, as little as needed.
MAX_WEIGHT_MIXES = 1000
def simplify_weights():
    entries = []
    for obj in bpy.context.scene.objects:
        rig = armature_of(obj) if obj.type == 'MESH' else None
        if rig is None:
            continue
        names = {group.index: group.name for group in obj.vertex_groups if group.name in rig.data.bones}
        for vertex in obj.data.vertices:
            found = sorted(((item.weight, names[item.group]) for item in vertex.groups if item.group in names and item.weight > 0), reverse=True)
            entries.append((obj, vertex.index, rig.name, found))
    def mix(found, influences, steps):
        if not found:
            return ()
        chosen = found[:influences]
        total = sum(weight for weight, _ in chosen)
        units = [int(weight / total * steps) for weight, _ in chosen]
        rest = sorted(range(len(chosen)), key=lambda i: chosen[i][0] / total * steps - units[i], reverse=True)
        for i in range(steps - sum(units)):
            units[rest[i % len(rest)]] += 1
        return tuple(sorted((name, unit / steps) for (_, name), unit in zip(chosen, units) if unit))
    if len({(rig, mix(found, 8, 1000)) for _, _, rig, found in entries}) <= MAX_WEIGHT_MIXES:
        return
    for influences, steps in ((4, 20), (4, 10), (3, 10), (3, 6), (3, 4), (2, 4), (2, 2), (1, 1)):
        mixes = [mix(found, influences, steps) for _, _, _, found in entries]
        if len({(entry[2], value) for entry, value in zip(entries, mixes)}) <= MAX_WEIGHT_MIXES:
            break
    for (obj, index, _, found), value in zip(entries, mixes):
        wanted = dict(value)
        for _, name in found:
            if name in wanted:
                obj.vertex_groups[name].add([index], wanted[name], 'REPLACE')
            else:
                obj.vertex_groups[name].remove([index])
    print('MKWII_WARNING The bone weights were simplified (up to %d bones per vertex, in steps of 1/%d): the model had more weight combinations than the game can use' % (influences, steps))

def frames_of(action):
    start, end = action.frame_range
    return start, end

try:
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    if extension == '.fbx':
        bpy.ops.import_scene.fbx(filepath=source)
    elif extension in ('.gltf', '.glb'):
        bpy.ops.import_scene.gltf(filepath=source)
    elif extension == '.dae':
        need_collada()
        bpy.ops.wm.collada_import(filepath=source)
    elif extension == '.blend':
        bpy.ops.wm.open_mainfile(filepath=source)
    elif extension == '.stl':
        (bpy.ops.wm.stl_import if hasattr(bpy.ops.wm, 'stl_import') else bpy.ops.import_mesh.stl)(filepath=source)
    elif extension == '.ply':
        (bpy.ops.wm.ply_import if hasattr(bpy.ops.wm, 'ply_import') else bpy.ops.import_mesh.ply)(filepath=source)
    elif extension == '.obj':
        (bpy.ops.wm.obj_import if hasattr(bpy.ops.wm, 'obj_import') else bpy.ops.import_scene.obj)(filepath=source)
    else:
        raise ValueError('Unsupported model format: ' + extension)
    fps = bpy.context.scene.render.fps / bpy.context.scene.render.fps_base

    if unique_prefix == '__LIST__':
        # List mode: write the animations of the file and stop.
        groups = {}
        for obj in bpy.context.scene.objects:
            for name, action, slot in animations_of(obj):
                start, end = frames_of(action)
                g = groups.setdefault(name, {'name': name, 'frames': 0, 'objects': 0})
                g['frames'] = max(g['frames'], max(1, round((end - start) * 60 / fps)))
                g['objects'] += 1
        for material in bpy.data.materials:
            for host in (material, material.node_tree if material.use_nodes else None):
                if host is None:
                    continue
                for name, action, slot in animations_of(host):
                    start, end = frames_of(action)
                    g = groups.setdefault(name, {'name': name, 'frames': 0, 'objects': 0})
                    g['frames'] = max(g['frames'], max(1, round((end - start) * 60 / fps)))
                    g['objects'] += 1
        for obj in bpy.context.scene.objects:
            keys = obj.data.shape_keys if obj.type == 'MESH' else None
            if keys:
                for name, action, slot in animations_of(keys):
                    start, end = frames_of(action)
                    g = groups.setdefault(name, {'name': name, 'frames': 0, 'objects': 0})
                    g['frames'] = max(g['frames'], max(1, round((end - start) * 60 / fps)))
                    g['objects'] += 1
        with open(target, 'w', encoding='utf-8') as handle:
            json.dump(sorted(groups.values(), key=lambda g: g['name'].lower()), handle)
        sys.exit(0)

    if unique_prefix == '__PREVIEW__':
        for image in bpy.data.images:
            try:
                width, height = image.size
                if max(width, height) > 1024:
                    image.scale(max(1, round(width * 1024 / max(width, height))), max(1, round(height * 1024 / max(width, height))))
            except Exception:
                pass
        # One track per animation, with the same name on every object: the exporter makes one of them.
        hosts = list(bpy.context.scene.objects) + [obj.data.shape_keys for obj in bpy.context.scene.objects if obj.type == 'MESH' and obj.data.shape_keys]
        for host, options in [(host, animations_of(host)) for host in hosts if host.animation_data]:
            ad = host.animation_data
            for track in list(ad.nla_tracks):
                ad.nla_tracks.remove(track)
            ad.action = None
            for name, action, slot in options:
                track = ad.nla_tracks.new()
                track.name = name
                strip = track.strips.new(name, 0, action)
                if slot is not None and hasattr(strip, 'action_slot'):
                    strip.action_slot = slot
        known = bpy.ops.export_scene.gltf.get_rna_type().properties
        wanted = {'export_animation_mode': 'NLA_TRACKS', 'export_nla_strips': True, 'export_frame_step': 2, 'export_optimize_animation_size': True,
            'export_morph': True, 'export_skins': True, 'export_image_format': 'AUTO', 'export_yup': True}
        options = {key: value for key, value in wanted.items() if key in known and not (key == 'export_nla_strips' and 'export_animation_mode' in known)}
        bpy.ops.export_scene.gltf(filepath=target, export_format='GLB', **options)
        sys.exit(0)

    # Shapes Blender adds to draw the bones of a glTF skeleton: not part of the model.
    helpers = bpy.data.collections.get('glTF_not_exported') if extension in ('.gltf', '.glb') else None
    for obj in list(helpers.objects) if helpers else []:
        bpy.data.objects.remove(obj, do_unlink=True)
    if not any(obj.type == 'MESH' for obj in bpy.context.scene.objects):
        raise ValueError('The model contains no mesh geometry')
    clean_bones()
    attach_to_bones()
    fit_geometry()
    if choice != '-' or unique_prefix == 'Converted':
        simplify_weights()

    # Every animation of each armature, listed before one of them is chosen below.
    rig_options = {obj.as_pointer(): animations_of(obj) for obj in bpy.context.scene.objects if obj.type == 'ARMATURE'} if import_all else {}

    # Pick the animation: '' keeps each object's active one, '-' omits motion tracks,
    # any other value plays that animation on every object that has it.
    for obj in bpy.context.scene.objects:
        ad = obj.animation_data
        if not ad:
            continue
        for track in ad.nla_tracks:
            track.mute = True
        options = animations_of(obj)
        if choice == '-':
            assign(obj, None, None)
        elif choice:
            found = [(action, slot) for name, action, slot in options if name == choice]
            assign(obj, *(found[0] if found else (None, None)))
        elif ad.action is None or not useful(obj, ad.action):
            assign(obj, *(options[0][1:] if options else (None, None)))
        else:
            assign(obj, ad.action, slot_for(obj, ad.action))

    # Blender material actions may animate a Mapping node's UV transform or a material colour.
    for material in bpy.data.materials:
        for host in (material, material.node_tree if material.use_nodes else None):
            if host is None or host.animation_data is None:
                continue
            ad = host.animation_data
            for track in ad.nla_tracks:
                track.mute = True
            options = animations_of(host)
            if choice == '-':
                assign(host, None, None)
            elif choice:
                found = [(action, slot) for name, action, slot in options if name == choice]
                assign(host, *(found[0] if found else (None, None)))
            elif ad.action is None or not useful(host, ad.action):
                assign(host, *(options[0][1:] if options else (None, None)))
            else:
                assign(host, ad.action, slot_for(host, ad.action))

    # Names must remain unique across repeated imports, including animated
    # materials whose names are referenced by the metadata written below.
    # (Over a copy of the list: Blender sorts it by name, and a renamed one would come round again.)
    for material in list(bpy.data.materials):
        if 'mkwii_copy_of' in material:
            material['mkwii_copy_of'] = unique_prefix + '_' + material['mkwii_copy_of']
        material.name = unique_prefix + '_' + material.name

    shape_hosts = []
    for obj in bpy.context.scene.objects:
        keys = obj.data.shape_keys if obj.type == 'MESH' else None
        if keys is None or keys.animation_data is None:
            continue
        ad = keys.animation_data
        for track in ad.nla_tracks:
            track.mute = True
        options = animations_of(keys)
        if choice == '-':
            assign(keys, None, None)
        elif choice:
            found = [(action, slot) for name, action, slot in options if name == choice]
            assign(keys, *(found[0] if found else (None, None)))
        elif ad.action is None or not useful(keys, ad.action):
            assign(keys, *(options[0][1:] if options else (None, None)))
        else:
            assign(keys, ad.action, slot_for(keys, ad.action))
        if keys.animation_data.action and useful(keys, keys.animation_data.action):
            shape_hosts.append((obj, keys, keys.animation_data.action))

    material_actions = [host.animation_data.action for material in bpy.data.materials
        for host in (material, material.node_tree if material.use_nodes else None)
        if host is not None and host.animation_data and host.animation_data.action and useful(host, host.animation_data.action)]
    object_actions = [obj.animation_data.action for obj in bpy.context.scene.objects
        if obj.animation_data and obj.animation_data.action and useful(obj, obj.animation_data.action)]
    if unique_prefix == 'Converted' and (shape_hosts or material_actions):
        left_out = ['shape key'] * bool(shape_hosts) + ['material'] * bool(material_actions)
        print('MKWII_WARNING The ' + ' and '.join(left_out) + ' animations were left out: a converted BRRES only holds the animations of bones and objects')
        for obj, keys, _ in shape_hosts:
            assign(keys, None, None)
            for key in keys.key_blocks[1:]:
                key.value = 0.0
        shape_hosts, material_actions = [], []
    # Blender's colours are linear light; pictures and the game's colours are sRGB.
    def to_srgb(value):
        value = min(1.0, max(0.0, float(value)))
        return value * 12.92 if value <= 0.0031308 else 1.055 * value ** (1 / 2.4) - 0.055
    def srgb_colour(colour):
        return [to_srgb(value) for value in colour[:3]] + [float(colour[3])]
    colour_animated = set()
    if material_actions:
        all_actions = object_actions + material_actions
        sample_start = min(action.frame_range[0] for action in all_actions)
        sample_end = max(action.frame_range[1] for action in all_actions)
        sample_duration = max(1, round((sample_end - sample_start) * 60 / fps))
        # BRRES animations store their frame count as u16.
        if sample_duration > 65534:
            raise ValueError('Material animation is longer than 65,534 frames (about 18 minutes at 60 fps), the most a BRRES animation can store')
        animated_materials = [material for material in bpy.data.materials
            if any(host is not None and host.animation_data and host.animation_data.action
                for host in (material, material.node_tree if material.use_nodes else None))]
        samples = {material.name: {'name': material.name, 'uv': [], 'color': []} for material in animated_materials}
        for frame in range(sample_duration + 1):
            source_frame = sample_start + frame * fps / 60
            bpy.context.scene.frame_set(math.floor(source_frame), subframe=source_frame % 1)
            for material in animated_materials:
                nodes = material.node_tree.nodes if material.use_nodes else []
                mapping = next((node for node in nodes if node.type == 'MAPPING'), None)
                bsdf = next((node for node in nodes if node.type == 'BSDF_PRINCIPLED'), None)
                if mapping:
                    scale = mapping.inputs['Scale'].default_value
                    location = mapping.inputs['Location'].default_value
                    rotation = mapping.inputs['Rotation'].default_value
                    samples[material.name]['uv'].append({'scaleX': float(scale[0]), 'scaleY': float(scale[1]),
                        'rotation': math.degrees(float(rotation[2])), 'transX': float(location[0]), 'transY': float(location[1])})
                if bsdf:
                    samples[material.name]['color'].append(srgb_colour(bsdf.inputs['Base Color'].default_value))
                else:
                    samples[material.name]['color'].append(srgb_colour(material.diffuse_color))
        colour_animated = {name for name, sample in samples.items()
            if any(abs(v - first) > 1 / 255 for colour in sample['color'] for v, first in zip(colour, sample['color'][0]))}
        material_name = choice if choice and choice != '-' else material_actions[0].name.split('|')[-1]
        with open(target + '.material.json', 'w', encoding='utf-8') as handle:
            json.dump({'name': material_name, 'frames': sample_duration, 'materials': list(samples.values())}, handle)

    for index, obj in enumerate([item for item in bpy.context.scene.objects if item.type in ('ARMATURE', 'MESH')]):
        obj.name = unique_prefix + ('_Rig' if obj.type == 'ARMATURE' else '_Mesh') + str(index)
        if obj.type == 'MESH':
            obj.data.name = unique_prefix + '_Geom' + str(index)
    # OBJ's exporter only reads simple base-color texture links. Flatten imported
    # glTF/FBX material graphs to that form and write packed images beside the OBJ.
    def colour_image(image):
        return image is not None and getattr(image.colorspace_settings, 'name', '') != 'Non-Color'
    def linked_images(socket, visited):
        for link in socket.links:
            node = link.from_node
            if node in visited:
                continue
            visited.add(node)
            if node.type == 'TEX_IMAGE' and node.image:
                yield node.image
            for node_input in node.inputs:
                yield from linked_images(node_input, visited)
    # A colour the material multiplies its texture by (the colour factor of a glTF material).
    def texture_tint(socket):
        tint = [1.0, 1.0, 1.0]
        while socket.is_linked:
            node = socket.links[0].from_node
            if node.type not in ('MIX', 'MIX_RGB') or getattr(node, 'blend_type', '') != 'MULTIPLY' or getattr(node, 'data_type', 'RGBA') != 'RGBA':
                break
            colours = [item for item in node.inputs if item.type == 'RGBA']
            fixed, linked = [item for item in colours if not item.is_linked], [item for item in colours if item.is_linked]
            if node.inputs[0].is_linked or node.inputs[0].default_value < 0.999 or len(fixed) != 1 or len(linked) != 1:
                break
            tint = [value * float(factor) for value, factor in zip(tint, fixed[0].default_value)]
            socket = linked[0]
        return tint
    def tint_image(path, tint):
        import numpy
        image = bpy.data.images.load(path, check_existing=False)
        pixels = numpy.empty(len(image.pixels), dtype=numpy.float32)
        image.pixels.foreach_get(pixels)
        rgb = pixels.reshape(-1, image.channels)[:, :3]
        light = numpy.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4) * numpy.array(tint, dtype=numpy.float32)
        light = numpy.clip(light, 0, 1)
        rgb[:] = numpy.where(light <= 0.0031308, light * 12.92, 1.055 * light ** (1 / 2.4) - 0.055)
        image.pixels.foreach_set(pixels)
        image.save()
        bpy.data.images.remove(image)
    # save_render writes a picture as the scene shows it: by default with a film look, which darkens the
    # light colours and greys the strong ones. The textures must come out as they are.
    view = bpy.context.scene.view_settings
    view.view_transform, view.look, view.exposure, view.gamma = 'Standard', 'None', 0, 1
    view.use_curve_mapping = False
    written = {}
    for index, material in enumerate(sorted(bpy.data.materials, key=lambda item: 'mkwii_copy_of' in item)):
        legacy_colour = tuple(material.diffuse_color)
        had_nodes = material.use_nodes and material.node_tree is not None
        material.use_nodes = True
        nodes = material.node_tree.nodes
        # Principled base colour first; then whatever feeds the output (unlit glTF, Emission,
        # Diffuse BSDF, node groups); then any colour image node of the material.
        bsdf = next((node for node in nodes if node.type == 'BSDF_PRINCIPLED'), None)
        output = next((node for node in nodes if node.type == 'OUTPUT_MATERIAL' and node.is_active_output), None) \\
            or next((node for node in nodes if node.type == 'OUTPUT_MATERIAL'), None)
        base_colour = tuple(bsdf.inputs['Base Color'].default_value) if had_nodes and bsdf else legacy_colour
        opacity = float(bsdf.inputs['Alpha'].default_value) if had_nodes and bsdf else float(base_colour[3])
        alpha_linked = bool(bsdf and bsdf.inputs['Alpha'].is_linked)
        tint = texture_tint(bsdf.inputs['Base Color']) if bsdf else [1.0, 1.0, 1.0]
        candidates = []
        if bsdf:
            candidates += list(linked_images(bsdf.inputs['Base Color'], set()))
        if output:
            candidates += [image for image in linked_images(output.inputs['Surface'], set()) if colour_image(image)]
        candidates += [node.image for node in nodes if node.type == 'TEX_IMAGE' and colour_image(node.image)]
        image_path = os.path.join(os.path.dirname(target), 'texture_%s_%d.png' % (unique_prefix, index))
        image = written.get(material.get('mkwii_copy_of'))
        for candidate in dict.fromkeys(candidates) if image is None else []:
            # Textures the model file points to but that are missing on this computer have no
            # pixels: skip them so the model still imports (untextured) instead of failing.
            try:
                candidate.save_render(image_path, scene=bpy.context.scene)
            except Exception as error:
                print('MKWII_WARNING Texture %s of material %s could not be read: %s' % (candidate.name, material.name, error))
                continue
            if os.path.exists(image_path):
                image = candidate
                if any(value < 0.998 for value in tint):
                    tint_image(image_path, tint)
                break
        if not image:
            # ABMatt ignores constant diffuse colours too. Give them a small
            # image so static, rigged and standalone imports keep each colour.
            image = bpy.data.images.new('MKWii_Colour_%d' % index, width=8, height=8, alpha=True)
            # An animated colour is laid over the texture by the game.
            solid = [1.0, 1.0, 1.0] if material.name in colour_animated else srgb_colour(base_colour)[:3]
            image.pixels[:] = (solid + [opacity]) * 64
            image.filepath_raw = image_path
            image.file_format = 'PNG'
            image.save()
        if material.get('mkwii_copy_of') not in written:
            image = bpy.data.images.load(image_path, check_existing=False)
        written[material.name] = image
        nodes.clear()
        output = nodes.new('ShaderNodeOutputMaterial')
        simple = nodes.new('ShaderNodeBsdfPrincipled')
        texture = nodes.new('ShaderNodeTexImage')
        texture.image = image
        material.node_tree.links.new(texture.outputs['Color'], simple.inputs['Base Color'])
        if alpha_linked or opacity < 1:
            material.node_tree.links.new(texture.outputs['Alpha'], simple.inputs['Alpha'])
            if hasattr(material, 'surface_render_method'):
                material.surface_render_method = 'DITHERED'
            elif hasattr(material, 'blend_method'):
                material.blend_method = 'BLEND'
        material.node_tree.links.new(simple.outputs['BSDF'], output.inputs['Surface'])

    def animated(obj):
        ad = obj.animation_data
        return bool(ad and ad.action and useful(obj, ad.action, getattr(ad, 'action_slot', None)))
    rigs = [obj for obj in bpy.context.scene.objects if obj.type == 'ARMATURE' and animated(obj)]
    def bound_to(mesh, rig_list):
        return any(mod.type == 'ARMATURE' and mod.object in rig_list for mod in mesh.modifiers)
    # A mesh also moves with the animated nodes it hangs on.
    def movers(obj):
        return [item for item in [obj, *ancestors(obj)] if item.type in ('MESH', 'EMPTY') and animated(item)]
    moving_meshes = [obj for obj in bpy.context.scene.objects if obj.type == 'MESH' and armature_of(obj) is None and movers(obj)]
    if len(rigs) + len(moving_meshes) > 100:
        raise ValueError('Animation has too many animated rigs or objects')
    # Bone names must be unique across rigs: they become MDL0 bones and CHR0 nodes.
    if len(rigs) > 1:
        # Each rig first gets its own copy of a shared (slotted) action, then its bones are renamed:
        # a bone rename rewrites every curve of the action it finds, whatever the slot.
        for rig in rigs:
            ad = rig.animation_data
            shared, slot = ad.action, getattr(ad, 'action_slot', None)
            copy = shared.copy()
            ad.action = copy
            if slot is not None and getattr(copy, 'slots', None):
                match = next((x for x in copy.slots if x.identifier == slot.identifier), None)
                if match is not None:
                    ad.action_slot = match
        for i, rig in enumerate(rigs):
            users = [obj for obj in bpy.context.scene.objects if obj.type == 'MESH' and bound_to(obj, [rig])]
            for bone in list(rig.data.bones):
                old = bone.name
                bone.name = 'R%d_%s' % (i, old)
                for mesh in users:
                    group = mesh.vertex_groups.get(old)
                    if group is not None and mesh.vertex_groups.get(bone.name) is None:
                        group.name = bone.name

    actions = [obj.animation_data.action for obj in rigs] + [item.animation_data.action for obj in moving_meshes for item in movers(obj)] + material_actions
    if rigs or moving_meshes:
        start = min(action.frame_range[0] for action in actions)
        end = max(action.frame_range[1] for action in actions)
        duration = max(1, round((end - start) * 60 / fps))
        # BRRES animations store their frame count as u16.
        if duration > 65534:
            raise ValueError('Animation is longer than 65,534 frames (about 18 minutes at 60 fps), the most a BRRES animation can store')
        # Objects that move without bones get a generated bone each (CHR0 animates bones only).
        if moving_meshes:
            bpy.context.scene.frame_set(math.floor(start), subframe=start % 1)
            initial = {obj.name: obj.matrix_world.copy() for obj in moving_meshes}
            armature = bpy.data.armatures.new('ImportedMotion')
            motion = bpy.data.objects.new('ImportedMotion', armature)
            motion.name = unique_prefix + '_RigMotion'
            bpy.context.scene.collection.objects.link(motion)
            bpy.ops.object.select_all(action='DESELECT')
            motion.select_set(True)
            bpy.context.view_layer.objects.active = motion
            bpy.ops.object.mode_set(mode='EDIT')
            bone_names = {}
            for index, obj in enumerate(moving_meshes):
                bone = armature.edit_bones.new('ObjectMotion_%d' % index)
                bone.head = (0, 0, 0)
                bone.tail = (0, 0, 1)
                bone_names[obj.name] = bone.name
            bpy.ops.object.mode_set(mode='OBJECT')
            for obj in moving_meshes:
                group = obj.vertex_groups.new(name=bone_names[obj.name])
                group.add(list(range(len(obj.data.vertices))), 1.0, 'REPLACE')
                modifier = obj.modifiers.new('ImportedMotion', 'ARMATURE')
                modifier.object = motion
                motion.pose.bones[bone_names[obj.name]].rotation_mode = 'QUATERNION'
            for frame in range(duration + 1):
                source_frame = start + frame * fps / 60
                bpy.context.scene.frame_set(math.floor(source_frame), subframe=source_frame % 1)
                for obj in moving_meshes:
                    bone = motion.pose.bones[bone_names[obj.name]]
                    rest = bone.bone.matrix_local
                    delta = obj.matrix_world @ initial[obj.name].inverted()
                    matrix = rest.inverted() @ delta @ rest
                    location, rotation, scale = matrix.decompose()
                    bone.location = location
                    bone.rotation_quaternion = rotation
                    bone.scale = scale
                    bone.keyframe_insert(data_path='location', frame=frame + 1)
                    bone.keyframe_insert(data_path='rotation_quaternion', frame=frame + 1)
                    bone.keyframe_insert(data_path='scale', frame=frame + 1)
            for obj in moving_meshes:
                obj.animation_data_clear()
                obj.parent = None
                obj.matrix_world = initial[obj.name]
            # The generated rig is keyed at 60 fps from frame 1.
            rigs.append(motion)
        else:
            motion = None
        if sum(len(rig.pose.bones) for rig in rigs) > 250:
            raise ValueError('Animation has too many bones')
        meshes = [obj for obj in bpy.context.scene.objects if obj.type == 'MESH']
        bound = [obj for obj in meshes if bound_to(obj, rigs)]
        if not bound:
            raise ValueError('The animated armature has no bound mesh')
        samples = {}
        for rig in rigs:
            for bone in rig.pose.bones:
                samples[bone.name] = []
        for frame in range(duration + 1):
            source_frame = start + frame * fps / 60
            bpy.context.scene.frame_set(math.floor(source_frame), subframe=source_frame % 1)
            for rig in rigs:
                if rig is motion:
                    continue
                for bone in rig.pose.bones:
                    matrix = bone.matrix_basis.copy()
                    samples[bone.name].append([float(matrix[row][col]) for col in range(4) for row in range(4)])
        if motion is not None:
            for frame in range(duration + 1):
                bpy.context.scene.frame_set(frame + 1)
                for bone in motion.pose.bones:
                    matrix = bone.matrix_basis.copy()
                    samples[bone.name].append([float(matrix[row][col]) for col in range(4) for row in range(4)])
        # The other animations of a single armature, sampled the same way. Several rigs rename their
        # bones in the chosen action only, and generated object rigs have no other actions.
        if import_all and motion is None and len(rigs) == 1:
            rig = rigs[0]
            ad = rig.animation_data
            main_action, main_slot = ad.action, getattr(ad, 'action_slot', None)
            def rest_pose():
                for bone in rig.pose.bones:
                    bone.location = (0, 0, 0)
                    bone.rotation_quaternion = (1, 0, 0, 0)
                    bone.rotation_euler = (0, 0, 0)
                    bone.scale = (1, 1, 1)
            extra = []
            for extra_name, action, slot in rig_options.get(rig.as_pointer(), []):
                if action == main_action:
                    continue
                extra_start, extra_end = action.frame_range
                extra_duration = max(1, round((extra_end - extra_start) * 60 / fps))
                if extra_duration > 65534:
                    raise ValueError('Animation %s is longer than 65,534 frames (about 18 minutes at 60 fps), the most a BRRES animation can store' % extra_name)
                assign(rig, action, slot)
                rest_pose()
                extra_samples = {bone.name: [] for bone in rig.pose.bones}
                for frame in range(extra_duration + 1):
                    source_frame = extra_start + frame * fps / 60
                    bpy.context.scene.frame_set(math.floor(source_frame), subframe=source_frame % 1)
                    for bone in rig.pose.bones:
                        matrix = bone.matrix_basis.copy()
                        extra_samples[bone.name].append([float(matrix[row][col]) for col in range(4) for row in range(4)])
                extra.append({'name': extra_name, 'frames': extra_duration, 'fps': fps, 'bones': {bone_name: {'frames': frames} for bone_name, frames in extra_samples.items()}})
            assign(rig, main_action, main_slot)
            rest_pose()
            with open(target + '.anims.json', 'w', encoding='utf-8') as handle:
                json.dump(extra, handle)
        bpy.context.scene.frame_set(math.floor(start), subframe=start % 1)
        if motion is not None:
            bpy.context.scene.frame_set(1)
        name = choice if choice and choice != '-' else (actions[0].name.split('|')[-1] if actions else os.path.splitext(os.path.basename(source))[0])
        metadata = {'name': name, 'frames': duration, 'fps': fps, 'bones': {bone_name: {'frames': frames} for bone_name, frames in samples.items()}}
        with open(target + '.anim.json', 'w', encoding='utf-8') as handle:
            json.dump(metadata, handle)
        flatten()
        # A mesh on an armature that does not move keeps its shape without it.
        for obj in meshes:
            if obj not in bound:
                for mod in [mod for mod in obj.modifiers if mod.type == 'ARMATURE']:
                    obj.modifiers.remove(mod)
                reparent(obj, None)
        bpy.context.view_layer.update()
        points = [obj.matrix_world @ vertex.co for obj in meshes for vertex in obj.data.vertices]
        lower = Vector(tuple(min(point[i] for point in points) for i in range(3)))
        upper = Vector(tuple(max(point[i] for point in points) for i in range(3)))
        middle = (lower + upper) * 0.5
        longest = max(upper[i] - lower[i] for i in range(3))
        factor = 500 / longest if 0 < longest < 100 else 1
        game_target = json.loads(placement)
        blender_target = Vector((game_target[0], -game_target[2], game_target[1]))
        transform = Matrix.Translation(blender_target - middle * factor) @ Matrix.Scale(factor, 4)
        # A standalone BRRES keeps the model where it was (a character stays on its origin);
        # only models placed on a track are centred on the chosen point.
        if unique_prefix == 'Converted':
            transform = Matrix.Scale(factor, 4)
        for obj in bpy.context.scene.objects:
            if obj.parent is None:
                obj.matrix_world = transform @ obj.matrix_world
        bpy.context.view_layer.update()
        bpy.ops.object.select_all(action='DESELECT')
        for rig in rigs:
            rig.select_set(True)
        for obj in meshes:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = rigs[0]
        need_collada()
        bpy.ops.wm.collada_export(filepath=target + '.dae', selected=True, include_animations=False, apply_modifiers=False, triangulate=True)
    if shape_hosts:
        shape_actions = [action for _, _, action in shape_hosts]
        shape_start = min(action.frame_range[0] for action in shape_actions)
        shape_end = max(action.frame_range[1] for action in shape_actions)
        shape_duration = max(1, round((shape_end - shape_start) * 60 / fps))
        # BRRES animations store their frame count as u16.
        if shape_duration > 65534:
            raise ValueError('Shape animation is longer than 65,534 frames (about 18 minutes at 60 fps), the most a BRRES animation can store')
        if not (rigs or moving_meshes):
            flatten()
            meshes = [obj for obj in bpy.context.scene.objects if obj.type == 'MESH']
            points = [obj.matrix_world @ vertex.co for obj in meshes for vertex in obj.data.vertices]
            lower = Vector(tuple(min(point[i] for point in points) for i in range(3)))
            upper = Vector(tuple(max(point[i] for point in points) for i in range(3)))
            middle = (lower + upper) * 0.5
            longest = max(upper[i] - lower[i] for i in range(3))
            factor = 500 / longest if 0 < longest < 100 else 1
            game_target = json.loads(placement)
            blender_target = Vector((game_target[0], -game_target[2], game_target[1]))
            transform = Matrix.Translation(blender_target - middle * factor) @ Matrix.Scale(factor, 4)
            for obj in bpy.context.scene.objects:
                if obj.parent is None:
                    obj.matrix_world = transform @ obj.matrix_world
            bpy.context.view_layer.update()
        def game_point(point):
            return [float(point.x), float(point.z), float(-point.y)]
        shapes = []
        for obj, keys, action in shape_hosts:
            if len(keys.key_blocks) < 2:
                continue
            basis = keys.key_blocks[0]
            targets = [key for key in keys.key_blocks[1:] if any(
                (key.data[i].co - basis.data[i].co).length > 0.00001 for i in range(len(basis.data)))]
            if not targets:
                continue
            entry = {'mesh': obj.data.name, 'base': [game_point(obj.matrix_world @ item.co) for item in basis.data], 'targets': []}
            for key in targets:
                values = []
                for frame in range(shape_duration + 1):
                    source_frame = shape_start + frame * fps / 60
                    bpy.context.scene.frame_set(math.floor(source_frame), subframe=source_frame % 1)
                    values.append(float(key.value))
                if max(values) - min(values) < 0.00001:
                    continue
                entry['targets'].append({'name': key.name, 'positions': [game_point(obj.matrix_world @ item.co) for item in key.data], 'values': values})
            if entry['targets']:
                shapes.append(entry)
            assign(keys, None, None)
            for key in keys.key_blocks[1:]:
                key.value = 0.0
        if shapes:
            shape_name = choice if choice and choice != '-' else shape_actions[0].name.split('|')[-1]
            with open(target + '.shape.json', 'w', encoding='utf-8') as handle:
                json.dump({'name': shape_name, 'frames': shape_duration, 'shapes': shapes}, handle)
            bpy.ops.object.select_all(action='DESELECT')
            for obj in bpy.context.scene.objects:
                if obj.type in ('ARMATURE', 'MESH'):
                    obj.select_set(True)
                    bpy.context.view_layer.objects.active = obj
            need_collada()
            bpy.ops.wm.collada_export(filepath=target + '.dae', selected=True, include_animations=False, apply_modifiers=False, triangulate=True)
    if hasattr(bpy.ops.wm, 'obj_export'):
        colour_options = {'export_colors': True} if 'export_colors' in bpy.ops.wm.obj_export.get_rna_type().properties else {}
        bpy.ops.wm.obj_export(filepath=target, export_materials=True, export_normals=False, export_triangulated_mesh=True, path_mode='COPY', forward_axis='NEGATIVE_Z', up_axis='Y', **colour_options)
    else:
        bpy.ops.export_scene.obj(filepath=target, use_materials=True, use_normals=False, use_triangles=True, path_mode='COPY', axis_forward='-Z', axis_up='Y')
    if unique_prefix == 'Converted' and not os.path.exists(target + '.dae'):
        keep_pose()
        flatten()
        # The same size as with an animation: a small one is brought to the game's scale, and a
        # skeleton converted alone fits the animations converted later.
        points = [obj.matrix_world @ vertex.co for obj in bpy.context.scene.objects if obj.type == 'MESH' for vertex in obj.data.vertices]
        longest = max(max(point[i] for point in points) - min(point[i] for point in points) for i in range(3))
        if 0 < longest < 100:
            for obj in bpy.context.scene.objects:
                if obj.parent is None:
                    obj.matrix_world = Matrix.Scale(500 / longest, 4) @ obj.matrix_world
            bpy.context.view_layer.update()
        bpy.ops.object.select_all(action='DESELECT')
        rigged = [obj for obj in bpy.context.scene.objects if obj.type in ('ARMATURE', 'MESH')]
        for obj in rigged:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = next((obj for obj in rigged if obj.type == 'ARMATURE'), rigged[0])
        need_collada()
        bpy.ops.wm.collada_export(filepath=target + '.dae', selected=True, include_animations=False, apply_modifiers=False, triangulate=True)
except SystemExit:
    raise
except Exception:
    traceback.print_exc()
    sys.exit(1)
`;

// Animations a model file contains (glTF animations, FBX takes, Blender actions), for the import dialog.
export async function listModelAnimations(modelPath: string): Promise<{ name: string; frames: number; objects: number }[]> {
  const extension = extname(modelPath).toLowerCase();
  if (![".fbx", ".gltf", ".glb", ".dae", ".blend"].includes(extension)) return [];
  if (!(await blenderPath())) return [];
  const dir = await mkdtemp(join(tmpdir(), "mkwii-model-anims-"));
  try {
    const out = join(dir, "animations.json");
    const { code, log } = await runBlenderScript(dir, [resolve(modelPath), out, "[0,0,0]", "__LIST__"]);
    if (code !== 0 || !existsSync(out)) throw new Error(`Blender could not read the model: ${log.slice(-600)}`);
    return JSON.parse(await readFile(out, "utf8"));
  } finally {
    const base = resolve(tmpdir()) + sep;
    if (!resolve(dir).startsWith(base)) throw new Error("Unsafe temporary directory cleanup path");
    await rm(dir, { recursive: true, force: true });
  }
}

// The model with every animation under the names listModelAnimations gives, as a GLB for the import dialog.
export async function previewModel(modelPath: string) {
  if (!MODEL_EXTENSIONS.has(extname(modelPath).toLowerCase())) throw new Error("Unsupported model format");
  const dir = await mkdtemp(join(tmpdir(), "mkwii-model-preview-"));
  try {
    const out = join(dir, "preview.glb");
    const { code, log } = await runBlenderScript(dir, [resolve(modelPath), out, "[0,0,0]", "__PREVIEW__"]);
    if (code !== 0 || !existsSync(out)) throw new Error(`Blender could not read the model: ${log.slice(-600)}`);
    return new Uint8Array(await readFile(out));
  } finally {
    if (!resolve(dir).startsWith(resolve(tmpdir()) + sep)) throw new Error("Unsafe temporary directory cleanup path");
    await rm(dir, { recursive: true, force: true });
  }
}

// animation: "" = the file's default animation, "-" = import without animation, otherwise the animation to use.
// Problems that do not stop the import (a texture that cannot be found) are added to `warnings`.
export async function import3DModel(data: Uint8Array, modelPath: string, target: number[], animation = "", warnings: string[] = []) {
  const extension = extname(modelPath).toLowerCase();
  if (!MODEL_EXTENSIONS.has(extension)) throw new Error(`Unsupported model format: ${extension || "(none)"}`);
  if (extension === ".obj") return importOBJModel(data, modelPath, target, warnings);
  data = await paletteInput(data);
  if (target.length !== 3 || !target.every(Number.isFinite)) throw new Error("Invalid model position");
  if (!abmattPath()) throw new Error("ABMatt is unavailable. Check the included tools or set MKWII_ABMATT.");
  if (!(await blenderPath())) throw new Error("Blender is required to import BLEND, FBX, glTF, GLB, DAE, STL and PLY models. Install Blender or set MKWII_BLENDER.");
  const current = parseBRRES(data), currentModel = current.models.find((m: any) => m.name === "course") || current.models[0];
  let number = 1;
  while (currentModel?.objects.some((o: any) => o.name.startsWith(`Imported_${number}_`))
    || currentModel?.bones.some((b: any) => b.name.startsWith(`Imported_${number}_`))
    || currentModel?.materials.some((m: any) => m.name.startsWith(`Imported_${number}_`))
    || [...current.textures.keys()].some((name: string) => name.startsWith(`texture_Imported_${number}_`))) number++;
  const uniquePrefix = `Imported_${number}`;
  const dir = await mkdtemp(join(tmpdir(), "mkwii-model-import-"));
  try {
    const obj = join(dir, `${basename(modelPath, extension).replace(/[^a-zA-Z0-9_-]/g, "_") || "imported"}.obj`);
    const blender = await runBlenderScript(dir, [resolve(modelPath), obj, JSON.stringify(target), uniquePrefix, animation]);
    if (blender.code !== 0 || !existsSync(obj)) throw new Error(`Blender could not convert the model: ${blender.log.slice(-800)}`);
    warnings.push(...blender.warnings);
    const hasBones = existsSync(obj + ".anim.json"), hasShapes = existsSync(obj + ".shape.json");
    let result = hasBones || hasShapes ? await importAnimatedModel(data, obj, target, dir, `${uniquePrefix}_Placement`) : await importOBJModel(data, obj, target, warnings);
    if (existsSync(obj + ".material.json")) {
      const materialAnimation = JSON.parse(await readFile(obj + ".material.json", "utf8")) as MaterialAnimation;
      result = await attachMaterialAnimations(result, materialAnimation);
    }
    result = await preserveBRRESPatterns(data, result, join(dir, "patterns"));
    // The game plays one animation of bones and one of shapes on a track: those there were and the new one become one.
    return await changeBRRESResources(result, joinedMotion(parseBRRES(result)));
  } finally {
    const base = resolve(tmpdir()) + sep;
    if (!resolve(dir).startsWith(base)) throw new Error("Unsafe temporary directory cleanup path");
    await rm(dir, { recursive: true, force: true });
  }
}

// The bone ABMatt made of a Blender bone: its name follows the armature's ("Converted_Rig0_Head").
// The shortest one, since "Converted_Rig0_L_Head" ends with "_Head" too.
export function boneNamed<T extends { name: string }>(bones: T[], name: string): T | undefined {
  const wanted = name.replace(/\.(\d+)/g, "_$1");
  return bones.find((bone) => bone.name === wanted)
    ?? bones.filter((bone) => bone.name.endsWith("_" + wanted)).sort((a, b) => a.name.length - b.name.length)[0];
}

// Converts a source model into a standalone BRRES; no existing game resource is patched.
// `name` is the model's name inside the BRRES (an object's model must be named like its resource).
export async function convert3DToBRRES(modelPath: string, animation = "", name = "converted", warnings: string[] = []) {
  const extension = extname(modelPath).toLowerCase();
  if (!MODEL_EXTENSIONS.has(extension) || !existsSync(modelPath)) throw new Error("Choose an existing supported 3D model file");
  if (!/^[A-Za-z0-9_]{1,40}$/.test(name)) throw new Error("Invalid model name");
  const exe = abmattPath();
  if (!exe) throw new Error("ABMatt is unavailable. Check the included tools or set MKWII_ABMATT.");
  const dir = await mkdtemp(join(tmpdir(), "mkwii-brres-convert-"));
  try {
    let geometry = "";
    let skeletal: ImportedAnimation | null = null;
    if (!(await blenderPath())) throw new Error("Blender is required to convert a standalone BRRES");
    // ABMatt names the model after the DAE file, up to its first dot.
    const obj = join(dir, `${name}.obj`);
    const blender = await runBlenderScript(dir, [resolve(modelPath), obj, "[0,0,0]", "Converted", animation]);
    if (blender.code || !existsSync(obj)) throw new Error(`Blender could not convert the model: ${blender.log.slice(-800)}`);
    warnings.push(...blender.warnings);
    skeletal = existsSync(obj + ".anim.json") ? JSON.parse(await readFile(obj + ".anim.json", "utf8")) as ImportedAnimation : null;
    geometry = obj + ".dae";
    if (!existsSync(geometry)) throw new Error("Blender did not export the model as DAE");
    const output = join(dir, "converted.brres"), commandFile = join(dir, "convert-commands.txt");
    await writeFile(commandFile, `convert ${basename(geometry)} to converted.brres\n`);
    const child = Bun.spawn([exe, "-f", "convert-commands.txt", "-o"], { cwd: dir, env: process.env, stdout: "pipe", stderr: "pipe", windowsHide: true });
    const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    if (code || !existsSync(output)) throw new Error(`ABMatt could not create the BRRES: ${(out + "\n" + err).trim().slice(-800)}`);
    let result = await preserveImportedImageAlpha(new Uint8Array(await readFile(output)), dir, join(dir, "image-alpha"), exe);
    // ABMatt counts the bones only, not the mixes of them that the vertices follow: the game would not work those
    // out, and the vertices would follow whatever is in memory. The model is written again with the right number.
    if (parseBRRES(result).models[0]?.weights.size) result = await changeBRRESResources(result, [{ folder: "3DModels(NW4R)", name, data: writeModel(readModel(result, name)) }]);
    const parsed = parseBRRES(result), model = parsed.models[0];
    if (!model?.objects.length) throw new Error("The converted BRRES has no model geometry");
    if (skeletal) {
      // With animation "*", Blender also writes every other animation of the armature.
      const extra = existsSync(obj + ".anims.json") ? JSON.parse(await readFile(obj + ".anims.json", "utf8")) as ImportedAnimation[] : [];
      const toModel = (source: ImportedAnimation): ImportedAnimation => {
        const bones: ImportedAnimation["bones"] = {};
        for (const [sourceName, boneData] of Object.entries(source.bones)) {
          const bone: any = boneNamed(model.bones as any[], sourceName);
          if (!bone) throw new Error(`Converted bone ${sourceName} cannot be matched in the BRRES`);
          const rest = new Matrix4().compose(
            new Vector3(...bone.trans),
            new Quaternion().setFromEuler(new Euler(...bone.rot.map((value: number) => value * Math.PI / 180), "ZYX")),
            new Vector3(...bone.scale),
          );
          bones[bone.name] = { frames: boneData.frames.map((elements) => {
            if (elements.length !== 16 || !elements.every(Number.isFinite)) throw new Error(`Invalid animation matrix for ${sourceName}`);
            const position = new Vector3(), rotation = new Quaternion(), scale = new Vector3();
            rest.clone().multiply(new Matrix4().fromArray(elements)).decompose(position, rotation, scale);
            const angles = new Euler().setFromQuaternion(rotation, "ZYX");
            return [scale.x, scale.y, scale.z, angles.x * 180 / Math.PI, angles.y * 180 / Math.PI, angles.z * 180 / Math.PI, position.x, position.y, position.z];
          }) };
        }
        return { name: source.name, frames: source.frames, bones };
      };
      result = await attachCHR0(result, [skeletal, ...extra].map(toModel));
      if (parseBRRES(result).chr.size !== 1 + extra.length) throw new Error("The converted BRRES lost a bone animation");
    }
    return result;
  } finally {
    if (!resolve(dir).startsWith(resolve(tmpdir()) + sep)) throw new Error("Unsafe temporary conversion directory");
    await rm(dir, { recursive: true, force: true });
  }
}

async function importAnimatedModel(data: Uint8Array, objPath: string, target: number[], dir: string, placement: string) {
  const exe = abmattPath()!;
  const before = parseBRRES(data), model = before.models.find((m: any) => m.name === "course") || before.models[0];
  if (!model) throw new Error("The track has no model to patch");
  const dae = objPath + ".dae";
  if (!existsSync(dae)) throw new Error("Blender did not export the animated armature");
  const hasBones = existsSync(objPath + ".anim.json"), hasShapes = existsSync(objPath + ".shape.json");
  const animation = hasBones ? JSON.parse(await readFile(objPath + ".anim.json", "utf8")) as ImportedAnimation : null;
  const shapeAnimation = hasShapes ? JSON.parse(await readFile(objPath + ".shape.json", "utf8")) as ImportedShape : undefined;
  const standaloneName = "weighted-standalone.brres";
  await writeFile(join(dir, "weighted-commands.txt"), `convert ${basename(dae)} to ${standaloneName}\n`);
  const child = Bun.spawn([exe, "-f", "weighted-commands.txt", "-o"], { cwd: dir, env: process.env, stdout: "pipe", stderr: "pipe", windowsHide: true });
  const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if (code || !existsSync(join(dir, standaloneName))) throw new Error(`ABMatt could not convert the rigged model: ${(out + "\n" + err).trim().slice(-800)}`);
  const shapeControllers: ShapeController[] = [];
  const standalone = await preserveImportedImageAlpha(new Uint8Array(await readFile(join(dir, standaloneName))), dir, join(dir, "image-alpha"), exe);
  const merged = await mergeWeightedModel(data, standalone, shapeAnimation, shapeControllers, undefined, placement);
  const patched = await preserveExistingBRRESTextures(data, merged, join(dir, "existing-textures"));
  const after = parseBRRES(patched), next = after.models.find((m: any) => m.name === model.name);
  if (!next || next.objects.length <= model.objects.length) throw new Error(`Weighted merge did not add the animated mesh (${model.objects.length} → ${next?.objects.length})`);
  for (const old of model.objects) {
    const updated = next.objects.find((o: any) => o.name === old.name);
    if (!updated || updated.triangles !== old.triangles) throw new Error(`ABMatt changed existing model object ${old.name}`);
  }
  for (const [name, original] of before.textures) {
    const updated = after.textures.get(name);
    if (!updated || updated.format !== original.format) throw new Error(`ABMatt changed existing texture ${name}`);
  }
  let animated = patched;
  if (animation) {
  const sampled: ImportedAnimation = { name: animation.name, frames: animation.frames, bones: {} };
  for (const [sourceName, boneData] of Object.entries(animation.bones)) {
    const bone: any = boneNamed(next.bones.slice(model.bones.length).filter((b: any) => b.name !== placement) as any[], sourceName);
    if (!bone) throw new Error(`Cannot match imported bone ${sourceName}; model bones: ${next.bones.slice(model.bones.length).map((b: any) => b.name).join(", ")}`);
    const rest = new Matrix4().compose(
      new Vector3(...bone.trans),
      new Quaternion().setFromEuler(new Euler(...bone.rot.map((v: number) => v * Math.PI / 180), "ZYX")),
      new Vector3(...bone.scale),
    );
    sampled.bones[bone.name] = { frames: boneData.frames.map((elements) => {
      if (elements.length !== 16 || !elements.every(Number.isFinite)) throw new Error(`Invalid animation matrix for ${sourceName}`);
      const position = new Vector3(), rotation = new Quaternion(), scale = new Vector3();
      rest.clone().multiply(new Matrix4().fromArray(elements)).decompose(position, rotation, scale);
      const angles = new Euler().setFromQuaternion(rotation, "ZYX");
      return [scale.x, scale.y, scale.z, angles.x * 180 / Math.PI, angles.y * 180 / Math.PI, angles.z * 180 / Math.PI, position.x, position.y, position.z];
    }) };
  }
  animated = await attachCHR0(patched, sampled);
  }
  return shapeAnimation ? attachSHP0(animated, shapeAnimation, shapeControllers, dir) : animated;
}

const center = (piece: any) => piece.min.map((v: number, i: number) => (v + piece.max[i]) / 2);

// The object the editor shows as selected: its exact triangles when given (they stay the same even
// after moving it next to another object), otherwise the piece nearest to `sourceCenter`.
function selectPiece(part: any, sourceCenter: number[], triangles?: number[] | null) {
  if (triangles?.length) {
    if (!triangles.every((t) => Number.isInteger(t) && t >= 0 && t < part.triangles)) throw new Error("Invalid model object selection");
    return { triangles: [...new Set(triangles)].sort((a, b) => a - b) };
  }
  return polygonPieces(part).pieces.reduce((best: any, p: any) => distance2(center(p), sourceCenter) < distance2(center(best), sourceCenter) ? p : best);
}

// "0-12,40-41,55" <-> [0..12, 40, 41, 55]
export function parseTriangleRanges(text: string | null) {
  if (!text) return null;
  const out: number[] = [];
  for (const part of text.split(",")) {
    const [a, b] = part.split("-").map(Number);
    if (!Number.isInteger(a) || (b !== undefined && !Number.isInteger(b)) || (b ?? a) < a || (b ?? a) - a > 200000) throw new Error("Invalid triangle list");
    for (let t = a; t <= (b ?? a); t++) out.push(t);
  }
  return out;
}
const distance2 = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + (v - b[i]) ** 2, 0);

// Finds the chosen triangles again in ABMatt's Collada export. The export holds bind-pose world
// positions written with float error (about 0.002), so vertices are compared with a tolerance:
// rounding to a fixed grid splits values that sit on a grid boundary.
const MATCH_TOLERANCE = 0.05;
export function triangleMatcher(triangles: number[][][]) {
  const cellOf = (points: number[][]) => [0, 1, 2].map((axis) => Math.floor((points[0][axis] + points[1][axis] + points[2][axis]) / 3));
  const cells = new Map<string, number[][][]>();
  let left = 0;
  for (const points of triangles) {
    const key = cellOf(points).join(",");
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push(points);
    left++;
  }
  const near = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) <= MATCH_TOLERANCE && Math.abs(a[1] - b[1]) <= MATCH_TOLERANCE && Math.abs(a[2] - b[2]) <= MATCH_TOLERANCE;
  const same = (a: number[][], b: number[][]) => {
    const used = [false, false, false];
    return a.every((p) => {
      const i = b.findIndex((q, k) => !used[k] && near(p, q));
      if (i < 0) return false;
      used[i] = true;
      return true;
    });
  };
  return {
    // Consumes one wanted triangle equal to `points`; false when none is left.
    take(points: number[][]) {
      const [x, y, z] = cellOf(points);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const list = cells.get(`${x + dx},${y + dy},${z + dz}`);
        const i = list?.findIndex((candidate) => same(points, candidate)) ?? -1;
        if (i >= 0) { list!.splice(i, 1); left--; return true; }
      }
      return false;
    },
    get left() { return left; },
  };
}
const trianglePoints = (positions: ArrayLike<number>, t: number) =>
  Array.from({ length: 3 }, (_, k) => Array.from({ length: 3 }, (_, c) => positions[t * 9 + k * 3 + c]));
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// `positions` are the polygon's bind-pose world positions (see worldPositions).
export function duplicateInDae(xml: string, name: string, positions: ArrayLike<number>, selected: any, delta: number[]) {
  const geo = new RegExp(`<geometry\\b[^>]*name="${escapeRe(name)}"[\\s\\S]*?<\\/geometry>`);
  const found = xml.match(geo);
  if (!found) throw new Error(`ABMatt did not export polygon ${name}`);
  let body = found[0];
  const posId = `${name}-POSITION`;
  const sourceRe = new RegExp(`<source id="${escapeRe(posId)}">[\\s\\S]*?<\\/source>`);
  const sourceMatch = body.match(sourceRe);
  if (!sourceMatch) throw new Error("DAE position source missing");
  const floatRe = new RegExp(`(<float_array id="${escapeRe(posId)}-array" count=")(\\d+)(">)([\\s\\S]*?)(<\\/float_array>)`);
  const floats = sourceMatch[0].match(floatRe);
  if (!floats) throw new Error("DAE position array missing");
  const coords = floats[4].trim().split(/\s+/).map(Number);
  if (coords.length !== Number(floats[2]) || coords.length % 3) throw new Error("Invalid DAE positions");
  const trisRe = /<triangles\b[^>]*count="\d+"[^>]*>[\s\S]*?<\/triangles>/;
  const trisMatch = body.match(trisRe);
  if (!trisMatch) throw new Error("DAE triangle list missing");
  let tris = trisMatch[0];
  const inputs = [...tris.matchAll(/<input\b[^>]*semantic="([^"]+)"[^>]*offset="(\d+)"[^>]*\/>/g)];
  const vertex = inputs.find((m) => m[1] === "VERTEX");
  if (!vertex) throw new Error("DAE vertex indices missing");
  const stride = Math.max(...inputs.map((m) => Number(m[2]))) + 1, vertexOffset = Number(vertex[2]);
  const pMatch = tris.match(/(<p>)([\s\S]*?)(<\/p>)/);
  if (!pMatch) throw new Error("DAE polygon index list missing");
  const indices = pMatch[2].trim().split(/\s+/).map(Number);
  if (indices.length % (stride * 3)) throw new Error("Invalid DAE polygon indices");
  const wanted = triangleMatcher(selected.triangles.map((t: number) => trianglePoints(positions, t)));
  const chosen: number[][] = [];
  for (let t = 0; t < indices.length / (stride * 3) && wanted.left; t++) {
    const tuple = indices.slice(t * stride * 3, (t + 1) * stride * 3);
    const points = Array.from({ length: 3 }, (_, k) => {
      const i = tuple[k * stride + vertexOffset] * 3;
      return coords.slice(i, i + 3);
    });
    if (wanted.take(points)) chosen.push(tuple);
  }
  if (chosen.length !== selected.triangles.length) throw new Error(`Could not match all selected triangles (${chosen.length}/${selected.triangles.length})`);
  const newIndices = new Map<number, number>(), appended: number[] = [];
  const copies = chosen.flatMap((tuple) => {
    const copy = tuple.slice();
    for (let k = 0; k < 3; k++) {
      const offset = k * stride + vertexOffset, old = copy[offset];
      if (!newIndices.has(old)) {
        const next = (coords.length + appended.length) / 3;
        newIndices.set(old, next);
        for (let c = 0; c < 3; c++) appended.push(coords[old * 3 + c] + delta[c]);
      }
      copy[offset] = newIndices.get(old)!;
    }
    return copy;
  });
  let source = sourceMatch[0].replace(floatRe, (_m, a, _count, b, values, end) => `${a}${coords.length + appended.length}${b}${values.trim()} ${appended.join(" ")}${end}`);
  source = source.replace(/(<accessor\b[^>]*count=")(\d+)(")/, (_m, a, old, b) => `${a}${Number(old) + newIndices.size}${b}`);
  body = body.replace(sourceMatch[0], source);
  tris = tris.replace(/(<triangles\b[^>]*count=")(\d+)(")/, (_m, a, old, b) => `${a}${Number(old) + chosen.length}${b}`);
  tris = tris.replace(pMatch[0], `${pMatch[1]}${pMatch[2].trim()} ${copies.join(" ")}${pMatch[3]}`);
  body = body.replace(trisMatch[0], tris);
  return xml.replace(found[0], body);
}

export function deleteFromDae(xml: string, name: string, positions: ArrayLike<number>, selected: any) {
  const geo = new RegExp(`<geometry\\b[^>]*name="${escapeRe(name)}"[\\s\\S]*?<\\/geometry>`);
  const found = xml.match(geo);
  if (!found) throw new Error(`ABMatt did not export polygon ${name}`);
  const body = found[0];
  const posId = `${name}-POSITION`;
  const floats = body.match(new RegExp(`<float_array id="${escapeRe(posId)}-array"[^>]*>([\\s\\S]*?)<\\/float_array>`));
  const trisMatch = body.match(/<triangles\b[^>]*count="\d+"[^>]*>[\s\S]*?<\/triangles>/);
  if (!floats || !trisMatch) throw new Error("DAE polygon data missing");
  const coords = floats[1].trim().split(/\s+/).map(Number), tris = trisMatch[0];
  const inputs = [...tris.matchAll(/<input\b[^>]*semantic="([^"]+)"[^>]*offset="(\d+)"[^>]*\/>/g)];
  const vertex = inputs.find((m) => m[1] === "VERTEX"), pMatch = tris.match(/(<p>)([\s\S]*?)(<\/p>)/);
  if (!vertex || !pMatch) throw new Error("DAE triangle indices missing");
  const stride = Math.max(...inputs.map((m) => Number(m[2]))) + 1, vertexOffset = Number(vertex[2]);
  const indices = pMatch[2].trim().split(/\s+/).map(Number);
  const wanted = triangleMatcher(selected.triangles.map((t: number) => trianglePoints(positions, t)));
  const keep: number[] = [];
  let removed = 0;
  for (let t = 0; t < indices.length / (stride * 3); t++) {
    const tuple = indices.slice(t * stride * 3, (t + 1) * stride * 3);
    const points = Array.from({ length: 3 }, (_, k) => coords.slice(tuple[k * stride + vertexOffset] * 3, tuple[k * stride + vertexOffset] * 3 + 3));
    if (wanted.left && wanted.take(points)) removed++;
    else keep.push(...tuple);
  }
  if (removed !== selected.triangles.length) throw new Error(`Could not match all selected triangles (${removed}/${selected.triangles.length})`);
  if (!keep.length) throw new Error("This model polygon has only one object; ABMatt cannot remove its final faces");
  const changed = tris.replace(/(<triangles\b[^>]*count=")\d+(")/, (_match, start, end) => `${start}${keep.length / (stride * 3)}${end}`)
    .replace(pMatch[0], `${pMatch[1]}${keep.join(" ")}${pMatch[3]}`);
  return xml.replace(found[0], body.replace(trisMatch[0], changed));
}

// Bind-pose world positions of a parsed MDL0 polygon (single-bound vertices are stored in bone space),
// matching the coordinates ABMatt writes into its Collada export.
export function worldPositions(model: any, part: any) {
  const out = new Float32Array(part.positions.length);
  for (let i = 0; i < part.positions.length / 3; i++) {
    const x = part.positions[i * 3], y = part.positions[i * 3 + 1], z = part.positions[i * 3 + 2];
    const rigid = model.boneMatrix?.get(part.mtx?.[i]);
    const w = rigid !== undefined && part.mtx[i] >= 0 ? model.bones[rigid]?.world : null;
    if (w) {
      out[i * 3] = w[0] * x + w[1] * y + w[2] * z + w[3];
      out[i * 3 + 1] = w[4] * x + w[5] * y + w[6] * z + w[7];
      out[i * 3 + 2] = w[8] * x + w[9] * y + w[10] * z + w[11];
    } else out.set([x, y, z], i * 3);
  }
  return out;
}

const attrRe = (name: string) => new RegExp(`(["#>\\s\\\\/])${escapeRe(name)}(?=[-"<\\s.])`, "g");

// The corners of a polygon that bones move away from where the file stores them, for foreignPartDae: as
// stored, where they are and their normals. only: the triangles to take.
type PosedCorners = { raw: ArrayLike<number>; posed: ArrayLike<number>; normals: Float32Array | null; only?: Set<number> | null };
function posedCorners(model: any, part: any): PosedCorners | null {
  if (part.posed === part.positions) return null;
  const places = new Map<number, number[] | null>();
  const normals: Float32Array | null = part.normals && Float32Array.from(part.normals);
  if (normals) for (let i = 0; i < part.mtx.length; i++) {
    const id = part.mtx[i];
    if (!places.has(id)) places.set(id, invert34(vertexMatrix(model, id, model.pose)));
    const back = places.get(id);
    if (!back) continue;
    const [x, y, z] = normals.subarray(i * 3, i * 3 + 3);
    const n = [0, 1, 2].map((axis) => back[axis] * x + back[4 + axis] * y + back[8 + axis] * z), length = Math.hypot(...n) || 1;
    normals.set(n.map((v) => v / length), i * 3);
  }
  return { raw: part.positions, posed: part.posed, normals };
}

// The file with every bone of a model at the origin, for ABMatt to export the vertices as they are stored.
function withoutBones(data: Uint8Array, model: any) {
  const out = data.slice(), view = new DataView(out.buffer, out.byteOffset, out.byteLength), still = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  for (const bone of model.bones) {
    view.setUint32(bone.offset + 0x14, bone.flags & ~0x1f);
    [1, 1, 1, 0, 0, 0, 0, 0, 0].forEach((value, i) => view.setFloat32(bone.offset + 0x20 + i * 4, value));
    still.forEach((value, i) => { view.setFloat32(bone.offset + 0x70 + i * 4, value); view.setFloat32(bone.offset + 0xa0 + i * 4, value); });
  }
  return out;
}

// Turns ABMatt's Collada export of one polygon from another BRRES into a standalone static mesh
// that can be patched into a course model: the polygon, its materials and its textures get the
// new names, joints are dropped (the export holds bind-pose world positions), only the chosen
// triangles are kept and the positions are moved by `delta`.
export function foreignPartDae(xml: string, materials: Record<string, any>, opts: {
  polygon: string; name: string; materialNames: Record<string, string>; textureNames: Record<string, string>;
  wanted?: number[][][] | null; delta: number[];
  corners?: PosedCorners | null;
}) {
  const geometry = xml.match(new RegExp(`<geometry\\b[^>]*name="${escapeRe(opts.polygon)}"[\\s\\S]*?<\\/geometry>`))?.[0];
  if (!geometry) throw new Error(`ABMatt did not export polygon ${opts.polygon}`);
  const posId = `${opts.polygon}-POSITION`;
  const floatRe = new RegExp(`(<float_array id="${escapeRe(posId)}-array" count=")(\\d+)(">)([\\s\\S]*?)(<\\/float_array>)`);
  const floats = geometry.match(floatRe);
  if (!floats) throw new Error("DAE position array missing");
  const coords = floats[4].trim().split(/\s+/).map(Number);
  if (coords.length !== Number(floats[2]) || coords.length % 3 || !coords.every(Number.isFinite)) throw new Error("Invalid DAE positions");
  const moved: number[] = [], normals: number[] = [], normalId = `${opts.polygon}-NORMAL0`;
  let body = opts.corners ? geometry : geometry.replace(floatRe, (_m, a, count, b, _values, end) =>
    `${a}${count}${b}${coords.map((v, i) => +(v + opts.delta[i % 3]).toFixed(6)).join(" ")}${end}`);
  const wanted = opts.wanted ? triangleMatcher(opts.wanted) : null;
  let kept = 0;
  body = body.replace(/<triangles\b[^>]*>[\s\S]*?<\/triangles>/g, (tris) => {
    const inputs = [...tris.matchAll(/<input\b[^>]*semantic="([^"]+)"[^>]*offset="(\d+)"[^>]*\/>/g)];
    const vertex = inputs.find((m) => m[1] === "VERTEX"), p = tris.match(/(<p>)([\s\S]*?)(<\/p>)/);
    if (!vertex || !p) throw new Error("DAE triangle indices missing");
    const stride = Math.max(...inputs.map((m) => Number(m[2]))) + 1, vertexOffset = Number(vertex[2]);
    const indices = p[2].trim().split(/\s+/).map(Number), keep: number[] = [];
    const normal = inputs.find((m) => m[1] === "NORMAL"), turned = opts.corners?.normals && normal;
    if (opts.corners && indices.length / (stride * 3) !== opts.corners.raw.length / 9) throw new Error("ABMatt exported other triangles than the part has");
    for (let t = 0; t < indices.length / (stride * 3); t++) {
      const tuple = indices.slice(t * stride * 3, (t + 1) * stride * 3);
      if (opts.corners) {
        // Each corner gets a point of its own, where the bones put it.
        const { raw, posed, only } = opts.corners, used = new Set<number>();
        if (only && !only.has(t)) continue;
        for (let k = 0; k < 3; k++) {
          const at = tuple[k * stride + vertexOffset] * 3;
          const corner = [0, 1, 2].find((c) => !used.has(c) && [0, 1, 2].every((axis) => Math.abs(raw[(t * 3 + c) * 3 + axis] - coords[at + axis]) <= MATCH_TOLERANCE));
          if (corner === undefined) throw new Error("ABMatt exported the triangles of this part in another order");
          used.add(corner);
          const from = (t * 3 + corner) * 3;
          tuple[k * stride + vertexOffset] = moved.length / 3;
          for (let axis = 0; axis < 3; axis++) moved.push(posed[from + axis] + opts.delta[axis]);
          if (turned) {
            tuple[k * stride + Number(normal![2])] = normals.length / 3;
            for (let axis = 0; axis < 3; axis++) normals.push(opts.corners.normals![from + axis]);
          }
        }
        keep.push(...tuple);
        continue;
      }
      if (wanted && !wanted.take(Array.from({ length: 3 }, (_, k) => coords.slice(tuple[k * stride + vertexOffset] * 3, tuple[k * stride + vertexOffset] * 3 + 3)))) continue;
      keep.push(...tuple);
    }
    if (!keep.length) return "";
    kept += keep.length / (stride * 3);
    return tris.replace(/(<triangles\b[^>]*count=")\d+(")/, (_m, a, b) => `${a}${keep.length / (stride * 3)}${b}`)
      .replace(/(<triangles\b[^>]*material=")([^"]+)(")/, (_m, a, mat, b) => `${a}${opts.materialNames[mat] || mat}${b}`)
      .replace(p[0], `${p[1]}${keep.join(" ")}${p[3]}`);
  });
  if (!kept) throw new Error("No triangles of this part were found in the export");
  for (const [id, values] of [[posId, moved], [normalId, normals]] as const) if (values.length) {
    body = body.replace(new RegExp(`(<float_array id="${escapeRe(id)}-array" count=")\\d+(">)[\\s\\S]*?(<\\/float_array>)`), (_m, a, b, end) => `${a}${values.length}${b}${values.map((v) => +v.toFixed(6)).join(" ")}${end}`)
      .replace(new RegExp(`(<accessor source="#${escapeRe(id)}-array" count=")\\d+(")`), (_m, a, b) => `${a}${values.length / 3}${b}`);
  }
  if (wanted?.left) throw new Error("Could not match every triangle of the selected piece");
  body = body.replace(attrRe(opts.polygon), (_m, before) => `${before}${opts.name}`);

  const used = Object.keys(opts.materialNames);
  const block = (tag: string) => xml.match(new RegExp(`<${tag}>[\\s\\S]*?<\\/${tag}>`))?.[0] || "";
  const materialBlocks: string[] = [], effectBlocks: string[] = [], imageBlocks: string[] = [];
  const renameTextures = (text: string) => Object.entries(opts.textureNames)
    .reduce((s, [from, to]) => s.replace(attrRe(from), (_m, before) => `${before}${to}`), text);
  const images = new Set<string>();
  for (const mat of used) {
    const material = block("library_materials").match(new RegExp(`<material\\b[^>]*id="${escapeRe(mat)}"[\\s\\S]*?<\\/material>`))?.[0];
    if (!material) throw new Error(`ABMatt did not export material ${mat}`);
    const effectId = material.match(/<instance_effect url="#([^"]+)"/)?.[1];
    const effect = effectId && block("library_effects").match(new RegExp(`<effect\\b[^>]*id="${escapeRe(effectId)}"[\\s\\S]*?<\\/effect>`))?.[0];
    if (!effect) throw new Error(`ABMatt did not export the effect of ${mat}`);
    for (const m of effect.matchAll(/<surface\b[^>]*>\s*<init_from>([^<]+)-image<\/init_from>/g)) images.add(m[1]);
    const renamed = opts.materialNames[mat];
    const rename = (text: string) => text.replace(attrRe(effectId), (_m, before) => `${before}${renamed}-fx`).replace(attrRe(mat), (_m, before) => `${before}${renamed}`);
    materialBlocks.push(rename(material));
    effectBlocks.push(renameTextures(rename(effect)));
  }
  for (const image of images) {
    const found = block("library_images").match(new RegExp(`<image\\b[^>]*id="${escapeRe(image)}-image"[\\s\\S]*?<\\/image>`))?.[0];
    if (!found) throw new Error(`ABMatt did not export texture ${image}`);
    const to = opts.textureNames[image] || image;
    imageBlocks.push(found.replace(/<init_from>[^<]*<\/init_from>/, `<init_from>maps/${to}.png</init_from>`).replace(attrRe(image), (_m, before) => `${before}${to}`));
  }
  const bindings = used.map((mat) => `<instance_material symbol="${opts.materialNames[mat]}" target="#${opts.materialNames[mat]}"/>`).join("");
  const out = [
    `<?xml version='1.0' encoding='UTF-8'?>`,
    `<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">`,
    block("asset"),
    `<library_images>${imageBlocks.join("")}</library_images>`,
    `<library_materials>${materialBlocks.join("")}</library_materials>`,
    `<library_effects>${effectBlocks.join("")}</library_effects>`,
    `<library_geometries>${body}</library_geometries>`,
    `<library_visual_scenes><visual_scene id="part-scene" name="part"><node id="${opts.name}" name="${opts.name}" sid="${opts.name}">`,
    `<instance_geometry url="#${opts.name}-lib"><bind_material><technique_common>${bindings}</technique_common></bind_material></instance_geometry>`,
    `</node></visual_scene></library_visual_scenes>`,
    `<scene><instance_visual_scene url="#part-scene"/></scene>`,
    `</COLLADA>`,
  ].join("\n");

  const json: Record<string, any> = {};
  for (const mat of used) {
    const source = materials[mat];
    if (!source) continue;
    const copy = JSON.parse(JSON.stringify(source));
    if (copy.settings) copy.settings.name = opts.materialNames[mat];
    for (const layer of copy.layers || []) if (layer?.name) layer.name = opts.textureNames[layer.name] || layer.name;
    for (const frame of copy.pat0?.frames || []) if (frame?.texture) frame.texture = opts.textureNames[frame.texture] || frame.texture;
    copy.polygons = { [opts.name]: source.polygons?.[opts.polygon] || { draw_priority: 0 } };
    json[opts.materialNames[mat]] = copy;
  }
  return { xml: out, json, triangles: kept, textures: [...images] };
}

const uniqueName = (base: string, taken: Set<string>) => {
  // Resource subfiles are staged on Windows before repacking the BRRES.
  // Distinct dictionary names must also be distinct on that filesystem.
  const folded = new Set([...taken].map((name) => name.toLowerCase()));
  let name = base, n = 2;
  while (folded.has(name.toLowerCase())) name = `${base}_${n++}`;
  taken.add(name);
  return name;
};

const sameTexture = (a: any, b: any) => {
  if (!a || !b || a.width !== b.width || a.height !== b.height || a.format !== b.format || a.mipmaps !== b.mipmaps || a.size !== b.size) return false;
  const x = a.reader?.d?.subarray(a.dataOffset, a.offset + a.size), y = b.reader?.d?.subarray(b.dataOffset, b.offset + b.size);
  if (!x || !y || x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
};

// Copies one polygon (or one connected piece of it) from any game BRRES into the course model,
// with its materials (shader, blending, layers) and textures, centred on `target`
// (or at its original coordinates when `target` is null).
export async function importBRRESPart(data: Uint8Array, sourceData: Uint8Array, opts: {
  model: string; part: string; pieceCenter?: number[] | null; target?: number[] | null; tag?: string; triangles?: number[] | null;
}) {
  const exe = abmattPath();
  if (!exe) throw new Error("ABMatt is unavailable. Check the included tools or set MKWII_ABMATT.");
  if (opts.target && (opts.target.length !== 3 || !opts.target.every(Number.isFinite))) throw new Error("Invalid model position");
  if (opts.pieceCenter && (opts.pieceCenter.length !== 3 || !opts.pieceCenter.every(Number.isFinite))) throw new Error("Invalid piece selection");
  data = await paletteInput(data);
  sourceData = await paletteInput(sourceData);
  const source = parseBRRES(sourceData), sourceModel = source.models.find((m: any) => m.name === opts.model);
  const part = sourceModel?.objects.find((o: any) => o.name === opts.part);
  if (!part?.triangles) throw new Error("Source model polygon not found");
  const before = parseBRRES(data), model = before.models.find((m: any) => m.name === "course") || before.models[0];
  if (!model) throw new Error("The track model contains no 3D model");

  // Parts of a skeleton are copied as they are shown, standing still.
  const corners = posedCorners(sourceModel, part);
  const world = corners ? part.posed : worldPositions(sourceModel, part);
  let wanted: number[][][] | null = null, triangles = Array.from({ length: part.triangles }, (_, t) => t);
  if (opts.pieceCenter || opts.triangles?.length) {
    const piece = selectPiece(part, opts.pieceCenter || [0, 0, 0], opts.triangles);
    if (piece.triangles.length < part.triangles) {
      triangles = piece.triangles;
      if (corners) corners.only = new Set(triangles);
      else wanted = triangles.map((t) => trianglePoints(world, t));
    }
  }
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const t of triangles) for (let k = 0; k < 9; k++) {
    const v = world[t * 9 + k], axis = k % 3;
    min[axis] = Math.min(min[axis], v); max[axis] = Math.max(max[axis], v);
  }
  const delta = opts.target ? opts.target.map((v, i) => v - (min[i] + max[i]) / 2) : [0, 0, 0];

  const tag = (opts.tag || opts.model).replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 20) || "part";
  const polygonNames = new Set<string>(model.objects.map((o: any) => o.name));
  const materialNames = new Set<string>(model.materials.map((m: any) => m.name));
  const textureNames = new Set<string>(before.textures.keys());
  const name = uniqueName(`${tag}_${opts.part}`, polygonNames);
  const draws = sourceModel.draws.filter((d: any) => d.object === sourceModel.objects.indexOf(part));
  const materialMap: Record<string, string> = {};
  for (const d of draws) {
    const mat = sourceModel.materials[d.material]?.name;
    if (mat && !materialMap[mat]) materialMap[mat] = uniqueName(`${tag}_${mat}`, materialNames);
  }
  if (!Object.keys(materialMap).length) throw new Error("The source polygon has no material");
  const textureMap: Record<string, string> = {};
  const addTexture = (tex: string) => {
    if (!tex || textureMap[tex] || !source.textures.has(tex)) return;
    // Shared textures that the track already holds unchanged are reused instead of copied.
    textureMap[tex] = sameTexture(source.textures.get(tex), before.textures.get(tex)) ? tex : uniqueName(`${tag}_${tex}`, textureNames);
  };
  for (const mat of Object.keys(materialMap)) {
    for (const layer of sourceModel.materials.find((m: any) => m.name === mat)?.layers || []) addTexture(layer.texture);
  }
  const patternNames = new Set<string>(before.pat.keys()), patterns: any[] = [];
  for (const animation of source.pat.values()) {
    const materials = new Map<string, any>();
    for (const [material, slots] of animation.materials) if (materialMap[material]) {
      for (const slot of slots) for (const key of slot.keys) addTexture(key.texture);
      materials.set(materialMap[material], slots.map((slot: any) => ({ index: slot.index,
        keys: slot.keys.map((key: any) => ({ frame: key.frame, texture: textureMap[key.texture] || key.texture })) })));
    }
    if (materials.size) patterns.push({ ...animation, materials,
      name: uniqueName(`${tag}_${animation.name}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64), patternNames) });
  }

  const dir = await mkdtemp(join(tmpdir(), "mkwii-model-part-"));
  try {
    await writeFile(join(dir, "source.brres"), await staticBRRESModelSource(corners ? withoutBones(sourceData, sourceModel) : sourceData, join(dir, "static-source")));
    await runAbmatt(exe, dir, `convert source.brres to part.dae include ${opts.part}`, "source.brres", false);
    const daeName = existsSync(join(dir, "part.dae")) ? "part" : `part-${opts.model}`;
    if (!existsSync(join(dir, `${daeName}.dae`))) throw new Error(`ABMatt did not export model ${opts.model}`);
    const xml = await readFile(join(dir, `${daeName}.dae`), "utf8");
    const materialJson = existsSync(join(dir, `${daeName}.json`)) ? JSON.parse(await readFile(join(dir, `${daeName}.json`), "utf8")) : {};
    // Texture-swap animations (PAT0) need every frame's texture too.
    for (const mat of Object.keys(materialMap)) for (const frame of materialJson[mat]?.pat0?.frames || []) addTexture(frame.texture);
    const prepared = foreignPartDae(xml, materialJson, { polygon: opts.part, name, materialNames: materialMap, textureNames: textureMap, wanted, delta, corners });
    for (const material of Object.values(prepared.json) as any[]) delete material.pat0;
    const work = join(dir, "work");
    await mkdir(join(work, "maps"), { recursive: true });
    for (const tex of new Set(prepared.textures)) {
      const from = join(dir, `${daeName}_maps`, `${tex}.png`);
      if (!existsSync(from)) throw new Error(`ABMatt did not export texture ${tex}`);
      await copyFile(from, join(work, "maps", `${textureMap[tex] || tex}.png`));
    }
    await writeFile(join(work, "part.dae"), prepared.xml);
    await writeFile(join(work, "part.json"), JSON.stringify(prepared.json, null, 2));
    await writeFile(join(work, "course_model.brres"), await staticBRRESModelSource(data, join(dir, "patch-source")));
    let log = "", patched: Uint8Array;
    if (model.weights.size || hasBRRESModelAnimations(data)) {
      log = await runAbmatt(exe, work, "convert part.dae to imported.brres", null);
      const shared = new Set(Object.entries(textureMap).filter(([from, to]) => from === to && before.textures.has(to)).map(([, to]) => to));
      patched = await mergeWeightedModel(data, new Uint8Array(await readFile(join(work, "imported.brres"))), undefined, [], shared);
    } else {
      log = await runAbmatt(exe, work, "convert part.dae to course_model.brres --patch", "course_model.brres");
      patched = new Uint8Array(await readFile(join(work, "course_model.brres")));
    }
    const imported = await transplantBRRESTextures(sourceData, patched, textureMap, join(dir, "textures"));
    const protectedTextures = await preserveExistingBRRESTextures(data, imported, join(dir, "existing-textures"));
    const result = await preserveBRRESPatterns(data, protectedTextures, join(dir, "patterns"), patterns);
    const after = parseBRRES(result), next = after.models.find((m: any) => m.name === model.name);
    const added = next?.objects.find((o: any) => o.name === name);
    if (!next || !added || next.objects.length !== model.objects.length + 1) throw new Error(`ABMatt did not add the model part: ${log.slice(-600)}`);
    for (const old of model.objects) {
      const updated = next.objects.find((o: any) => o.name === old.name);
      if (!updated || updated.triangles !== old.triangles) throw new Error(`ABMatt changed existing model object ${old.name}`);
    }
    for (const [texName, original] of before.textures) {
      const updated = after.textures.get(texName);
      if (!updated || updated.format !== original.format || updated.width !== original.width) throw new Error(`ABMatt changed existing texture ${texName}`);
    }
    return { data: result, name };
  } finally {
    const base = resolve(tmpdir()) + sep;
    if (!resolve(dir).startsWith(base)) throw new Error("Unsafe temporary directory cleanup path");
    await rm(dir, { recursive: true, force: true });
  }
}

async function runAbmatt(exe: string, dir: string, command: string, source: string | null, overwrite = true) {
  await writeFile(join(dir, "commands.txt"), command + "\n");
  // Exports run without -o so ABMatt never re-saves (and possibly fails to repack) the source file.
  const child = Bun.spawn([exe, ...(source ? ["-b", source] : []), ...(overwrite ? ["-o"] : []), "-f", "commands.txt"], { cwd: dir, env: process.env, stdout: "pipe", stderr: "pipe", windowsHide: true });
  const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if (code !== 0) throw new Error(`ABMatt failed: ${(out + "\n" + err).trim().slice(-600)}`);
  return (out + "\n" + err).trim();
}

export async function duplicateBRRESModel(data: Uint8Array, modelName: string, partName: string, sourceCenter: number[], delta: number[], triangles: number[] | null = null) {
  const exe = abmattPath();
  if (!exe) throw new Error("ABMatt is unavailable. Check the included tools or set MKWII_ABMATT.");
  if (![...sourceCenter, ...delta].every(Number.isFinite) || sourceCenter.length !== 3 || delta.length !== 3) throw new Error("Invalid model position");
  data = await paletteInput(data);
  const before = parseBRRES(data), model = before.models.find((m: any) => m.name === modelName);
  const part = model?.objects.find((o: any) => o.name === partName);
  if (!part?.triangles) throw new Error("Model polygon not found");
  const selected = selectPiece(part, sourceCenter, triangles);
  if (!selected?.triangles.length) throw new Error("Model object not found");
  const dir = await mkdtemp(join(tmpdir(), "mkwii-model-"));
  try {
    await writeFile(join(dir, "course_model.brres"), await staticBRRESModelSource(data, join(dir, "patch-source")));
    await runAbmatt(exe, dir, `convert course_model.brres to scene.dae include ${partName}`, "course_model.brres");
    const xml = await readFile(join(dir, "scene.dae"), "utf8");
    await writeFile(join(dir, "scene.dae"), duplicateInDae(xml, partName, worldPositions(model, part), selected, delta));
    await copyFile(join(dir, "course_model.brres"), join(dir, "course_model-edited.brres"));
    await runAbmatt(exe, dir, `convert scene.dae to course_model-edited.brres include ${partName} --patch`, "course_model-edited.brres");
    const patched = new Uint8Array(await readFile(join(dir, "course_model-edited.brres")));
    const protectedTextures = await preserveExistingBRRESTextures(data, patched, join(dir, "existing-textures"));
    const result = await preserveBRRESPatterns(data, protectedTextures, join(dir, "patterns"));
    const after = parseBRRES(result), next = after.models.find((m: any) => m.name === modelName);
    if (!next || next.objects.length !== model.objects.length || after.textures.size !== before.textures.size) throw new Error("ABMatt changed the model structure unexpectedly");
    for (const old of model.objects) {
      const updated = next.objects.find((o: any) => o.name === old.name);
      const expected = old.triangles + (old.name === partName ? selected.triangles.length : 0);
      if (!updated || updated.triangles !== expected || (!!updated.colors !== !!old.colors)) throw new Error(`ABMatt changed ${old.name} unexpectedly (triangles ${old.triangles} → ${updated?.triangles}, expected ${expected}; colors ${!!old.colors} → ${!!updated?.colors})`);
    }
    for (const [name, original] of before.textures) {
      const updated = after.textures.get(name);
      if (!updated || updated.format !== original.format || updated.mipmaps !== original.mipmaps) throw new Error(`ABMatt changed texture ${name}`);
    }
    return result;
  } finally {
    const base = resolve(tmpdir()) + sep;
    if (!resolve(dir).startsWith(base)) throw new Error("Unsafe temporary directory cleanup path");
    await rm(dir, { recursive: true, force: true });
  }
}

export async function deleteBRRESModel(data: Uint8Array, modelName: string, partName: string, sourceCenter: number[], triangles: number[] | null = null) {
  const exe = abmattPath();
  if (!exe) throw new Error("ABMatt is required for model deletion");
  if (sourceCenter.length !== 3 || !sourceCenter.every(Number.isFinite)) throw new Error("Invalid model selection");
  data = await paletteInput(data);
  const before = parseBRRES(data), model = before.models.find((m: any) => m.name === modelName);
  const part = model?.objects.find((o: any) => o.name === partName);
  if (!part?.triangles) throw new Error("Model polygon not found");
  const selected = selectPiece(part, sourceCenter, triangles);
  // In the file itself when there is room: ABMatt writes the whole model again, and refuses one with a skeleton.
  const direct = removeBRRESTriangles(data, modelName, partName, selected.triangles);
  if (direct) return direct;
  if (model.weights.size) throw new Error("This piece cannot be taken out of a model with a skeleton: delete the whole model instead");
  const dir = await mkdtemp(join(tmpdir(), "mkwii-model-delete-"));
  try {
    await writeFile(join(dir, "course_model.brres"), await staticBRRESModelSource(data, join(dir, "patch-source")));
    await runAbmatt(exe, dir, `convert course_model.brres to scene.dae include ${partName}`, "course_model.brres");
    const xml = await readFile(join(dir, "scene.dae"), "utf8");
    await writeFile(join(dir, "scene.dae"), deleteFromDae(xml, partName, worldPositions(model, part), selected));
    await copyFile(join(dir, "course_model.brres"), join(dir, "course_model-edited.brres"));
    await runAbmatt(exe, dir, `convert scene.dae to course_model-edited.brres include ${partName} --patch`, "course_model-edited.brres");
    const patched = new Uint8Array(await readFile(join(dir, "course_model-edited.brres")));
    const protectedTextures = await preserveExistingBRRESTextures(data, patched, join(dir, "existing-textures"));
    const result = await preserveBRRESPatterns(data, protectedTextures, join(dir, "patterns"));
    const after = parseBRRES(result), next = after.models.find((m: any) => m.name === modelName);
    if (!next || next.objects.length !== model.objects.length || after.textures.size !== before.textures.size) throw new Error("ABMatt changed the model structure unexpectedly");
    for (const old of model.objects) {
      const updated = next.objects.find((o: any) => o.name === old.name);
      const expected = old.triangles - (old.name === partName ? selected.triangles.length : 0);
      if (!updated || updated.triangles !== expected) throw new Error(`ABMatt changed ${old.name} unexpectedly`);
    }
    for (const [name, original] of before.textures) {
      const updated = after.textures.get(name);
      if (!updated || updated.format !== original.format || updated.mipmaps !== original.mipmaps) throw new Error(`ABMatt changed texture ${name}`);
    }
    return result;
  } finally {
    const base = resolve(tmpdir()) + sep;
    if (!resolve(dir).startsWith(base)) throw new Error("Unsafe temporary directory cleanup path");
    await rm(dir, { recursive: true, force: true });
  }
}

// Exports a BRRES model as Collada (.dae) or Wavefront (.obj) with its textures, through ABMatt.
// Writes the model file at `destination` and its textures/material files beside it.
export async function exportBRRESModel(data: Uint8Array, destination: string) {
  const exe = abmattPath();
  if (!exe) throw new Error("ABMatt is unavailable. Check the included tools or set MKWII_ABMATT.");
  const extension = extname(destination).toLowerCase();
  if (extension !== ".dae" && extension !== ".obj") throw new Error("Choose a .dae or .obj file");
  data = await paletteInput(data);
  const stem = basename(destination, extension).replace(/[^a-zA-Z0-9_-]/g, "_") || "course_model";
  const dir = await mkdtemp(join(tmpdir(), "mkwii-model-export-"));
  try {
    await writeFile(join(dir, "source.brres"), await staticBRRESModelSource(data, join(dir, "static-source")));
    await runAbmatt(exe, dir, `convert source.brres to ${stem}${extension}`, "source.brres", false);
    const produced = (await readdir(dir)).filter((name) => name !== "source.brres" && name !== "commands.txt" && name !== "static-source");
    if (!produced.some((name) => name.toLowerCase().endsWith(extension))) throw new Error("ABMatt did not export the model");
    const target = dirname(resolve(destination));
    await mkdir(target, { recursive: true });
    for (const name of produced) await cp(join(dir, name), join(target, name), { recursive: true });
    return produced;
  } finally {
    const base = resolve(tmpdir()) + sep;
    if (!resolve(dir).startsWith(base)) throw new Error("Unsafe temporary directory cleanup path");
    await rm(dir, { recursive: true, force: true });
  }
}

// "-s 1 1 1 -bm 0.5 grass.png" → "grass.png": the file name after the options of an MTL map statement.
export function mtlImageName(args: string) {
  const tokens = stripOBJComment(args).trim().split(/\s+/);
  let i = 0;
  while (i < tokens.length - 1 && /^-[a-z]/i.test(tokens[i])) {
    const option = tokens[i++].toLowerCase();
    const values = ["-o", "-s", "-t"].includes(option) ? 3 : option === "-mm" ? 2 : 1;
    // The first value is always taken; the optional ones only when they are numbers.
    for (let n = 0; n < values && i < tokens.length - 1 && (n === 0 || /^[-+]?(\d|\.\d)/.test(tokens[i])); n++) i++;
  }
  return tokens.slice(i).join(" ");
}

// OBJ/MTL comments can follow a directive. A quoted filename may itself
// contain '#', and Windows paths retain their literal backslashes.
export function stripOBJComment(line: string) {
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) { if (ch === quote) quote = ""; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i).trimEnd();
  }
  return line;
}

// Finds the files an OBJ refers to. Exporters often write absolute paths of the author's computer
// or paths outside the model's folder, so these are looked up by name in the folder and its
// subfolders (two levels). Nothing outside the model's folder is read.
export function resourceFinder(root: string) {
  let byName: Map<string, string> | null = null;
  const index = async () => {
    const found = new Map<string, string>();
    let queue = [root], budget = 5000;
    for (let depth = 0; depth <= 2 && queue.length; depth++) {
      const next: string[] = [];
      for (const folder of queue) for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
        if (--budget < 0) return found;
        const path = join(folder, entry.name);
        if (entry.isFile() && !found.has(entry.name.toLowerCase())) found.set(entry.name.toLowerCase(), path);
        else if (entry.isDirectory()) next.push(path);
      }
      queue = next;
    }
    return found;
  };
  return async (reference: string) => {
    const name = reference.trim().replace(/^"(.*)"$/, "$1");
    if (!name) return null;
    const direct = resolve(root, name), inside = relative(root, direct);
    if (inside && !inside.startsWith("..") && !isAbsolute(inside) && (await stat(direct).catch(() => null))?.isFile()) return direct;
    byName ??= await index();
    return byName.get(name.split(/[\\/]/).pop()!.toLowerCase()) || null;
  };
}

export async function importOBJModel(data: Uint8Array, objPath: string, target: number[], warnings: string[] = []) {
  const exe = abmattPath();
  if (!exe) throw new Error("ABMatt is unavailable. Check the included tools or set MKWII_ABMATT.");
  if (!objPath || extname(objPath).toLowerCase() !== ".obj" || target.length !== 3 || !target.every(Number.isFinite)) throw new Error("Invalid OBJ import parameters");
  data = await paletteInput(data);
  const before = parseBRRES(data);
  const model = before.models.find((m: any) => m.name === "course") || before.models[0];
  if (!model) throw new Error("The track model contains no 3D model");
  const source = await readFile(objPath, "utf8");
  let lines = source.split(/\r?\n/).map((line) => stripOBJComment(line).trim());
  const vertexColors = lines.some((line) => /^v\s/.test(line) && line.split(/\s+#/)[0].split(/\s+/).length >= 7);
  const vertices: number[][] = [];
  for (const line of lines) if (/^v\s/.test(line)) {
    const coords = line.trim().split(/\s+/).slice(1, 4).map(Number);
    if (coords.length !== 3 || !coords.every(Number.isFinite)) throw new Error("OBJ has an invalid vertex");
    vertices.push(coords);
  }
  if (!vertices.length || !lines.some((line) => /^f\s/.test(line))) throw new Error("OBJ must contain vertices and faces");
  lines = normalizeOBJFaces(lines, vertices);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const vertex of vertices) for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], vertex[i]); max[i] = Math.max(max[i], vertex[i]); }
  const longest = Math.max(...max.map((v, i) => v - min[i]));
  const scale = longest > 0 && longest < 100 ? 500 / longest : 1;
  const oldNames = new Set<string>(model.objects.map((o: any) => o.name));
  const stem = basename(objPath, extname(objPath)).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 24) || "Imported";
  const unique = uniqueName(stem, oldNames);
  const dir = await mkdtemp(join(tmpdir(), "mkwii-obj-import-"));
  try {
    const findResource = resourceFinder(dirname(resolve(objPath)));
    const materialFiles: string[] = [];
    for (const line of lines) if (/^mtllib\s+/i.test(line)) {
      const rest = line.trim().slice(6).trim();
      // One file name that contains spaces, or several file names.
      const whole = rest && await findResource(rest);
      for (const name of whole ? [rest] : rest.split(/\s+/).filter(Boolean)) {
        const found = whole || await findResource(name);
        if (!found) warnings.push(`Material file ${name} was not found in the model's folder: its materials are imported without textures`);
        else if (!materialFiles.includes(found)) materialFiles.push(found);
      }
    }
    // Only the diffuse image (and its alpha) is used: other maps (bump, specular…) have no Wii equivalent here.
    const defined = new Set<string>(), copies = new Map<string, string>();
    const materialNames = new Set<string>(model.materials.map((m: any) => m.name));
    const textureNames = new Set<string>(before.textures.keys());
    const materialMap = new Map<string, string>();
    const renameMaterial = (name: string) => {
      if (!materialMap.has(name)) materialMap.set(name, uniqueName(`${unique}_${name.replace(/[^A-Za-z0-9_-]/g, "_")}`, materialNames));
      return materialMap.get(name)!;
    };
    for (const [index, materialPath] of materialFiles.entries()) {
      const material: string[] = [];
      const findMaterialResource = resourceFinder(dirname(materialPath));
      let color = [1, 1, 1], alpha = 1, diffuse = false, materialName = "";
      const finishMaterial = async () => {
        if (!materialName || diffuse) return;
        const texture = uniqueName(`${renameMaterial(materialName)}_color`, textureNames);
        await writeFile(join(dir, `${texture}.png`), solidTexturePNG([...color, alpha]));
        material.push(`map_Kd ${texture}.png`);
      };
      for (const line of (await readFile(materialPath, "utf8")).split(/\r?\n/).map(stripOBJComment)) {
        const newmtl = line.match(/^\s*newmtl\s+(.+?)\s*$/i);
        if (newmtl) {
          await finishMaterial();
          materialName = newmtl[1]; defined.add(materialName); color = [1, 1, 1]; alpha = 1; diffuse = false;
          material.push(`newmtl ${renameMaterial(materialName)}`); continue;
        }
        const kd = line.match(/^\s*Kd\s+([\d.eE+-]+)\s+([\d.eE+-]+)\s+([\d.eE+-]+)/i);
        if (kd && kd.slice(1).map(Number).every(Number.isFinite)) color = kd.slice(1).map(Number);
        const opacity = line.match(/^\s*(d|Tr)\s+([\d.eE+-]+)/i);
        if (opacity && Number.isFinite(Number(opacity[2]))) alpha = opacity[1].toLowerCase() === "tr" ? 1 - Number(opacity[2]) : Number(opacity[2]);
        const map = line.match(/^\s*(map_\w+|bump|disp|decal|refl|norm)\s+(.+?)\s*$/i);
        if (!map) { material.push(line); continue; }
        const command = map[1].toLowerCase();
        if (command !== "map_kd" && command !== "map_d") continue;
        const imageName = mtlImageName(map[2]);
        const imagePath = await findMaterialResource(imageName) || await findResource(imageName);
        if (!imagePath) {
          if (command === "map_kd") warnings.push(`Texture ${imageName} was not found in the model's folder`);
          continue;
        }
        let copy = copies.get(imagePath);
        if (!copy) {
          const extension = extname(imagePath);
          copy = uniqueName(`${unique}_${basename(imagePath, extension).replace(/[^A-Za-z0-9_-]/g, "_")}`, textureNames) + extension;
          copies.set(imagePath, copy);
          await copyFile(imagePath, join(dir, copy));
        }
        material.push(`${command === "map_kd" ? "map_Kd" : "map_d"} ${copy}`);
        if (command === "map_kd") diffuse = true;
      }
      await finishMaterial();
      await writeFile(join(dir, `material_${index}.mtl`), material.join("\n"));
    }
    const hasMaterial = lines.some((line) => /^usemtl\s+/i.test(line));
    // Materials the OBJ uses but no material file defines become plain white.
    const fallback = new Set(hasMaterial ? [] : ["imported"]);
    for (const line of lines) if (/^usemtl\s+/i.test(line)) {
      const name = line.trim().slice(6).trim();
      if (name && !defined.has(name)) fallback.add(name);
    }
    if (fallback.size) {
      const white = uniqueName(`${unique}_white`, textureNames) + ".png";
      await writeFile(join(dir, white), solidTexturePNG([1, 1, 1, 1]));
      await writeFile(join(dir, "material_fallback.mtl"), [...fallback].map((name) => `newmtl ${renameMaterial(name)}\nKd 1 1 1\nmap_Kd ${white}\n`).join(""));
    }
    let vertexIndex = 0, materialGroup = 0;
    const groupNames = new Set<string>(model.objects.map((o: any) => o.name)); groupNames.add(unique);
    const importedMtls = materialFiles.map((_, i) => `material_${i}.mtl`);
    if (fallback.size) importedMtls.push("material_fallback.mtl");
    const output = [`mtllib ${importedMtls.join(" ")}`, `o ${unique}`];
    if (!hasMaterial) output.push(`usemtl ${renameMaterial("imported")}`);
    for (const line of lines) {
      // Loose lines and points draw nothing, and ABMatt cannot read them.
      if (/^(mtllib|o|g|l|p)\s+/i.test(line)) continue;
      if (/^v\s/.test(line)) {
        const v = vertices[vertexIndex++];
        const color = vertexColors ? line.split(/\s+#/)[0].split(/\s+/).slice(4, 8).map(Number) : [];
        if (!color.every(Number.isFinite)) throw new Error("OBJ has an invalid vertex colour");
        output.push(`v ${v.map((value, i) => ((value - (min[i] + max[i]) / 2) * scale + target[i]).toFixed(6)).join(" ")}${color.length >= 3 ? " " + color.join(" ") : ""}`);
      } else if (/^usemtl\s+/i.test(line)) {
        // ABMatt assigns one material to an entire OBJ group. Without a new
        // group here, its last usemtl silently recolours all previous faces.
        output.push(`o ${materialGroup++ ? uniqueName(`${unique}_${materialGroup}`, groupNames) : unique}`);
        output.push(`usemtl ${renameMaterial(line.trim().slice(6).trim())}`);
      }
      else output.push(line);
    }
    await writeFile(join(dir, "import.obj"), output.join("\n"));
    if (vertexColors) {
      const mats: { name: string; texture: string }[] = [];
      for (const file of importedMtls) for (const line of (await readFile(join(dir, file), "utf8")).split(/\r?\n/)) {
        if (/^newmtl\s+/.test(line)) mats.push({ name: line.slice(7).trim(), texture: "" });
        else if (/^map_Kd\s+/.test(line) && mats.length) mats[mats.length - 1].texture = line.slice(7).trim();
      }
      await writeFile(join(dir, "import.dae"), vertexColoredOBJToDAE(output, mats, unique));
    }
    await writeFile(join(dir, "course_model.brres"), await staticBRRESModelSource(data, join(dir, "patch-source")));
    // Build/export the imported materials on their own first. The resulting
    // import.json pins their shaders and texture bindings: ABMatt's patch mode
    // otherwise copies a similarly named course (or earlier imported) material.
    const importFile = vertexColors ? "import.dae" : "import.obj";
    await runAbmatt(exe, dir, `convert ${importFile} to imported.brres`, null);
    const standalone = await preserveImportedImageAlpha(new Uint8Array(await readFile(join(dir, "imported.brres"))), dir, join(dir, "image-alpha"), exe);
    await writeFile(join(dir, "imported.brres"), standalone);
    await runAbmatt(exe, dir, "convert imported.brres to prepared.dae", "imported.brres", false);
    await copyFile(join(dir, "prepared.json"), join(dir, "import.json"));
    let patched: Uint8Array;
    if (model.weights.size || hasBRRESModelAnimations(data)) {
      // ABMatt's patcher cannot safely round-trip skin weights and SHP0.
      // Convert only the new geometry, then merge its indexed MDL0 buffers.
      patched = await mergeWeightedModel(data, standalone);
    } else {
      await runAbmatt(exe, dir, `convert ${importFile} to course_model.brres --patch`, "course_model.brres");
      patched = new Uint8Array(await readFile(join(dir, "course_model.brres")));
    }
    const withImported = await preserveExistingBRRESTextures(standalone, patched, join(dir, "imported-textures"));
    const protectedTextures = await preserveExistingBRRESTextures(data, withImported, join(dir, "existing-textures"));
    const result = await preserveBRRESPatterns(data, protectedTextures, join(dir, "patterns"));
    const after = parseBRRES(result), next = after.models.find((m: any) => m.name === model.name);
    if (!next || next.objects.length <= model.objects.length) throw new Error("ABMatt did not add the OBJ geometry");
    for (const old of model.objects) {
      const updated = next.objects.find((o: any) => o.name === old.name);
      if (!updated || updated.triangles !== old.triangles) throw new Error(`ABMatt changed existing model object ${old.name}`);
    }
    for (const [name, original] of before.textures) {
      const updated = after.textures.get(name);
      if (!updated || updated.format !== original.format) throw new Error(`ABMatt changed existing texture ${name}`);
    }
    return result;
  } finally {
    const base = resolve(tmpdir()) + sep;
    if (!resolve(dir).startsWith(base)) throw new Error("Unsafe temporary directory cleanup path");
    await rm(dir, { recursive: true, force: true });
  }
}
