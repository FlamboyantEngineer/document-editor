// Images in comments: pasted, dropped and chosen image files are stored through the host's assets
// adapter and written into the comment as `![alt|size](asset:<id>)`, and every image a comment
// names loads from the address the adapter resolves (DOCE-COMMENTS-2.50).

import type { CommentImages } from '@flamboyantengineer/ui-components/comment-composer';
import { createCommentImages } from '@flamboyantengineer/ui-components/comment-composer/rich';
import { useMemo } from 'react';
import { hostResult } from '../../host/host-result.js';
import type { AssetAdapter } from '../../host/index.js';

const PREFIX = 'asset:';

/**
 * The source a comment names a stored asset by, at the snapshot it names when that is not the
 * asset itself: `asset:<id>` or `asset:<id>:<snapshot>`, each part URI-encoded. A host or an
 * assistant writes an image into a comment with the base library's `serializeCommentImage` and
 * this source.
 */
export function commentImageSource(assetId: string, snapshotId?: string): string {
  const snapshot =
    snapshotId === undefined || snapshotId === assetId ? '' : `:${encodeURIComponent(snapshotId)}`;
  return `${PREFIX}${encodeURIComponent(assetId)}${snapshot}`;
}

/** The asset and snapshot a comment's image source names, or null for any other source. */
export function readCommentImageSource(
  source: string,
): { readonly assetId: string; readonly snapshotId: string | undefined } | null {
  if (!source.startsWith(PREFIX)) return null;
  const [id = '', snapshot, ...rest] = source.slice(PREFIX.length).split(':');
  if (id === '' || rest.length > 0 || snapshot === '') return null;
  try {
    return {
      assetId: decodeURIComponent(id),
      snapshotId: snapshot === undefined ? undefined : decodeURIComponent(snapshot),
    };
  } catch {
    return null;
  }
}

/** The comments' images, made from the host's assets adapter; none without one. */
export function useCommentImages(assets: AssetAdapter | undefined): CommentImages | undefined {
  return useMemo(() => {
    if (!assets) return undefined;
    return createCommentImages({
      upload: async (file, { signal }) => {
        const stored = await hostResult(() => assets.upload(file, { signal }));
        if (!stored.ok) throw new Error(stored.error.message ?? stored.error.kind);
        return { source: commentImageSource(stored.value.id, stored.value.snapshotId) };
      },
      resolve: (source) => {
        const asset = readCommentImageSource(source);
        if (!asset) return undefined;
        return assets.resolveUrl(asset.assetId, asset.snapshotId) || undefined;
      },
      maxBytes: assets.maxUploadBytes,
    });
  }, [assets]);
}
