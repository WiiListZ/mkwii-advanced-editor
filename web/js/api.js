// Bridge to the Bun backend (native dialogs, disk access, settings).
// When the page runs without the backend (plain browser), file inputs and downloads are used instead.

const params = new URLSearchParams(location.search);
const token = params.get('t');

export const hasBackend = !!token;
export const startupFile = params.get('open');
export const startupCreate = params.get('new');
export const startupDocument = params.get('document');
export const startupGhost = params.get('ghost');
export const startupView = params.get('view');

async function call(route, { method = 'GET', query = {}, body, raw = false, headers = false, contentType } = {}) {
  const qs = new URLSearchParams(query).toString();
  const res = await fetch(`/api/${route}${qs ? '?' + qs : ''}`, {
    method,
    headers: { 'x-token': token, ...(contentType ? { 'content-type': contentType } : body && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}) },
    body: body instanceof Uint8Array ? body : body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).error || msg; } catch { /* not JSON */ }
    throw new Error(msg);
  }
  if (!raw) return res.json();
  const data = new Uint8Array(await res.arrayBuffer());
  return headers ? { data, headers: res.headers } : data;
}

export const FILTERS = {
  track: [{ name: 'Track files', extensions: ['szs', 'wlz', 'wbz', 'wu8', 'kmp', 'kcl'] }],
  // File › Open: everything the editor can open, change and save back.
  editable: [
    { name: 'All supported files', extensions: ['szs', 'wlz', 'wbz', 'wu8', 'arc', 'carc', 'kmp', 'kcl', 'brres', 'bmg', 'breff', 'breft', 'bin', 'bcp', 'bsp', 'kmg', 'krt', 'krm', 'brstm', 'brsar', 'xml'] },
    { name: 'Tracks and archives', extensions: ['szs', 'wlz', 'wbz', 'wu8', 'arc', 'carc', 'kmp', 'kcl'] },
    { name: 'Models (BRRES)', extensions: ['brres'] },
    { name: 'Game text (BMG)', extensions: ['bmg'] },
    { name: 'Effects (BREFF / BREFT)', extensions: ['breff', 'breft'] },
    { name: 'Game data (BIN, BCP, BSP, KMG, KRT, KRM)', extensions: ['bin', 'bcp', 'bsp', 'kmg', 'krt', 'krm'] },
    { name: 'Music and sounds (BRSTM / BRSAR)', extensions: ['brstm', 'brsar'] },
    { name: 'Riivolution XML', extensions: ['xml'] },
  ],
  szs: [{ name: 'SZS archive', extensions: ['szs'] }],
  kmp: [{ name: 'KMP course data', extensions: ['kmp'] }],
  kcl: [{ name: 'KCL collision', extensions: ['kcl'] }],
  obj: [{ name: 'Wavefront OBJ', extensions: ['obj'] }],
  png: [{ name: 'PNG image', extensions: ['png'] }],
  // A texture: a still PNG, or a GIF whose frames become an animated texture.
  textureImage: [{ name: 'PNG or animated GIF', extensions: ['png', 'gif'] }],
  model: [{ name: '3D model (BRRES / SZS / WLZ / WBZ / WU8 / OBJ)', extensions: ['brres', 'szs', 'wlz', 'wbz', 'wu8', 'obj'] }],
  brres: [{ name: 'BRRES model', extensions: ['brres'] }],
  glb: [{ name: 'glTF binary model with animations', extensions: ['glb'] }],
  exportModel: [{ name: 'Collada with textures', extensions: ['dae'] }, { name: 'Wavefront OBJ with textures', extensions: ['obj'] }],
  importModel: [{ name: '3D model', extensions: ['obj', 'fbx', 'gltf', 'glb', 'dae', 'stl', 'ply', 'blend'] }],
  objflow: [{ name: 'ObjFlow.bin or Common.szs', extensions: ['bin', 'szs'] }],
  json: [{ name: 'JSON documentation', extensions: ['json'] }],
  audio: [{ name: 'Audio', extensions: ['wav', 'mp3', 'ogg', 'opus', 'flac', 'm4a', 'aac', 'webm', 'brstm'] }],
  wav: [{ name: 'WAV audio', extensions: ['wav'] }],
  flac: [{ name: 'FLAC audio (lossless)', extensions: ['flac'] }],
  ogg: [{ name: 'Ogg Opus audio', extensions: ['ogg', 'opus'] }],
  brstm: [{ name: 'BRSTM stream (game format)', extensions: ['brstm'] }],
  any: [],
};

const baseName = (p) => p.split(/[\\/]/).pop();

// Compact triangle list for URLs: [0,1,2,3,7,8] -> "0-3,7-8".
function triangleRanges(list) {
  const sorted = [...new Set(list)].sort((a, b) => a - b), out = [];
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    out.push(j > i ? `${sorted[i]}-${sorted[j]}` : String(sorted[i]));
    i = j;
  }
  return out.join(',');
}

// Browser fallback: <input type=file>.
function pickLocalFile(filters) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    const exts = filters.flatMap((f) => f.extensions).filter((e) => e !== '*');
    if (exts.length) input.accept = exts.map((e) => '.' + e).join(',');
    input.onchange = async () => {
      const f = input.files[0];
      resolve(f ? { path: null, name: f.name, data: new Uint8Array(await f.arrayBuffer()) } : null);
    };
    input.click();
  });
}

function download(name, data) {
  const url = URL.createObjectURL(new Blob([data]));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function withWarnings(result) {
  let warnings = [];
  try { warnings = JSON.parse(decodeURIComponent(result.headers.get('x-import-warnings') || '%5B%5D')); } catch { /* no warnings */ }
  return { data: result.data, warnings };
}

export const api = {
  discordActivity(activity) { return hasBackend ? call('discord-activity', { method: 'POST', body: activity }) : Promise.resolve({ enabled: false, status: 'unavailable' }); },
  closeDiscordActivity(id) {
    if (!hasBackend) return;
    void fetch('/api/discord-activity', { method: 'DELETE', headers: { 'x-token': token, 'content-type': 'application/json' }, body: JSON.stringify({ id }), keepalive: true }).catch(() => {});
  },
  createCupTrack(data, label, destination) {
    return call('cup-track', { method: 'POST', query: { label, ...(destination ? { destination } : {}) }, body: data, contentType: 'application/octet-stream' });
  },
  cupTrackInfo(path) { return call('cup-track', { query: { path } }); },
  cupTracksApplied(files) { return call('cup-tracks-applied', { method: 'POST', body: { files } }); },
  /** @param {{ path?: string, create?: string, name?: string, data?: Uint8Array, created?: any, view?: string, ghost?: string }} options */
  async openEditorWindow({ path, create, name, data, created, view, ghost }) {
    // Reserve a real browser popup before awaiting the server. Native WebViews ask the server
    // for another desktop process, which keeps its own document and rendering context.
    const native = typeof window.__nativeEditorWindow === 'function';
    const popup = native ? null : window.open('about:blank', '_blank', 'popup,width=1600,height=950');
    if (!native && !popup) throw new Error('Allow popup windows to open another track editor');
    try {
      if (popup) { popup.opener = null; popup.document.title = 'Opening track…'; }
      const viewQuery = view === 'visual' ? { view } : {};
      const result = await call('editor-window', data
        ? { method: 'POST', query: { name, ...viewQuery, ...(created ? { created: JSON.stringify(created) } : {}) }, body: data, contentType: 'application/octet-stream' }
        : { method: 'POST', query: viewQuery, body: { path, create, ghost } });
      if (result.url && popup) popup.location.replace(result.url);
      else popup?.close();
      // Spawning a process is not enough: keep the caller's loading indicator until the new
      // editor has read the track, built its models and mounted the 3D view.
      if (result.launch && (path || data)) {
        const deadline = Date.now() + 180000;
        for (;;) {
          if (popup?.closed) throw new Error('The editor window was closed before the track was ready');
          const progress = await call('editor-window-status', { query: { id: result.launch } });
          if (progress.state === 'ready') break;
          if (progress.state === 'error') throw new Error(progress.error || 'Could not open the 3D editor');
          if (Date.now() >= deadline) throw new Error('The 3D editor is taking too long to open. Check its window, then try again.');
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
      }
      return result;
    } catch (error) { popup?.close(); throw error; }
  },
  editorWindowReady(error) {
    const id = params.get('launch');
    return id && hasBackend ? call('editor-window-status', { method: 'POST', query: { id }, body: { error } }) : Promise.resolve();
  },
  async editorDocument(id) {
    const result = await call('editor-document', { query: { id }, raw: true, headers: true });
    return { path: null, name: decodeURIComponent(result.headers.get('x-file-name') || 'Custom Track.szs'), data: result.data,
      created: JSON.parse(decodeURIComponent(result.headers.get('x-track-created') || 'null')) };
  },
  async checkUpdates() {
    return hasBackend ? call('updates') : { supported: false, currentVersion: '0.0.0', available: false };
  },

  async downloadUpdate() {
    return call('updates', { method: 'POST' });
  },

  async updateProgress() {
    return call('update-progress');
  },

  async applyUpdate() {
    return call('update-apply', { method: 'POST' });
  },

  // Notes of the version installed by the in-app updater: { available, show, version, title, notes, url }.
  async installedReleaseNotes() {
    return hasBackend ? call('release-notes') : { available: false, show: false };
  },

  async markReleaseNotesShown() {
    if (hasBackend) await call('release-notes', { method: 'POST' });
  },

  // Notes of the running version, from the updater's record or its GitHub release: { available, version, title, notes, url }.
  async versionReleaseNotes() {
    if (!hasBackend) throw new Error('Release notes are read by the desktop app.');
    return call('version-notes');
  },

  // Copies of game files taken before a change that touches many of them (cups), so the change can
  // be undone later. Kept in the editor's settings folder: { id, created, label, files: [{ path, existed, size }] }.
  async createSnapshot(label, files, details = {}) {
    if (!hasBackend) throw new Error('Backups require the desktop app');
    return call('snapshots', { method: 'POST', body: { label, files, details } });
  },

  async listSnapshots() {
    if (!hasBackend) return [];
    return (await call('snapshots')).snapshots;
  },

  // Puts every file of the snapshot back (files that did not exist then are removed).
  async restoreSnapshot(id) {
    return call('snapshot-restore', { method: 'POST', query: { id } });
  },

  async deleteFile(path) {
    if (!hasBackend) throw new Error('Deleting files requires the desktop app');
    return call('delete', { method: 'POST', query: { path } });
  },

  async deleteSnapshot(id) {
    return call('snapshot-delete', { method: 'POST', query: { id } });
  },

  // Asks for a file and reads it. Returns { path, name, data } or null.
  // Only the path of an existing file (for big files such as a game image, which are not read).
  async choosePath(filters, title) {
    if (!hasBackend) return null;
    return (await call('open-dialog', { method: 'POST', body: { filters, title } })).path || null;
  },

  async openFile(filters = FILTERS.track, title) {
    if (!hasBackend) return pickLocalFile(filters);
    const { path } = await call('open-dialog', { method: 'POST', body: { filters, title } });
    if (!path) return null;
    return { path, name: baseName(path), data: await call('read', { query: { path }, raw: true }) };
  },

  async readPath(path) {
    return { path, name: baseName(path), data: await call('read', { query: { path }, raw: true }) };
  },

  async decodeWiimmArchive(path, data, originals = '') {
    if (!hasBackend) throw new Error('WLZ/WBZ/WU8/YBZ decoding requires the desktop app.');
    return call('decode-archive', { method: 'POST', query: { ...(path ? { path } : {}), ...(originals ? { originals } : {}) }, body: path ? new Uint8Array() : data, raw: true });
  },

  async decodeArchiveBytes(data, path = null, originals = '') {
    const { isYaz0, isWLZ, isWU8, isWBZ, isYBZ, yaz0Decompress } = await import('./formats/yaz0.js');
    if (isWLZ(data) || isWU8(data) || isWBZ(data) || isYBZ(data)) return this.decodeWiimmArchive(path, data, originals);
    return isYaz0(data) ? yaz0Decompress(data) : data;
  },

  // Asks for a destination. Returns a path (backend) or the plain file name (browser).
  async chooseSavePath(defaultName, filters, title) {
    if (!hasBackend) return defaultName;
    const { path } = await call('save-dialog', { method: 'POST', body: { filters, defaultName, title } });
    return path;
  },

  // Writes data. compress: 'yaz0' compresses on the backend (or here in browser mode).
  async writeFile(path, data, { backup = false, edited = false, compress = null, history = 0 } = {}) {
    if (!hasBackend) {
      if (compress === 'yaz0') {
        const { yaz0Compress } = await import('./formats/yaz0.js');
        data = yaz0Compress(data);
      }
      download(baseName(path), data);
      return { ok: true };
    }
    const query = { path };
    if (backup) query.backup = '1';
    if (edited) query.edited = '1';
    if (history) query.history = String(history);
    if (compress) query.compress = compress;
    return call('write', { method: 'POST', query, body: data });
  },

  async versions(path) { return hasBackend ? call('versions', { query: { path } }) : []; },
  async versionRead(path, id) {
    const response = await fetch(`/api/version?path=${encodeURIComponent(path)}&id=${encodeURIComponent(id)}`, { headers: { 'x-token': token } });
    if (!response.ok) throw new Error('This version could not be read');
    return new Uint8Array(await response.arrayBuffer());
  },
  async versionRestore(path, id) { return call('version', { method: 'POST', query: { path, id } }); },

  async duplicateModel(data, modelName, partName, center, delta, triangles = null) {
    if (!hasBackend) throw new Error('Model duplication requires the desktop app and ABMatt');
    const query = { model: modelName, part: partName, center: center.join(','), delta: delta.join(',') };
    if (triangles?.length) query.tris = triangleRanges(triangles);
    return call('duplicate-model', { method: 'POST', query, body: data, raw: true });
  },

  // Gives these bones of a model a bone above them, to move what they carry (see model-move.js).
  async addParentBones(data, modelName, bones) {
    if (!hasBackend) throw new Error('Moving this animated model requires the desktop app');
    return call('add-parent-bones', { method: 'POST', query: { model: modelName, bones: JSON.stringify(bones) }, body: data, raw: true });
  },

  // Copies one polygon (or piece) of any BRRES into course_model.brres. Returns the patched course_model.brres.
  async importModelPart(data, source, { model, part, piece = null, target = null, tag = '', triangles = null }) {
    if (!hasBackend) throw new Error('Adding game model parts requires the desktop app and ABMatt');
    const body = new Uint8Array(source.length + data.length);
    body.set(source); body.set(data, source.length);
    const query = { model, part, sourceLength: String(source.length), tag };
    if (piece) query.piece = piece.join(',');
    if (target) query.target = target.join(',');
    if (triangles?.length) query.tris = triangleRanges(triangles);
    return call('import-part', { method: 'POST', query, body, raw: true });
  },

  // Windows "open .szs / .kmp / .kcl with the editor" registration (built exe only).
  async fileAssociation() {
    if (!hasBackend) return { available: false, registered: false };
    return call('file-association');
  },

  async setFileAssociation(register) {
    return call('file-association', { method: 'POST', body: { register } });
  },

  async chooseFolder(title, initial = '') {
    if (!hasBackend) return null;
    return (await call('folder-dialog', { method: 'POST', body: { title, initial } })).path;
  },

  // Files contained in every .szs of a folder: { folder, archives: [{ name, files: [path] }] }.
  async archiveIndex(folder) {
    if (!hasBackend) return { folder, archives: [] };
    return call('archive-index', { query: { path: folder } });
  },

  async readArchiveFile(path, file) {
    return call('archive-file', { query: { path, file }, raw: true });
  },

  async exists(path) {
    if (!hasBackend || !path) return false;
    return (await call('exists', { query: { path } })).exists;
  },

  // Paths (with "/", relative to `path`) of the files the editor changed below a folder.
  async modifiedFiles(path) {
    if (!hasBackend) return [];
    return (await call('modified-files', { query: { path } })).files;
  },

  async copyPath(from, to) {
    if (!hasBackend) throw new Error('Copying files requires the desktop app');
    return call('copy', { query: { from, to } });
  },

  // The mods in a folder: { pulsar: Config.pul paths, lecode: lecode-*.bin paths, xml: Riivolution
  // XML paths, games: extracted game folders (with Race/Course) }.
  async findMods(path) {
    if (!hasBackend) return { pulsar: [], lecode: [], xml: [], games: [] };
    return call('find-mods', { query: { path } });
  },

  async listDir(path, extensions = []) {
    if (!hasBackend) return [];
    return (await call('list-dir', { query: { path, ext: extensions.join(',') } })).files;
  },

  // The files of a folder and their sizes: { files, sizes: { name: bytes } }.
  async listDirSizes(path, extensions = []) {
    if (!hasBackend) return { files: [], sizes: {} };
    return call('list-dir', { query: { path, ext: extensions.join(','), sizes: '1' } });
  },

  // animation: '' = default, '-' = none, otherwise the name from modelAnimations().
  // Returns the patched BRRES and the problems that did not stop the import (missing textures).
  async import3DModel(data, path, target, animation = '') {
    if (!hasBackend || !path) throw new Error('3D model import requires the desktop app and a model file on disk');
    return withWarnings(await call('import-model', { method: 'POST', query: { path, target: target.join(','), animation }, body: data, raw: true, headers: true }));
  },

  // name: the model's name inside the BRRES ('converted' when empty).
  // Replaces, adds (data) or removes (data null) resources of a BRRES: changes [{ folder, name, data }].
  async changeBRRESResources(brres, changes) {
    if (!hasBackend) throw new Error('Changing the resources of a model requires the desktop app');
    const base64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
    return call('brres-resources', { method: 'POST', raw: true, body: { brres: base64(brres), changes: changes.map((c) => ({ folder: c.folder, name: c.name, data: c.data ? base64(c.data) : null })) } });
  },
  // Returns the BRRES and what had to change in the model to fit the game, as import3DModel.
  async convertModelBRRES(path, animation = '', name = '') {
    if (!hasBackend || !path) throw new Error('BRRES conversion requires the desktop app and a model file on disk');
    return withWarnings(await call('convert-model-brres', { method: 'POST', query: { path, animation, ...(name ? { name } : {}) }, raw: true, headers: true }));
  },

  async generatedTrackTextures(materials) {
    return call('generated-track-textures', { method: 'POST', body: { materials } });
  },

  // The street creator's road added to course_model.brres (course): { data, warnings }.
  async generatedStreet(course, model) {
    if (!hasBackend) throw new Error('Adding a road to a track requires the desktop app');
    let base64 = '';
    for (let i = 0; i < course.length; i += 0x8000) base64 += String.fromCharCode(...course.subarray(i, i + 0x8000));
    return withWarnings(await call('generated-street', { method: 'POST', body: { course: btoa(base64), model }, raw: true, headers: true }));
  },

  async generatedTrackModels(model) {
    if (!hasBackend) throw new Error('Creating playable track models requires the desktop app');
    return call('generated-track-models', { method: 'POST', body: model, raw: true });
  },

  async writeTemp(name, data) { return (await call('write-temp', { method: 'POST', query: { name }, body: data })).path; },
  async removeTemp(path) { return call('remove-temp', { method: 'POST', query: { path } }); },
  async ghostSources() { return call('ghost-sources'); },
  async ghostLibrary() { return call('ghost-library'); },
  async ghostLibraryDelete(path) { return call('ghost-library', { method: 'POST', query: { path } }); },
  async ghostSlots(track) { return call('ghost-slots', { query: { track } }); },
  // The path a recorded run really drove (see race-path.ts), or null.
  // { data, source: 'kinoko' | 'game', synced, from, row } or null; track: the track file it is shown on.
  // row: floats per frame, 8 (place and rotation) or 12 (also drift, boost, air, wheelie).
  async ghostPath(ghost, track) {
    const { data, headers } = await call('ghost-path', { method: 'POST', body: ghost, raw: true, headers: true, query: track ? { track } : {} });
    if (!data.length) return null;
    return { data, source: headers.get('x-path-source') || 'game', synced: headers.get('x-path-synced') !== '0', from: Number(headers.get('x-path-from') || 0), row: Number(headers.get('x-path-row') || 8) };
  },
  // Having the game race a ghost to read its path (see src/ghost-replay.ts): start with its bytes, then the status, then stop.
  async ghostReplay(action, ghost) { return action === 'start' ? call('ghost-replay', { method: 'POST', query: { action }, body: ghost }) : action ? call('ghost-replay', { method: 'POST', query: { action } }) : call('ghost-replay'); },
  async ghostSaveFile(path, key) { return call('ghost-save-file', { query: { path, key }, raw: true }); },
  async ghostCapture(action) { return action ? call('ghost-capture', { method: 'POST', query: { action } }) : call('ghost-capture'); },
  async dolphinStatus() { return call('dolphin'); },
  async launchDolphin() { return call('dolphin', { method: 'POST' }); },
  // The Gecko code that makes the original game race the track's laps, in Dolphin's settings.
  async lapCodeStatus() { return call('dolphin-lap-code'); },
  async installLapCode() { return call('dolphin-lap-code', { method: 'POST' }); },

  async generatedMinimap(model) {
    if (!hasBackend) throw new Error('Rebuilding the minimap requires the desktop app');
    return call('generated-minimap', { method: 'POST', body: model, raw: true });
  },

  // Converts a BRRES to .dae / .obj (chosen by the extension) with its textures, next to `path`.
  async exportModel(data, path) {
    if (!hasBackend) throw new Error('Exporting the model as DAE/OBJ requires the desktop app and ABMatt');
    return (await call('export-model', { method: 'POST', query: { path }, body: data })).files;
  },

  async deleteAnimation(data, name) {
    if (!hasBackend) throw new Error('Removing animations requires the desktop app');
    return call('delete-animation', { method: 'POST', query: { name }, body: data, raw: true });
  },

  async importResourceAnimation(data, donor, name) {
    if (!hasBackend) throw new Error('Animation import requires the desktop app');
    const body = new Uint8Array(donor.length + data.length);
    body.set(donor); body.set(data, donor.length);
    return call('import-resource-animation', { method: 'POST', query: { donorLength: donor.length, name }, body, raw: true });
  },

  // Writes dropped files to one temporary folder on disk. Returns { name: path }.
  async stageFiles(files) {
    if (!hasBackend) throw new Error('Importing dropped 3D models requires the desktop app');
    const session = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
    const paths = {};
    for (const f of files) paths[f.name] = (await call('stage-file', { method: 'POST', query: { session, name: f.name }, body: f.data })).path;
    return paths;
  },

  async modelAnimations(path) {
    if (!hasBackend || !path) return [];
    return (await call('model-animations', { query: { path } })).animations;
  },

  // The model with all of its animations as a GLB, to be looked at before the import.
  async modelPreview(path) {
    return call('model-preview', { query: { path }, raw: true });
  },

  async deleteModel(data, modelName, partName, center, triangles = null) {
    if (!hasBackend) throw new Error('Model deletion requires the desktop app and ABMatt');
    const query = { model: modelName, part: partName, center: center.join(',') };
    if (triangles?.length) query.tris = triangleRanges(triangles);
    return call('delete-model', { method: 'POST', query, body: data, raw: true });
  },

  async getSettings() {
    if (!hasBackend) {
      try { return JSON.parse(localStorage.getItem('mkwii-settings') || '{}'); } catch { return {}; }
    }
    return call('settings');
  },

  async saveSettings(patch) {
    if (!hasBackend) {
      try {
        const next = { ...(await this.getSettings()), ...patch };
        localStorage.setItem('mkwii-settings', JSON.stringify(next));
        return next;
      } catch { return patch; }
    }
    return call('settings', { method: 'POST', body: patch });
  },

  reveal(path) { return hasBackend && path ? call('reveal', { query: { path } }) : Promise.resolve(); },

  // Opens one of the project's GitHub pages in the default browser.
  openUrl(url) {
    if (hasBackend) return call('open-url', { query: { url } });
    window.open(url, '_blank', 'noopener');
  },
};
