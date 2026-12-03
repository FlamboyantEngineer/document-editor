// The maps of a local step made again with its range fitted (DOCE-COLLAB-4.13), mirroring the
// local step so later local steps inside what it inserted keep their places.

import type { Fragment, Slice } from 'prosemirror-model';
import { type Mapping, ReplaceStep, type Step, StepMap } from 'prosemirror-transform';

// The maps of a step that made a local replacement again, its own slice mirroring the local step:
// where fitting typing made a block around it, the block's opening stands before the typing, and
// later local steps inside the typing, such as a split, keep their offsets in it.
export function appendRefitted(
  mapping: Mapping,
  at: { made: Step; slice: Slice; mirror: number },
): void {
  const { made, slice, mirror } = at;
  const inside = made instanceof ReplaceStep ? depthOf(made.slice.content, slice) : null;
  if (!inside || !(made instanceof ReplaceStep)) {
    mapping.appendMap(made.getMap(), mirror);
    return;
  }
  const start = made.from + inside;
  mapping.appendMap(new StepMap([made.from, made.to - made.from, inside]));
  mapping.appendMap(new StepMap([start, 0, slice.size]), mirror);
  mapping.appendMap(new StepMap([start + slice.size, 0, made.slice.size - inside - slice.size]));
}

// How many single blocks `content` wraps around the slice's content; null when it does not.
function depthOf(content: Fragment, slice: Slice): number | null {
  if (slice.openStart + slice.openEnd > 0) return null;
  let inner = content;
  let depth = 0;
  while (!inner.eq(slice.content) && inner.childCount === 1 && inner.firstChild?.isBlock) {
    inner = inner.firstChild.content;
    depth += 1;
  }
  return inner.eq(slice.content) ? depth : null;
}
