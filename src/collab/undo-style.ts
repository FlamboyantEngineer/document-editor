// A position surviving a move does not imply the block still has this writer's style.
// Keep fields another writer changed since, including a newer choice of heading level.
import type { Node } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import {
  AttrStep,
  type Mappable,
  ReplaceAroundStep,
  ReplaceStep,
  type Step,
} from 'prosemirror-transform';
import { isString } from '../utils/value-guards.js';
import { sameValue } from './undo-narrow.js';

/** Markup of a styled text block, without its contents. */
export function styledBlock(step: Step, after: Node): Node | null {
  const around =
    step instanceof ReplaceAroundStep &&
    step.gapFrom === step.from + 1 &&
    step.gapTo === step.to - 1 &&
    step.insert === 1;
  if (!around && !(step instanceof AttrStep)) return null;
  const block = after.nodeAt(step instanceof AttrStep ? step.pos : step.from);
  return block?.isTextblock ? block.copy() : null;
}

/**
 * A peer style replaces the opening token of the same block. AttrStep.map treats that
 * position as deleted. Recover it only for the same stable element, never its neighbour.
 */
export function mapStyle(
  step: Step,
  later: Mappable,
  { doc, expected }: { doc: Node; expected: Node | null },
): Step | null {
  const mapped = step.map(later);
  if (!expected || !(step instanceof AttrStep)) return mapped;
  const pos = later.map(step.pos);
  const now = doc.nodeAt(pos);
  const id: unknown = expected.attrs.dataId;
  if (id && now?.attrs.dataId !== id) return null;
  return (
    mapped ?? (id && now?.type === expected.type ? new AttrStep(pos, step.attr, step.value) : null)
  );
}

// A later choice belongs to that writer even if its value has since come back to ours.
export interface PeerStyle {
  readonly id: string;
  readonly fields: readonly string[];
}

export function peerStyle(step: Step, before: Node, after: Node): PeerStyle | null {
  const at =
    step instanceof AttrStep
      ? step.pos
      : step instanceof ReplaceAroundStep || step instanceof ReplaceStep
        ? step.from
        : null;
  if (at === null) return null;
  const block = after.nodeAt(at);
  const id: unknown = block?.attrs.dataId;
  if (!block?.isTextblock || !isString(id)) return null;
  const was = before.nodeAt(at);
  if (!was || was.attrs.dataId !== id) return null;
  const fields = Object.keys(block.attrs).filter(
    (key) => !sameValue(was.attrs[key], block.attrs[key]),
  );
  if (was.type !== block.type) fields.push('type');
  return { id, fields };
}

export function subsequentStyles(
  steps: readonly { peerStyle: PeerStyle | null }[],
  offset: number,
) {
  return (expected: Node | null) => {
    const fields = new Set<string>();
    if (!expected) return { expected, fields };
    for (let i = offset + 1; i < steps.length; i++) {
      const style = steps[i]?.peerStyle;
      if (style && style.id === expected.attrs.dataId)
        for (const key of style.fields) fields.add(key);
    }
    return { expected, fields };
  };
}

type Applied = 'applied' | 'kept' | null;

interface StyleTarget {
  expected: Node | null;
  fields: ReadonlySet<string>;
}

function previousStyle(
  before: Node,
  now: Node,
  { expected, fields }: StyleTarget & { expected: Node },
) {
  const later = (key: string) => fields.has(key) || !sameValue(now.attrs[key], expected.attrs[key]);
  // If a newer heading level cannot be expressed by the paragraph, keep the heading
  // while undoing any independent class change shared by the two node types.
  const keepType =
    now.type !== expected.type ||
    fields.has('type') ||
    Object.keys(now.attrs).some((key) => later(key) && !Object.hasOwn(before.attrs, key));
  const type = keepType ? now.type : before.type;
  const attrs = { ...(keepType ? now.attrs : before.attrs) };
  let kept = keepType;
  for (const key of Object.keys(attrs)) {
    if (!Object.hasOwn(before.attrs, key)) continue;
    if (!later(key)) attrs[key] = before.attrs[key] as unknown;
    else if (Object.hasOwn(now.attrs, key)) {
      attrs[key] = now.attrs[key] as unknown;
      if (!sameValue(before.attrs[key], expected.attrs[key])) kept = true;
    }
  }
  return { type, attrs, kept };
}

/** Returns null when the original inverse still applies unchanged. */
export function restoreStyle(
  tr: Transaction,
  step: Step,
  { expected, fields }: StyleTarget,
): Applied {
  if (!expected) return null;
  if (step instanceof AttrStep) {
    const now = tr.doc.nodeAt(step.pos);
    return now?.type === expected.type &&
      !fields.has(step.attr) &&
      sameValue(now.attrs[step.attr], expected.attrs[step.attr])
      ? null
      : 'kept';
  }
  return step instanceof ReplaceAroundStep ? restoreMarkup(tr, step, { expected, fields }) : null;
}

function restoreMarkup(
  tr: Transaction,
  step: ReplaceAroundStep,
  { expected, fields }: StyleTarget & { expected: Node },
): Applied {
  const now = tr.doc.nodeAt(step.from);
  const before = step.slice.content.firstChild;
  if (!before?.isTextblock || !now?.isTextblock || now.attrs.dataId !== expected.attrs.dataId)
    return 'kept';
  if (!fields.size && now.sameMarkup(expected)) return null;
  const { type, attrs, kept } = previousStyle(before, now, { expected, fields });
  if (now.hasMarkup(type, attrs, now.marks)) return 'kept';
  const $pos = tr.doc.resolve(step.from);
  const index = $pos.index();
  if (!$pos.parent.canReplaceWith(index, index + 1, type) || !type.validContent(now.content))
    return 'kept';
  tr.setNodeMarkup(step.from, type, attrs, now.marks);
  return kept ? 'kept' : 'applied';
}
