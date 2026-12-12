// The same split runs on the editing peer, the room guard and a reader arriving later.
// New wrappers use the identity of their first column, so all three choose the same IDs.
import type { Node } from 'prosemirror-model';
import { Transform } from 'prosemirror-transform';
import { derivedId } from '../model/element-id.js';
import { LAYOUT_SECTION_NODE } from '../model/schema/block-layout-nodes.js';
import { findDocumentLayoutPreset } from '../model/schema/layout-presets.js';
import { validId } from './element-id-counts.js';

function empty(column: Node): boolean {
  const first = column.firstChild;
  return column.childCount === 1 && first?.type.name === 'paragraph' && first.content.size === 0;
}

function fill(columns: Node[], count: number, { key, node }: { key: string; node: Node }) {
  const { layout_column: column, paragraph } = node.type.schema.nodes;
  if (column && paragraph) {
    for (let i = columns.length; i < count; i++) {
      const content = paragraph.create({ dataId: derivedId(`${key}:text:${i}`) });
      columns.push(column.create({ dataId: derivedId(`${key}:column:${i}`) }, content));
    }
  }
}

function addedSection(
  section: Node,
  columns: Node[],
  { count, preset }: { count: number; preset: string },
) {
  const first = columns[0];
  const id = first && validId(first);
  const key = `layout:${id ?? ''}:${preset}`;
  fill(columns, count, { key, node: section });
  return section.type.create({ preset, dataId: id ? derivedId(key) : null }, columns);
}

/** Groups every nonempty surplus column in reading order under the new preset. */
export function overflowSections(section: Node, preset: string, count: number): Node[] {
  const surplus = section.children.slice(count).filter((column) => !empty(column));
  const sections: Node[] = [];
  for (let at = 0; at < surplus.length; at += count) {
    sections.push(addedSection(section, surplus.slice(at, at + count), { count, preset }));
  }
  return sections;
}

/** A section and its overflow fitted to a known preset, or null for an unknown one. */
export function repairedLayout(node: Node, preset: string): Node[] | null {
  if (node.type.name !== LAYOUT_SECTION_NODE) return null;
  const count = findDocumentLayoutPreset(preset)?.widths.length;
  if (!count) return null;
  const kept = node.children.slice(0, count);
  if (count > node.childCount) fill(kept, count, { key: String(validId(node)), node });
  const first = node.type.create({ ...node.attrs, preset }, kept);
  return [first, ...overflowSections(node, preset, count)];
}

/**
 * Previews the repair of every known layout preset in an existing document without changing it.
 * The original document is returned when all counts match or the presets are unknown.
 */
export function previewLayoutRepairs(doc: Node): Node {
  const fixes: { pos: number; size: number; sections: Node[] }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== LAYOUT_SECTION_NODE) return;
    const preset = String(node.attrs.preset);
    if (node.childCount === findDocumentLayoutPreset(preset)?.widths.length) return;
    const sections = repairedLayout(node, preset);
    if (sections) fixes.push({ pos, size: node.nodeSize, sections });
  });
  const tr = new Transform(doc);
  for (const { pos, size, sections } of fixes.reverse()) tr.replaceWith(pos, pos + size, sections);
  return tr.doc;
}
