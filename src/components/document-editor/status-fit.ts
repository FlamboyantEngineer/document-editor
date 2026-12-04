// Which of the status bar's items give way while the bar is too narrow for all of them: they leave
// the bar one at a time, in a fixed order, for its "more" popover, and come back in the reverse
// order once the room each of them took is free again.

import { useLayoutEffect, useRef, useState } from 'react';

// The editor's status items that give way when the bar is too narrow, in the order they leave.
const GIVE_WAY = ['words', 'proofing', 'zoom', 'layout'];

// The room the bar's two ends would need beside each other, and the room the bar gives them; null
// while the bar is not laid out.
function roomOf(bar: HTMLElement | null, start: HTMLElement | null, end: HTMLElement | null) {
  const style = bar?.ownerDocument.defaultView?.getComputedStyle(bar);
  if (!bar || !start || !end || !style) return null;
  const padding =
    (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
  const inner = bar.clientWidth - padding;
  if (inner <= 0) return null;
  const needed = start.offsetWidth + end.offsetWidth + (Number.parseFloat(style.columnGap) || 0);
  return { needed, free: inner - needed };
}

/** Where the bar stands: the items that may leave, those that left and the room each one took. */
interface Fit {
  readonly candidates: readonly string[];
  readonly collapsed: readonly string[];
  readonly took: ReadonlyMap<string, number>;
}

// The next step: an item to move out while the ends do not fit, or the last moved out back in once
// the room it took is free; null when the bar stays as it is.
function nextStep(free: number, { candidates, collapsed, took }: Fit): readonly string[] | null {
  if (free < 0) {
    const next = candidates.find((id) => !collapsed.includes(id));
    return next ? [...collapsed, next] : null;
  }
  const last = collapsed.at(-1);
  if (last === undefined) return null;
  return free >= (took.get(last) ?? Infinity) + 1 ? collapsed.slice(0, -1) : null;
}

/**
 * The status items moved out of the bar for its "more" popover (DOCE-EDITOR-5.8): while its two
 * ends do not fit beside each other on one line, the next of `ids` that gives way leaves it, the
 * words first, then the proofing, the zoom and the layout switch; an item comes back once the room
 * it took is free again. The bar is measured as it is drawn and whenever it or its ends change size.
 * Returns the items moved out and the refs the bar and its two ends take.
 */
export function useStatusFit(ids: readonly string[]) {
  const barRef = useRef<HTMLElement>(null);
  const startRef = useRef<HTMLElement>(null);
  const endRef = useRef<HTMLElement>(null);
  const [collapsed, setCollapsed] = useState<readonly string[]>([]);
  const key = GIVE_WAY.filter((id) => ids.includes(id)).join(' ');
  // The room each item moved out freed, by the ends' width before and after it left.
  const took = useRef(new Map<string, number>());
  const pending = useRef<{ id: string; needed: number } | null>(null);
  useLayoutEffect(() => {
    const candidates = key ? key.split(' ') : [];
    const current = collapsed.filter((id) => candidates.includes(id));
    const fit = () => {
      const room = roomOf(barRef.current, startRef.current, endRef.current);
      if (!room) return;
      const left = pending.current;
      if (left && current.at(-1) === left.id) took.current.set(left.id, left.needed - room.needed);
      pending.current = null;
      const next = nextStep(room.free, { candidates, collapsed: current, took: took.current });
      if (!next) return;
      const added = next.at(-1);
      if (next.length > current.length && added)
        pending.current = { id: added, needed: room.needed };
      setCollapsed(next);
    };
    fit();
    const Observer = barRef.current?.ownerDocument.defaultView?.ResizeObserver;
    if (!Observer) return undefined;
    const observer = new Observer(fit);
    for (const part of [barRef.current, startRef.current, endRef.current]) {
      if (part) observer.observe(part);
    }
    return () => observer.disconnect();
  }, [collapsed, key]);
  const candidates = key.split(' ');
  return {
    collapsed: collapsed.filter((id) => candidates.includes(id)),
    barRef,
    startRef,
    endRef,
  };
}
