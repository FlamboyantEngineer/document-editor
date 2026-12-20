// The comments' options joined with the host's adapters they use, as the editor's parts take them.

import { useMemo } from 'react';
import type {
  AssetAdapter,
  CommentStoreAdapter,
  EditorHost,
  IdentityAdapter,
  MentionsAdapter,
} from '../../host/index.js';
import type { DocumentCommentsOptions } from './document-comments.js';

/** The comments' options with the host's adapters they use, as the editor's parts take them. */
export interface EditorComments extends DocumentCommentsOptions {
  /** The host's comment store. */
  store: CommentStoreAdapter;
  /** Who the reader is, and the names of the people who wrote comments. */
  identity: IdentityAdapter;
  /**
   * What comments may mention: people, groups and assistants, in the host's token format. Without
   * it, comments mention the people `identity` finds.
   */
  mentions?: MentionsAdapter | undefined;
  /** Where images in comments are stored and shown from; without it, comments take no images. */
  assets?: AssetAdapter | undefined;
}

/** The options with the adapters of a host that has comments, or none without them. */
export function editorComments(
  options: DocumentCommentsOptions | undefined,
  host: Partial<EditorHost> | undefined,
): EditorComments | undefined {
  const store = host?.comments;
  const identity = host?.identity;
  if (!options || !store || !identity) return undefined;
  return { ...options, store, identity, mentions: host.mentions, assets: host.assets };
}

/** `editorComments`, the same object while the options and the adapters stay the same. */
export function useEditorComments(
  options: DocumentCommentsOptions | undefined,
  host: Partial<EditorHost> | undefined,
): EditorComments | undefined {
  const { comments, identity, mentions, assets } = host ?? {};
  return useMemo(
    () => editorComments(options, { comments, identity, mentions, assets }),
    [options, comments, identity, mentions, assets],
  );
}
