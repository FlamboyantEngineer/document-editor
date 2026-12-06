// Counts the document's nodes the chrome's selectors visit (specs/LABS.md DOCE-LABS-2.8): the nodes
// a walk of the document reaches (`forEach`, `nodesBetween` and what calls them, such as
// `descendants` and `textBetween`) and the children read by index (`child`), while the editor's
// store gives its parts a new state (`set`), where each part's selector runs. A selector that walks
// the whole document on every key shows as one more document's worth of nodes per key, which a
// time per key would hide in the runner's noise.

import { Fragment, type Node } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import type { EditorContext } from '../../../src/components/index.js';

/** The counter `installSelectorVisits` puts on `window.selectorVisits`. */
export interface SelectorVisits {
  /** Starts counting from zero. */
  start(): void;
  /** Stops counting and returns the nodes visited, and the store's states given, since `start`. */
  stop(): { readonly visits: number; readonly passes: number };
}

declare global {
  interface Window {
    selectorVisits?: SelectorVisits;
  }
}

// A component of React's tree, as React keeps it on the element it drew.
interface Fiber {
  readonly tag: number;
  readonly memoizedProps: unknown;
  readonly return: unknown;
}

// A store the editor provides to its parts, which it gives each new state.
interface GivenStore {
  set: (value: EditorContext | EditorState | null) => void;
}

type Visit = (node: Node, position: number, parent: Node | null, index: number) => boolean | void;
type Each = (node: Node, offset: number, index: number) => void;

// Fragment's walks as properties, so the originals can be kept and called on their fragment.
interface FragmentWalks {
  forEach: (this: Fragment, each: Each) => void;
  nodesBetween: (
    this: Fragment,
    from: number,
    to: number,
    visit: Visit,
    nodeStart?: number,
    parent?: Node,
  ) => void;
  child: (this: Fragment, index: number) => Node;
}

const CONTEXT_PROVIDER = 10;

const isFiber = <V>(value: V): value is V & Fiber =>
  value instanceof Object && 'tag' in value && 'memoizedProps' in value && 'return' in value;

const isGivenStore = <V>(value: V): value is V & GivenStore =>
  value instanceof Object &&
  'set' in value &&
  value.set instanceof Function &&
  'get' in value &&
  value.get instanceof Function &&
  'drawn' in value &&
  value.drawn instanceof Function &&
  'subscribe' in value &&
  value.subscribe instanceof Function;

// The stores of the context providers above the document's element, as the commit counter reads
// React's tree.
function storesAbove(element: Element): Set<GivenStore> {
  const stores = new Set<GivenStore>();
  const fiberKey = Object.keys(element).find((name) => name.startsWith('__reactFiber$'));
  const entries: [string, unknown][] = Object.entries(element);
  const start = entries.find(([name]) => name === fiberKey)?.[1];
  for (let fiber = start; isFiber(fiber); fiber = fiber.return) {
    const props = fiber.memoizedProps;
    const value = props instanceof Object && 'value' in props ? props.value : null;
    if (fiber.tag === CONTEXT_PROVIDER && isGivenStore(value)) stores.add(value);
  }
  return stores;
}

let counter: SelectorVisits | null = null;
let counting = false;
let inPass = 0;
let visits = 0;
let passes = 0;

const visiting = () => counting && inPass > 0;
const counted = new WeakSet<Visit | Each>();

function countedVisit(visit: Visit): Visit {
  if (counted.has(visit)) return visit;
  const each: Visit = (node, position, parent, index) => {
    if (visiting()) visits += 1;
    return visit(node, position, parent, index);
  };
  counted.add(each);
  return each;
}

function countedEach(each: Each): Each {
  if (counted.has(each)) return each;
  const countedOne: Each = (node, offset, index) => {
    if (visiting()) visits += 1;
    each(node, offset, index);
  };
  counted.add(countedOne);
  return countedOne;
}

// Counts the nodes the fragment walks reach and the children read by index; a walk that recurses
// hands its children the callback already counted.
function countFragmentWalks() {
  const walks: FragmentWalks = Fragment.prototype;
  const { forEach, nodesBetween, child } = walks;
  walks.forEach = function countedForEach(this: Fragment, each) {
    forEach.call(this, countedEach(each));
  };
  walks.nodesBetween = function countedNodesBetween(this: Fragment, from, to, visit, ...rest) {
    nodesBetween.call(this, from, to, countedVisit(visit), ...rest);
  };
  walks.child = function countedChild(this: Fragment, index) {
    if (visiting()) visits += 1;
    return child.call(this, index);
  };
}

function countPasses(store: GivenStore) {
  const set = store.set.bind(store);
  store.set = (value) => {
    inPass += 1;
    if (counting) passes += 1;
    try {
      set(value);
    } finally {
      inPass -= 1;
    }
  };
}

/**
 * Installs the counter on `window.selectorVisits` once the editor has mounted, around the stores of
 * the context providers above the document's element; false while there are none.
 */
export function installSelectorVisits(): boolean {
  if (counter) return true;
  const element = document.querySelector('.de-document-editor__content');
  const stores = element ? storesAbove(element) : new Set<GivenStore>();
  if (stores.size === 0) return false;
  countFragmentWalks();
  for (const store of stores) countPasses(store);
  counter = {
    start() {
      visits = 0;
      passes = 0;
      counting = true;
    },
    stop() {
      counting = false;
      return { visits, passes };
    },
  };
  Object.assign(window, { selectorVisits: counter });
  return true;
}
