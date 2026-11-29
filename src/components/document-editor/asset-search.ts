// The host's asset search as an asset picker asks for it, remembering each asset it found so the
// one chosen is placed with what the host knows of it.

import type {
  AssetPickerItem,
  AssetPickerSearch,
} from '@flamboyantengineer/ui-components/asset-picker';
import { useMemo } from 'react';
import type { AssetAdapter, FoundAsset } from '../../host/index.js';

const pickerItem = (asset: FoundAsset): AssetPickerItem => ({
  id: asset.id,
  name: asset.name,
  thumbnailSrc: asset.thumbnailUrl ?? asset.url,
  alt: asset.alt,
  width: asset.width,
  height: asset.height,
});

/** Keeps the snapshot behind each picker row until the row and its selection are released. */
export function useAssetSearch(search: NonNullable<AssetAdapter['search']>) {
  return useMemo(() => {
    const assets = new WeakMap<AssetPickerItem, FoundAsset>();
    const load: AssetPickerSearch = async (query, signal, cursor) => {
      const result = await search(query, { signal, cursor });
      if (!result.ok) throw new Error(result.error.message ?? result.error.kind);
      const items = result.value.items.map((asset) => {
        const item = pickerItem(asset);
        assets.set(item, asset);
        return item;
      });
      return { items, cursor: result.value.cursor };
    };
    return { load, found: (item: AssetPickerItem) => assets.get(item) };
  }, [search]);
}
