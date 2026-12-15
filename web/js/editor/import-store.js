// The 3D models imported into the track model, each as the course-model polygons it became: a model
// made of several materials is several polygons, and a click selects them together. Kept in a small
// file of the track archive, which the game does not read.

export const IMPORT_STORE_PATH = 'mkwii_editor_imports.json';

export function readImportStore(bytes) {
  if (!bytes?.length) return { version: 1, imports: [] };
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    const imports = Array.isArray(parsed?.imports) ? parsed.imports.filter((entry) =>
      entry && typeof entry.id === 'number' && typeof entry.model === 'string' && typeof entry.name === 'string'
      && Array.isArray(entry.parts) && entry.parts.every((name) => typeof name === 'string')) : [];
    return { version: 1, imports };
  } catch { return { version: 1, imports: [] }; }
}

// The file's bytes, or null when no imported model is left (the file is then removed).
export function writeImportStore(store) {
  const imports = store.imports.filter((entry) => entry.parts.length);
  if (!imports.length) return null;
  return new TextEncoder().encode(JSON.stringify({ version: 1, imports }, null, 1));
}

export function addImport(store, model, name, parts) {
  const id = store.imports.reduce((high, entry) => Math.max(high, entry.id), 0) + 1;
  return { version: 1, imports: [...store.imports, { id, model, name, parts: [...parts] }] };
}

// The imported model a course-model polygon belongs to, or null.
export function importOfPart(store, modelName, partName) {
  return store.imports.find((entry) => entry.model === modelName && entry.parts.includes(partName)) || null;
}

// The polygons that are still in the model, as their indices.
export function importPartIndices(entry, model) {
  if (!entry || !model) return [];
  return model.objects.flatMap((object, index) => entry.parts.includes(object.name) && object.triangles ? [index] : []);
}
