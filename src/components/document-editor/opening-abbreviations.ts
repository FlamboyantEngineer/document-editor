// The abbreviations a document cites brought up to date with the glossary when it opens, for a
// host that asks: an abbreviation or expansion the glossary has changed since is written again,
// as one change marked as a cache refresh (`ABBREVIATION_CACHE_REFRESH_META`) that undo leaves.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Plugin } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { useEffect, useRef, useState } from 'react';
import { documentAbbreviations, refreshAbbreviations } from '../../engine/index.js';
import type { GlossaryAdapter } from '../../host/index.js';
import { ABBREVIATION_CACHE_REFRESH_META } from '../../model/index.js';

/** What the opening refresh reads: the state given, the glossary and whether it may write. */
interface OpeningAbbreviationsOptions {
  readonly plugins: readonly Plugin[];
  /** The document given, which the view may not show yet when a host gives it a new one. */
  readonly doc: ProseMirrorNode;
  readonly glossary?: GlossaryAdapter | undefined;
  readonly enabled: boolean;
}

/** Whether the view's document cites every entry of `ids`, as the document given does. */
function citesAll(view: EditorView, ids: readonly string[]): boolean {
  const cited = new Set(documentAbbreviations(view.state.doc).map((entry) => entry.id));
  return ids.every((id) => cited.has(id));
}

// Brings the abbreviations of the document given up to date with the glossary now, in the view once
// it shows it: `gone` when the view went before the glossary answered, so the next view asks
// again, and `stale` when the view does not show the document yet (a view about to be replaced by
// the one that will), so the next view does.
async function refreshOnce(
  view: EditorView,
  doc: ProseMirrorNode,
  glossary: GlossaryAdapter,
): Promise<'done' | 'gone' | 'stale'> {
  const ids = [...new Set(documentAbbreviations(doc).map((entry) => entry.id))];
  if (ids.length === 0) return 'done';
  const resolved = await glossary.resolve(ids).catch(() => null);
  if (view.isDestroyed) return 'gone';
  if (!resolved?.ok || !view.editable) return 'done';
  if (!citesAll(view, ids)) return 'stale';
  refreshAbbreviations(resolved.value)(view.state, (tr) =>
    view.dispatch(tr.setMeta(ABBREVIATION_CACHE_REFRESH_META, true).setMeta('addToHistory', false)),
  );
  return 'done';
}

/**
 * Refreshes the abbreviations of each document the editor is given once, however many views it
 * makes of it, while `enabled` (DOCE-REFERENCES-3.3).
 */
export function useOpeningAbbreviations(
  view: EditorView | null,
  { plugins, doc, glossary, enabled }: OpeningAbbreviationsOptions,
): void {
  // The document is known by the first of its state's plugins, as the opening scripts know it.
  const [document] = plugins;
  const latest = useRef({ glossary, doc });
  useEffect(() => {
    latest.current = { glossary, doc };
  }, [glossary, doc]);
  const opened = useRef<Plugin | undefined | null>(null);
  const [retries, setRetries] = useState(0);
  useEffect(() => {
    const { glossary: source, doc: given } = latest.current;
    if (!view || !source || !enabled || opened.current === document) return;
    opened.current = document;
    void refreshOnce(view, given, source).then((outcome) => {
      if (outcome === 'done' || opened.current !== document) return;
      opened.current = null;
      // A stale view is replaced by the one showing the document, whose arrival asks again.
      if (outcome === 'gone') setRetries((count) => count + 1);
    });
  }, [view, document, enabled, retries]);
}
