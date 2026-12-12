// The host's asset search as an asset picker asks for it, remembering each asset it found so the
// one chosen is placed with what the host knows of it.

import type {
  AssetPickerItem,
  AssetPickerLoader,
} from '@flamboyantengineer/ui-components/asset-picker';
import { useState } from 'react';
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
function assetSource(search: NonNullable<AssetAdapter['search']>, searchKey: number) {
  const assets = new WeakMap<AssetPickerItem, FoundAsset>();
  const load: AssetPickerLoader = async (query, signal, cursor) => {
    const result = await search(query, { signal, cursor });
    if (!result.ok) throw new Error(result.error.message ?? result.error.kind);
    const items = result.value.items.map((asset) => {
      const item = pickerItem(asset);
      assets.set(item, asset);
      return item;
    });
    return { items, cursor: result.value.cursor };
  };
  return { search, searchKey, load, found: (item: AssetPickerItem) => assets.get(item) };
}

// A different adapter invalidates both the picker's current request and its snapshot map.
export function useAssetSearch(search: NonNullable<AssetAdapter['search']>) {
  const [source, setSource] = useState(() => assetSource(search, 0));
  if (source.search !== search) setSource(assetSource(search, source.searchKey + 1));
  return source;
}
