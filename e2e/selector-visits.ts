// Counts the document's nodes the chrome's selectors visit (specs/LABS.md DOCE-LABS-2.8): the nodes
// a walk of the document reaches (`forEach`, `nodesBetween` and what calls them, such as
// `descendants` and `textBetween`) and the children read by index (`child`), while the editor's
// store gives its parts a new state (`set`), where each part's selector runs. A selector that walks
// the whole document on every key shows as one more document's worth of nodes per key, which a
// time per key would hide in the runner's noise.

/** The counter `installSelectorVisits` puts on the page's global object. */
export interface SelectorVisits {
  /** Starts counting from zero. */
  start(): void;
  /** Stops counting and returns the nodes visited, and the store's states given, since `start`. */
  stop(): { readonly visits: number; readonly passes: number };
}

declare global {
  var selectorVisits: SelectorVisits | undefined;
}

/**
 * Installs the counter in a page whose editor has mounted. It finds the editor's stores as the values
 * of the context providers above the document's element (React's fiber, as the commit counter reads
 * it), and ProseMirror's node and fragment classes from the state a store holds. Self-contained,
 * so a browser test can pass it to `page.evaluate`.
 */
export function installSelectorVisits(): boolean {
  interface Fiber {
    readonly tag: number;
    readonly memoizedProps: unknown;
    readonly return: Fiber | null;
  }
  interface Store {
    set: (value: unknown) => void;
    readonly get: () => { readonly state?: { readonly doc?: object } } | null;
    readonly subscribe: unknown;
    readonly drawn: unknown;
  }
  type Visit = (...args: unknown[]) => unknown;
  type Walk = (this: unknown, ...args: unknown[]) => unknown;
  const CONTEXT_PROVIDER = 10;
  const owner = globalThis as unknown as { selectorVisits?: SelectorVisits };
  if (owner.selectorVisits) return true;
  const element = document.querySelector('.de-document-editor__content');
  const key = element && Object.keys(element).find((name) => name.startsWith('__reactFiber$'));
  let fiber = key ? ((element as unknown as Record<string, Fiber | undefined>)[key] ?? null) : null;
  const stores = new Set<Store>();
  for (; fiber; fiber = fiber.return) {
    const value = (fiber.memoizedProps as { value?: Partial<Store> } | null)?.value;
    if (
      fiber.tag === CONTEXT_PROVIDER &&
      typeof value?.set === 'function' &&
      typeof value.get === 'function' &&
      typeof value.drawn === 'function' &&
      typeof value.subscribe === 'function'
    ) {
      stores.add(value as Store);
    }
  }
  const doc = [...stores].map((store) => store.get()?.state?.doc).find(Boolean) as
    { content?: object } | undefined;
  const fragment = doc?.content
    ? (Object.getPrototypeOf(doc.content) as Record<string, Walk>)
    : null;
  if (stores.size === 0 || !fragment) return false;

  let counting = false;
  let inPass = 0;
  let visits = 0;
  let passes = 0;
  const counted = new WeakSet<Visit>();
  const countedVisit = (visit: Visit): Visit => {
    if (counted.has(visit)) return visit;
    const each: Visit = (...args) => {
      if (counting && inPass > 0) visits += 1;
      return visit(...args);
    };
    counted.add(each);
    return each;
  };
  // A walk's callback is the first argument of `forEach` and the third of `nodesBetween`; a walk
  // that recurses hands its children the callback already counted.
  const wrapWalk = (name: string, at: number) => {
    const original = fragment[name];
    if (!original) return;
    fragment[name] = function (this: unknown, ...args: unknown[]) {
      const visit = args[at];
      if (typeof visit === 'function') args[at] = countedVisit(visit as Visit);
      return original.apply(this, args);
    };
  };
  wrapWalk('forEach', 0);
  wrapWalk('nodesBetween', 2);
  const child = fragment.child;
  if (child) {
    fragment.child = function (this: unknown, ...args: unknown[]) {
      if (counting && inPass > 0) visits += 1;
      return child.apply(this, args);
    };
  }
  for (const store of stores) {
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
  owner.selectorVisits = {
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
  return true;
}
