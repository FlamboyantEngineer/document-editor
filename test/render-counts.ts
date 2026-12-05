import type { JsonValue } from '../src/utils/value-guards.js';
// Counts React's work (specs/LABS.md DOCE-LABS-2.7): the commits in every React root of the page
// and the components each commit drew, through a stand-in for the React DevTools hook, which React
// calls after every commit in every build. `test/setup.ts` installs it before React loads; the
// browser tests install the same function in the page (`page.addInitScript`).

/** What React did while it was counted. */
export interface CommitCounts {
  /** Commits, in every React root of the page, an empty one (nothing drawn) included. */
  readonly commits: number;
  /** Components drawn again, by display name, summed over the commits. */
  readonly drawn: Readonly<Record<string, number>>;
  /** Components drawn for the first time, by display name. */
  readonly mounted: Readonly<Record<string, number>>;
  /** Context providers whose value changed, by the context's display name. */
  readonly contexts: Readonly<Record<string, number>>;
}

/** The counter `installCommitCounter` puts on the page's global object. */
export interface CommitCounter {
  /** Starts counting from zero. */
  start: () => void;
  /** Stops counting and returns what was counted since `start`. */
  stop: () => CommitCounts;
}

declare global {
  var commitCounter: CommitCounter | undefined;
}
// The parts of React's fibers the count reads. Tags and the performed-work flag are React's own
// (ReactWorkTags, ReactFiberFlags), the same in every build since React 17.
interface Fiber {
  readonly tag: number;
  /** A component's function or class, a memo, a forward ref or a context; a host's tag name. */
  readonly type: Named | string | null;
  readonly elementType: Named | string | null;
  readonly flags: number;
  readonly child: Fiber | null;
  readonly sibling: Fiber | null;
  readonly alternate: Fiber | null;
  readonly memoizedProps: FiberProps | null;
}

// The props a fiber drew with: a context provider's value among them.
interface FiberProps {
  readonly value?: unknown;
}
interface Named {
  readonly displayName?: string;
  readonly name?: string;
  readonly render?: Named;
}
interface Hook {
  supportsFiber?: boolean;
  renderers?: Map<number, unknown>;
  inject?: (renderer: JsonValue) => number;
  onCommitFiberRoot?: (id: number, root: { current: Fiber }, ...rest: unknown[]) => void;
  onCommitFiberUnmount?: () => void;
  onPostCommitFiberRoot?: () => void;
  onScheduleFiberRoot?: () => void;
  setStrictMode?: () => void;
}

declare global {
  var __REACT_DEVTOOLS_GLOBAL_HOOK__: Hook | undefined;
}

/**
 * Installs the counter as the React DevTools hook, so it must run before React loads. Self-contained
 * (no imports, no closures over this module), so a browser test can pass it to `addInitScript`.
 * Where a hook is already installed (React DevTools), it keeps it and only counts beside it.
 */
export function installCommitCounter(): void {
  const FUNCTION = 0;
  const CLASS = 1;
  const CONTEXT_PROVIDER = 10;
  const FORWARD_REF = 11;
  const SIMPLE_MEMO = 15;
  const PERFORMED_WORK = 1;
  const global = globalThis;
  if (global.commitCounter) return;

  // A memo component with its own comparison is two fibers, the memo and the function it wraps:
  // only the function is counted, so each component counts once.
  const nameOf = (fiber: Fiber): string | null => {
    if (![FUNCTION, CLASS, FORWARD_REF, SIMPLE_MEMO].includes(fiber.tag)) return null;
    const outer = fiber.elementType instanceof Object ? fiber.elementType : null;
    const inner = fiber.type instanceof Object ? fiber.type : null;
    return (
      outer?.displayName ??
      inner?.displayName ??
      inner?.render?.displayName ??
      inner?.render?.name ??
      (inner?.name || '(anonymous)')
    );
  };

  let counting = false;
  let counts = { commits: 0, drawn: {}, mounted: {}, contexts: {} };
  // Counts one more of a name, in the counts being kept.
  const add = (kind: 'drawn' | 'mounted' | 'contexts', name: string) => {
    const record: Record<string, number> = counts[kind];
    record[name] = (record[name] ?? 0) + 1;
  };
  const visitMounted = (fiber: Fiber) => {
    const name = nameOf(fiber);
    if (name) add('mounted', name);
    for (let child = fiber.child; child; child = child.sibling) visitMounted(child);
  };
  // A fiber this commit reached is new in it; a subtree React skipped keeps its children, flags
  // from an earlier commit and all, so the walk descends only where the child pointer changed.
  const visit = (fiber: Fiber) => {
    const before = fiber.alternate;
    if (!before) {
      visitMounted(fiber);
      return;
    }
    const name = nameOf(fiber);
    if (name && fiber.flags & PERFORMED_WORK) add('drawn', name);
    if (
      fiber.tag === CONTEXT_PROVIDER &&
      fiber.memoizedProps?.value !== before.memoizedProps?.value
    ) {
      const context = fiber.type instanceof Object ? fiber.type.displayName : undefined;
      add('contexts', context ?? '(context)');
    }
    if (fiber.child === before.child) return;
    for (let child = fiber.child; child; child = child.sibling) visit(child);
  };
  const countCommit = (root: { current: Fiber }) => {
    if (!counting) return;
    counts.commits += 1;
    visit(root.current);
  };

  const existing = global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  if (existing) {
    const original = existing.onCommitFiberRoot;
    existing.onCommitFiberRoot = (id, root, ...rest) => {
      countCommit(root);
      original?.call(existing, id, root, ...rest);
    };
  } else {
    let renderers = 0;
    global.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      renderers: new Map(),
      inject: () => (renderers += 1),
      onCommitFiberRoot: (_id, root) => {
        countCommit(root);
      },
      onCommitFiberUnmount: () => undefined,
      onPostCommitFiberRoot: () => undefined,
      onScheduleFiberRoot: () => undefined,
      setStrictMode: () => undefined,
    };
  }
  global.commitCounter = {
    start() {
      counts = { commits: 0, drawn: {}, mounted: {}, contexts: {} };
      counting = true;
    },
    stop() {
      counting = false;
      return counts;
    },
  };
}

// A browser test reads the types and the function from Node, where there is no React to count.
if (typeof window !== 'undefined') installCommitCounter();

/** The components drawn, summed over their names. */
export const totalDrawn = (counts: CommitCounts) =>
  Object.values(counts.drawn).reduce((sum, count) => sum + count, 0);

/**
 * Counts React's commits and the components drawn while `action` runs, until it settles. Wrap
 * React's work in `act` inside `action` (user-event does), so the renders it starts, deferred ones
 * included, finish before the count stops.
 */
export async function countCommits(action: () => Promise<void> | void): Promise<CommitCounts> {
  const counter = globalThis.commitCounter;
  if (!counter) throw new Error('The render counter is not installed: import it before React.');
  counter.start();
  try {
    await action();
  } catch (error) {
    // Stops before the error goes on, so the next count starts clean.
    counter.stop();
    throw error;
  }
  return counter.stop();
}
