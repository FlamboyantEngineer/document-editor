// What a paste may hand ProseMirror: a slice whose every node holds content its type allows, at
// the depths the slice is open (DOCE-EDITING-5.7). A copy cut open inside a caption holder, HTML
// another editor cut open at depths of its own schema, and a parse that puts a holder in a holder
// all make slices that do not fit; ProseMirror's replace and the plugins after it throw on them.
// The open depths a copy writes in its HTML (`data-pm-slice`) are read only from this editor's own
// copies, which the clipboard serializer stamps.

import {
  DOMParser,
  DOMSerializer,
  Fragment,
  type Node as ProseMirrorNode,
  type NodeType,
  type ParseOptions,
  type Schema,
  Slice,
} from 'prosemirror-model';
import { isElement } from '../utils/is-element.js';

/** The attribute this editor's clipboard serializer stamps a copy's first element with. */
export const OWN_COPY_ATTR = 'data-doc-copy';

const SLICE_ATTR = 'data-pm-slice';

// A fitted run of nodes, with how deep it is open at each end.
interface Part {
  readonly content: Fragment;
  readonly openStart: number;
  readonly openEnd: number;
}

// The content `type` takes in place of `content`, or null when it cannot hold it. A node open at
// its start is the end of one cut out, and is given nothing before its content; a node closed at
// an end is filled there, as `createAndFill` does, so a list item that starts with a list gets its
// empty paragraph.
function heldContent(
  type: NodeType,
  content: Fragment,
  { openStart, openEnd }: { openStart: boolean; openEnd: boolean },
): Fragment | null {
  const before = type.contentMatch.fillBefore(content);
  if (!before) return null;
  const marked = allowedMarks(type, content);
  const start = openStart ? marked : before.append(marked);
  if (openEnd) return start;
  const after = type.contentMatch
    .matchFragment(before.append(content))
    ?.fillBefore(Fragment.empty, true);
  return after ? start.append(after) : null;
}

// The content with the marks `type` does not take off its children.
function allowedMarks(type: NodeType, content: Fragment): Fragment {
  let changed = false;
  const children: ProseMirrorNode[] = [];
  content.forEach((child) => {
    const marks = type.allowedMarks(child.marks);
    changed ||= marks !== child.marks;
    children.push(marks === child.marks ? child : child.mark(marks));
  });
  return changed ? Fragment.fromArray(children) : content;
}

// A node fitted at its open depths: kept, with its content fitted, or given back as its fitted
// content when its type cannot hold that.
function fitNode(node: ProseMirrorNode, openStart: number, openEnd: number): Part {
  if (node.isLeaf) return { content: Fragment.from(node), openStart: 0, openEnd: 0 };
  const inner = fitContent(node.content, Math.max(openStart - 1, 0), Math.max(openEnd - 1, 0));
  const open = { openStart: openStart > 0, openEnd: openEnd > 0 };
  const held = heldContent(node.type, inner.content, open);
  if (!held) return inner;
  return {
    content: Fragment.from(held === node.content ? node : node.copy(held)),
    openStart: open.openStart ? inner.openStart + 1 : 0,
    openEnd: open.openEnd ? inner.openEnd + 1 : 0,
  };
}

// Each node of a fragment fitted, the first open at `openStart`, the last at `openEnd`.
function fitContent(content: Fragment, openStart: number, openEnd: number): Part {
  const last = content.childCount - 1;
  const parts: Part[] = [];
  content.forEach((child, _offset, index) => {
    parts.push(fitNode(child, index === 0 ? openStart : 0, index === last ? openEnd : 0));
  });
  const same = parts.every(
    (part, index) =>
      part.content.childCount === 1 && part.content.firstChild === content.child(index),
  );
  const first = parts[0];
  const end = parts.at(-1);
  return {
    content: same
      ? content
      : Fragment.fromArray(parts.flatMap((part) => contentNodes(part.content))),
    openStart: first && first.content.size > 0 ? first.openStart : 0,
    openEnd: end && end.content.size > 0 ? end.openEnd : 0,
  };
}

const contentNodes = (content: Fragment): ProseMirrorNode[] => {
  const nodes: ProseMirrorNode[] = [];
  content.forEach((node) => nodes.push(node));
  return nodes;
};

/**
 * The slice with every node holding content its type allows at the depths it is open: a node
 * that cannot hold what it was given gives its content to its parent instead, a closed node is
 * filled as its type needs, and the open depths are those the content has. Given smaller open
 * depths, the nodes below them are closed. A slice that fits is returned as it is.
 */
export function fitSlice(
  slice: Slice,
  { openStart = slice.openStart, openEnd = slice.openEnd } = {},
): Slice {
  const part = fitContent(slice.content, openStart, openEnd);
  if (
    part.content === slice.content &&
    part.openStart === slice.openStart &&
    part.openEnd === slice.openEnd
  )
    return slice;
  return new Slice(part.content, part.openStart, part.openEnd);
}

/**
 * The slice closed at its end above the outermost node open there whose content its type does not
 * take as it is, such as a figure cut open in its caption: a paste over the whole document has
 * nothing after it for that node to join, and ProseMirror would close it without what its type
 * needs after the caption (DOCE-EDITING-5.7). The node is then filled as its type needs.
 */
export function closeUnfinishedEnd(slice: Slice): Slice {
  let node = slice.content.lastChild;
  for (let depth = 1; node && depth <= slice.openEnd; depth += 1) {
    if (!node.isTextblock && !node.type.validContent(node.content))
      return fitSlice(slice, { openEnd: depth - 1 });
    node = node.lastChild;
  }
  return slice;
}

// The open depths a copy wrote in pasted HTML, on the parsed element, one around it, or one in it.
function writtenDepths(dom: globalThis.Node): { openStart: number; openEnd: number } | null {
  if (!isElement(dom)) return null;
  const sliced = dom.closest(`[${SLICE_ATTR}]`) ?? dom.querySelector(`[${SLICE_ATTR}]`);
  const written = /^(\d+) (\d+)/.exec(sliced?.getAttribute(SLICE_ATTR) ?? '');
  return written ? { openStart: Number(written[1]), openEnd: Number(written[2]) } : null;
}

/**
 * Pasted HTML whose open depths ProseMirror may read: those this editor's own copies write. Any
 * other HTML loses them, and is read as whole content.
 */
export function ownSliceDepths(html: string, document: Document): string {
  if (!html.includes(SLICE_ATTR) || html.includes(OWN_COPY_ATTR)) return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  const sliced = template.content.querySelectorAll(`[${SLICE_ATTR}]`);
  if (sliced.length === 0) return html;
  for (const element of sliced) element.removeAttribute(SLICE_ATTR);
  return template.innerHTML;
}

/**
 * The clipboard's parser: the schema's, whose every parsed slice fits (`fitSlice`), closed to the
 * depths the copy wrote, as ProseMirror would close it next, so it has no node left to close.
 */
export function clipboardParser(schema: Schema): DOMParser {
  const parser = new DOMParser(schema, DOMParser.fromSchema(schema).rules);
  const parse = parser.parseSlice.bind(parser);
  parser.parseSlice = (dom: globalThis.Node, options?: ParseOptions) => {
    const written = writtenDepths(dom);
    // The view discards a final <br> from external HTML as browser padding. In our own
    // serialized slices every <br> is authored, so use the schema's rules for them.
    const slice = parse(
      dom,
      written ? { context: options?.context, preserveWhitespace: true } : options,
    );
    return fitSlice(slice, {
      openStart: Math.min(slice.openStart, written?.openStart ?? slice.openStart),
      openEnd: Math.min(slice.openEnd, written?.openEnd ?? slice.openEnd),
    });
  };
  return parser;
}

/** The clipboard's serializer: the schema's, stamping a copy's first element as this editor's. */
export function clipboardSerializer(schema: Schema): DOMSerializer {
  const { nodes, marks } = DOMSerializer.fromSchema(schema);
  const serializer = new DOMSerializer(nodes, marks);
  const serialize = serializer.serializeFragment.bind(serializer);
  serializer.serializeFragment = (fragment, options, target) => {
    const dom = serialize(fragment, options, target);
    const first = dom.firstChild;
    if (isElement(first)) first.setAttribute(OWN_COPY_ATTR, 'true');
    return dom;
  };
  return serializer;
}
