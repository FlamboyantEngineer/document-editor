// The room and lines of a page's header or footer (DOCE-PAGINATION-11.10, 11.2): the engine lays
// the region out with the texts its template variables show, and writes down the line table of
// each of its text blocks on the way, which the pages draw them on.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type {
  BlockGeometry,
  BlockPlace,
  EntryLayout,
  RegionGeometry,
} from '../layout-engine/blocks/types.js';
import { blockPlace, type LayoutScope, layoutScopeKey } from './layout-scope.js';
import { footnoteNumbersKey } from './nested-lines.js';
import type { LineRecording } from './numbered-text.js';
import type { DrawnLines, RegionRoom } from './text-engine-types.js';

interface RegionSource {
  readonly geometry: {
    layoutRegion(
      node: ProseMirrorNode,
      place: Omit<BlockPlace, 'region'>,
      entry?: EntryLayout,
    ): RegionGeometry;
  };
  readonly recording: LineRecording;
  /** The measured rows and page digits of any generated lists in the region. */
  readonly contentsKey?: ((node: ProseMirrorNode) => string) | undefined;
  readonly widthOf: (scope: string | null) => number;
  /** A footnote entry's or marker's number, which its width follows. */
  readonly footnoteOf: (part: ProseMirrorNode) => string | undefined;
  /** What the region's layout depends on in the current markup. */
  readonly markupKey?: ((node: ProseMirrorNode) => string) | undefined;
  /** What the region's variables show when laid out as body text (`bodyVariablesKey`). */
  readonly variablesKey?: ((node: ProseMirrorNode) => string) | undefined;
  /** How many provisional atoms the engine has sized. */
  readonly provisional: () => number;
}

/** A region as the engine laid it out: its room, and its text blocks' lines. */
interface LaidRegion {
  readonly room: RegionRoom | null;
  readonly lines: ReadonlyMap<ProseMirrorNode, DrawnLines>;
}

const NONE: ReadonlyMap<ProseMirrorNode, DrawnLines> = new Map();

/**
 * The fewest laid regions kept for one node, the least recently used dropped first: a footer
 * showing `Page X of Y` is laid out for each page under each page count, and a long session tries
 * many counts. A 300-page document takes about 900 across its page-count passes.
 */
export const REGIONS_KEPT_PER_NODE = 1024;

/**
 * The laid regions kept for one node per page reached or counted: one page per count tried by
 * each layout pass, so a document of any length keeps every region its last layout drew.
 */
export const REGIONS_KEPT_PER_PAGE = 3;

// A region that only shows its page number still needs room to keep all pages measured so far.
const shownPages = (variables: ReadonlyMap<string, string> | undefined) =>
  Number.parseInt(variables?.get('page.total') ?? variables?.get('page.current') ?? '', 10) || 0;

// A region's room as the pages read it; null when the engine cannot lay the region out.
function roomOf(result: RegionGeometry): RegionRoom | null {
  if (!result.ok) return null;
  const { height, gap, children, clipped } = result;
  return clipped ? { height, gap, children, clipped } : { height, gap, children };
}

/** The layouts kept for one footnote entry, under its different numbers, scopes and markup. */
const ENTRIES_KEPT_PER_NODE = 8;

/** A footnote entry as the engine laid it out, with its lines. */
interface LaidEntry {
  readonly laid: BlockGeometry;
  readonly lines: ReadonlyMap<ProseMirrorNode, DrawnLines>;
}

// The footnote entries laid out, kept by node, scope, variables, numbers and markup until
// forgotten, so an edit lays out only the affected entries again. The region's recording writes
// the lines of a kept entry as those of one laid out now.
function createEntryLines(source: RegionSource) {
  let kept = new WeakMap<ProseMirrorNode, Map<string, LaidEntry>>();
  const keyOf = (entry: ProseMirrorNode, place: string) =>
    `${place}|${source.footnoteOf(entry) ?? ''}${footnoteNumbersKey(entry, source.footnoteOf)}|${source.markupKey?.(entry) ?? ''}`;
  return {
    /** Lays entries out in the region's scope with each entry's own body variables. */
    layout(place: string, variablesKey: RegionSource['variablesKey']): EntryLayout {
      return (entry, lay) => {
        const entries = kept.get(entry) ?? new Map<string, LaidEntry>();
        const key = `${keyOf(entry, place)}|${variablesKey?.(entry) ?? ''}`;
        let found = entries.get(key);
        if (!found) {
          const before = source.provisional();
          found = source.recording.record(lay);
          if (source.provisional() === before) {
            if (entries.size >= ENTRIES_KEPT_PER_NODE)
              entries.delete(entries.keys().next().value ?? '');
            kept.set(entry, entries.set(key, found));
          }
        }
        source.recording.note(found.lines);
        return found.laid;
      };
    },
    forget() {
      kept = new WeakMap();
    },
  };
}

/**
 * The laid regions, kept by node, scope, variable texts, footnote numbers and markup until forgotten: a header showing the
 * page's number keeps a region for each number it showed, up to `REGIONS_KEPT_PER_NODE` or
 * `REGIONS_KEPT_PER_PAGE` for each page it reached or counted.
 */
export function createRegionLines(source: RegionSource) {
  let kept = new WeakMap<ProseMirrorNode, Map<string, LaidRegion>>();
  let pages = 0;
  const entries = createEntryLines(source);
  const contentsKey = source.contentsKey ?? (() => '');
  return {
    lay(
      node: ProseMirrorNode,
      scope: LayoutScope,
      variables?: ReadonlyMap<string, string>,
    ): LaidRegion {
      const markup = source.markupKey?.(node) ?? '';
      const numbers = footnoteNumbersKey(node, source.footnoteOf);
      const variablesKey = variables ? undefined : source.variablesKey;
      const placeKey = `${layoutScopeKey(scope)}|${variables ? JSON.stringify([...variables]) : '-'}`;
      const key = `${placeKey}|${variablesKey?.(node) ?? ''}|${numbers}|${markup}${contentsKey(node)}`;
      const regions = kept.get(node) ?? new Map<string, LaidRegion>();
      const found = regions.get(key);
      if (found) {
        regions.delete(key);
        regions.set(key, found);
        return found;
      }
      const place = { ...blockPlace(scope, source.widthOf), variables };
      const entry = entries.layout(placeKey, variablesKey);
      const before = source.provisional();
      const { laid: result, lines } = source.recording.record(() =>
        source.geometry.layoutRegion(node, place, entry),
      );
      const laid = { room: roomOf(result), lines: result.ok ? lines : NONE };
      pages = Math.max(pages, shownPages(variables));
      if (source.provisional() === before) {
        if (regions.size >= Math.max(REGIONS_KEPT_PER_NODE, REGIONS_KEPT_PER_PAGE * pages))
          regions.delete(regions.keys().next().value ?? '');
        kept.set(node, regions.set(key, laid));
      }
      return laid;
    },
    forget() {
      kept = new WeakMap();
      entries.forget();
    },
  };
}
