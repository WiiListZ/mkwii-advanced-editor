import { api } from "../../js/api.js";
import { MenuAssets } from "../../js/editor/menu-screens.js";

const assetsByFolder = new Map<string, any>();
// After archives were saved: read again, whichever way their folder is written.
export const forgetGameTextAssets = () => assetsByFolder.clear();
export function gameTextAssetsFor(folder: string) {
  let assets = assetsByFolder.get(folder);
  if (!assets) {
    assets = new MenuAssets(async (name: string) => {
      const path = `${folder.replace(/[\\/]+$/, "")}\\${name}`;
      return api.decodeArchiveBytes((await api.readPath(path)).data, path);
    });
    assetsByFolder.set(folder, assets);
  }
  return assets;
}
