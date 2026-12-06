// The view that renders the pages, as the canonical state's view. Toolbars, menus and commands
// read and change the canonical state, the whole document; the pages are the projection's. This
// view shows them the canonical state, takes their transactions to the canonical dispatch, and
// maps the positions its DOM methods take and give between the two documents. Everything else is
// the projection view's own.

import type { EditorState, Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { isFunction } from '../utils/value-guards.js';
import { bindViewPages } from './object-boxes.js';
import { bindPageMaps, getPageMap } from './page-map.js';
import type { ProjectionMap } from './projection-map.js';
import { canonicalNodeAt } from './selection-mirror.js';

/** What the canonical view reads and where its transactions go. */
export interface CanonicalViewSource {
  canonical(): EditorState;
  map(): ProjectionMap;
  /** Takes a transaction of the canonical state, as the host commits it. */
  dispatch(tr: Transaction): void;
}

type Side = -1 | 1;

// A canonical position on the projection; the nearest one before it when it is gone there.
function onPages(map: ProjectionMap, pos: number, side: Side = 1): number {
  const other: Side = side === 1 ? -1 : 1;
  return map.toProjection(pos, side) ?? map.toProjection(pos, other) ?? 0;
}

// The DOM methods that take or give positions, on canonical positions.
function mappedMethods(view: EditorView, source: CanonicalViewSource) {
  return {
    dispatch: (tr: Transaction) => source.dispatch(tr),
    coordsAtPos: (pos: number, side?: number) =>
      view.coordsAtPos(onPages(source.map(), pos, side && side < 0 ? -1 : 1), side),
    domAtPos: (pos: number, side?: number) =>
      view.domAtPos(onPages(source.map(), pos, side && side < 0 ? -1 : 1), side),
    nodeDOM: (pos: number) => {
      const at = source.map().toProjection(pos, 1);
      return at === null ? null : view.nodeDOM(at);
    },
    posAtDOM: (node: Node, offset: number, bias?: number) => {
      const map = source.map();
      return map.toCanonical(view.posAtDOM(node, offset, bias)) ?? 0;
    },
    posAtCoords: (coords: { left: number; top: number }) => {
      const found = view.posAtCoords(coords);
      if (!found) return null;
      const map = source.map();
      const pos = map.toCanonical(found.pos);
      if (pos === null) return null;
      // The node the point is inside, a continued fragment of a split atom being its whole block.
      const inside =
        found.inside < 0
          ? -1
          : (canonicalNodeAt(map, found.inside, map.canonical) ?? map.toCanonical(found.inside, 1));
      return { pos, inside: inside ?? -1 };
    },
  };
}

type MappedMethods = ReturnType<typeof mappedMethods>;

const isMappedMethod = (key: string | symbol, methods: MappedMethods): key is keyof MappedMethods =>
  Object.hasOwn(methods, key);

// Whether a view has a member, its own or its class's, by that name.
const isViewMember = (key: string | symbol, view: EditorView): key is keyof EditorView =>
  key in view;

/**
 * The projection's view as a view of the canonical state: `state` is the canonical state,
 * `dispatch` goes to the canonical dispatch, and `coordsAtPos`, `domAtPos`, `nodeDOM`, `posAtDOM`
 * and `posAtCoords` take and give canonical positions.
 */
export function createCanonicalView(view: EditorView, source: CanonicalViewSource): EditorView {
  const methods = mappedMethods(view, source);
  const canonical = new Proxy(view, {
    get(target, key) {
      if (key === 'state') return source.canonical();
      if (isMappedMethod(key, methods)) return methods[key];
      if (!isViewMember(key, target)) return undefined;
      const value = target[key];
      return isFunction(value) ? value.bind(target) : value;
    },
  });
  bindPageMaps(canonical, (state) => getPageMap(state, view));
  bindViewPages(canonical, {
    state: () => view.state,
    toPages: (pos) => source.map().toProjection(pos, 1),
  });
  return canonical;
}
