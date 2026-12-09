// The abbreviations a document cites brought up to date with the glossary when it opens, for a
// host that asks: an abbreviation or expansion the glossary has changed since is written again,
// as one change marked as a cache refresh (`ABBREVIATION_CACHE_REFRESH_META`) that undo leaves.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Plugin } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { useEffect, useRef } from 'react';
import { listDocumentAbbreviations, refreshAbbreviations } from '../../engine/index.js';
import { hostResult } from '../../host/host-result.js';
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

// Brings the abbreviations of the document given up to date with the glossary now, in the view once
// it shows it; false when the view went, or still showed another document, when the glossary
// answered, so the next view asks again.
async function refreshOnce(
  view: EditorView,
  {
    doc,
    document,
    signal,
  }: { doc: ProseMirrorNode; document: Plugin | undefined; signal: AbortSignal },
  glossary: GlossaryAdapter,
): Promise<boolean> {
  const ids = [...new Set(listDocumentAbbreviations(doc).map((entry) => entry.id))];
  if (ids.length === 0) return true;
  const resolved = await hostResult(() => glossary.resolve(ids, { signal }));
  if (signal.aborted || view.isDestroyed || view.state.plugins[0] !== document) return false;
  if (!resolved.ok || !view.editable) return true;
  refreshAbbreviations(resolved.value)(view.state, (tr) =>
    view.dispatch(tr.setMeta(ABBREVIATION_CACHE_REFRESH_META, true).setMeta('addToHistory', false)),
  );
  return true;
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
  const latest = useRef(doc);
  useEffect(() => {
    latest.current = doc;
  }, [doc]);
  const opened = useRef<Plugin | undefined | null>(null);
  useEffect(() => {
    if (!view || !glossary || !enabled || opened.current === document) return;
    const request = new AbortController();
    const { signal } = request;
    void refreshOnce(view, { doc: latest.current, document, signal }, glossary).then((done) => {
      if (done && !signal.aborted) opened.current = document;
    });
    return () => request.abort();
  }, [view, document, enabled, glossary]);
}
