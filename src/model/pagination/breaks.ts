import type { Node } from 'prosemirror-model';
import { type PageCursor, peekBlock } from './page-cursor.js';
import type { LayoutBlock, LayoutRules } from './page-layout.js';

// A manual break ends the nearest page even inside a stack that would fit whole. Cells and list
// items cannot contain one. In columns, each column fills independently up to its first break.
type Break = 'inside' | 'end' | null;
const breaks = new WeakMap<Node, Break>();
const stacks = new Set([
  'blockquote',
  'script_block',
  'dynamic_template',
  'layout_column',
  'layout_section',
]);

export function manualBreak(node: Node): Break {
  if (node.type.name === 'page_break') return 'end';
  if (!stacks.has(node.type.name)) return null;
  const known = breaks.get(node);
  if (known !== undefined) return known;
  const columns = node.type.name === 'layout_section';
  let found: Break = null;
  for (let index = 0; index < node.childCount; index += 1) {
    const child = manualBreak(node.child(index));
    if (!child) continue;
    if (child === 'inside' || (!columns && index + 1 < node.childCount)) {
      found = 'inside';
      break;
    }
    found = 'end';
    if (!columns) break;
  }
  breaks.set(node, found);
  return found;
}

/** A heading's level for keeping headings together, with a document title at level zero. */
export function headingLevel(node: Node | undefined): number | null {
  if (node?.type.name !== 'heading') return null;
  if (node.attrs.docTitle) return 0;
  const level = Number(node.attrs.level);
  return Number.isFinite(level) && level >= 1 ? level : 1;
}

/** Whether moving the second block to the next page should also move its heading. */
export function keepsHeading(before: Node, next: Node, rules: LayoutRules): boolean {
  const level = headingLevel(before);
  if (level === null || rules[before.type.name]?.endsPage) return false;
  const deeper = headingLevel(next);
  return deeper === null ? rules[next.type.name]?.keepsWithHeading === true : deeper > level;
}

// The blocks a heading keeps on its page: the deeper headings under it, and the block they head
// when that block keeps with a heading.
export function headingGroup(cursor: PageCursor, rules: LayoutRules): LayoutBlock[] {
  const group: LayoutBlock[] = [];
  for (;;) {
    const block = peekBlock(cursor, group.length);
    if (!block) break;
    const level = headingLevel(block.node);
    const previous = group.at(-1);
    if (previous && !keepsHeading(previous.node, block.node, rules)) break;
    group.push(block);
    if (level === null) break;
  }
  return group;
}

// Custom splitters may return several fragments or change the node type. Carry the break to
// the final fragment, without changing the caller's objects or reading lazy built-in tables.
const endAfter = new WeakMap<LayoutBlock, boolean>();

export function continuations(tail: LayoutBlock[], ends: boolean | undefined) {
  if (ends === undefined) return tail;
  return tail.map((part, index) => {
    const copy = { ...part };
    endAfter.set(copy, ends && index === tail.length - 1);
    return copy;
  });
}

export function endOfBlock(block: LayoutBlock, rule: boolean | undefined) {
  return endAfter.get(block) ?? rule;
}
