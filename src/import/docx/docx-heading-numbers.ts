// Typed prefixes are ambiguous. Import keeps them unless the host requests detection or the
// previous policy. Index sibling groups and their parents while heading text is read once.

import type { StoredNode } from '../../model/format/document-format.js';
import { formatRoman } from '../../model/numbering/numbering-format.js';
import { isNumber } from '../../utils/value-guards.js';
import type { ImportWarnings } from '../import-warnings.js';

const PREFIXES: readonly RegExp[] = [
  /^\d+(?:\.\d+)+\.?(?=\s)/,
  /^[A-Z](?:\.\d+)+\.?(?=\s)/,
  /^\d+[.)](?=\s)/,
  /^[IVXLCDM]+[.)](?=\s)/,
  /^[A-Za-z][.)](?=\s)/,
  /^\d+(?=\t)/,
];

const BARE = /^(\d+)(?= )/;

// The text a heading starts with, up to its first node that is not text.
function leadingText(heading: StoredNode): string {
  let text = '';
  for (const node of heading.content ?? []) {
    if (node.type !== 'text') break;
    text += node.text ?? '';
  }
  return text;
}

// The heading with its first `length` characters taken off, across its text nodes, in place, so
// the bookmarks that name it still do.
function takeLead(heading: StoredNode, length: number): void {
  let left = length;
  const content: StoredNode[] = [];
  for (const node of heading.content ?? []) {
    if (left > 0 && node.type === 'text') {
      const text = node.text ?? '';
      const kept = text.slice(left);
      left -= text.length - kept.length;
      if (kept) content.push({ ...node, text: kept });
    } else content.push(node);
  }
  if (content.length) heading.content = content;
  else delete heading.content;
}

// How many characters of a heading's text are its typed number and the space after it.
function prefixLength(text: string, bareCounts: boolean): number {
  const typed = PREFIXES.map((prefix) => prefix.exec(text)?.[0]).find(Boolean);
  const number = typed ?? (bareCounts ? BARE.exec(text)?.[0] : undefined);
  if (!number) return 0;
  return number.length + (/^\s*/.exec(text.slice(number.length))?.[0].length ?? 0);
}

interface Placed {
  readonly at: number;
  readonly level: number;
  readonly node: StoredNode;
  readonly parent: Placed | undefined;
  readonly children: Placed[];
  readonly text: string;
  readonly native: boolean;
  readonly token: string;
}

export interface RemovedHeadingNumber {
  readonly section: number;
  readonly block: number;
  readonly heading: string;
  readonly prefix: string;
}

export interface HeadingNumbers {
  readonly policy: 'preserve' | 'detect' | 'legacy';
  readonly native: Set<StoredNode>;
  readonly removed: RemovedHeadingNumber[];
}

function leadingToken(text: string): string {
  return /^(\S+)(?=\s+\S)/.exec(text)?.[1] ?? '';
}

function placeHeadings(blocks: readonly StoredNode[], native: ReadonlySet<StoredNode>) {
  const placed: Placed[] = [];
  const stack: Placed[] = [];
  const groups = new Map<string, Placed[]>();
  blocks.forEach((node, at) => {
    if (node.type !== 'heading' || node.attrs?.title === true) return;
    const level = isNumber(node.attrs?.level) ? node.attrs.level : 1;
    while (stack.length && (stack.at(-1)?.level ?? 0) >= level) stack.pop();
    const parent = stack.at(-1);
    const text = leadingText(node);
    const token = leadingToken(text);
    const heading: Placed = {
      at,
      level,
      parent,
      text,
      node,
      token,
      children: [],
      native: native.has(node),
    };
    parent?.children.push(heading);
    placed.push(heading);
    stack.push(heading);
    const key = `${String(parent?.at ?? -1)}:${String(level)}`;
    const group = groups.get(key);
    if (group) group.push(heading);
    else groups.set(key, [heading]);
  });
  return { placed, groups };
}

// Legacy counts bare numbers only when the full sibling group counts from 1.
function countsBare(group: readonly Placed[]): boolean {
  const first = group[0];
  return (
    !!first &&
    group.every((heading, index) => BARE.exec(heading.text)?.[1] === String(index + 1)) &&
    (group.length >= 2 || first.children.some((child) => child.text.startsWith('1.')))
  );
}

// A repeated sequence has one punctuation style and starts at 1, A or I. A single heading
// needs corroboration from its parent's or child's number, e.g. 1 Scope and 1.1 Details.
function sequence(first: Placed) {
  const parent = first.parent;
  const prefix = parent && !parent.native ? parent.token.replace(/[.)]$/, '') : '';
  const nested = prefix && first.token.startsWith(prefix + '.') ? prefix + '.' : '';
  const local = first.token.slice(nested.length);
  const suffix = /[.)]$/.exec(local)?.[0] ?? '';
  const numeral = suffix ? local.slice(0, -1) : local;
  if (numeral === '1') return (i: number) => nested + String(i) + suffix;
  if (nested || !suffix) return null;
  if (numeral === 'A' || numeral === 'a')
    return (i: number) =>
      i <= 26 ? String.fromCharCode(numeral.charCodeAt(0) + i - 1) + suffix : '';
  if (numeral === 'I') return (i: number) => formatRoman(i) + suffix;
  return null;
}

function detected(group: readonly Placed[]): boolean {
  const first = group[0];
  if (!first || first.native) return false;
  const number = sequence(first);
  if (!number || !group.every((h, i) => !h.native && !!h.token && h.token === number(i + 1)))
    return false;
  if (group.length >= 2) return true;
  const label = first.token.replace(/[.)]$/, '');
  if (
    first.parent &&
    !first.parent.native &&
    label === first.parent.token.replace(/[.)]$/, '') + '.1'
  )
    return true;
  return first.children.some(
    (child) => !child.native && child.token.replace(/[.)]$/, '') === label + '.1',
  );
}

/** Remove typed outline labels in document order, preserving the identity of every bookmark. */
export function stripHeadingNumbers(
  blocks: StoredNode[],
  numbers: HeadingNumbers,
  { warnings, section }: { warnings: ImportWarnings; section: number },
): StoredNode[] {
  if (numbers.policy === 'preserve') return blocks;
  const { placed, groups } = placeHeadings(blocks, numbers.native);
  const counted = new Set<Placed>();
  const legacy = numbers.policy === 'legacy';
  for (const group of groups.values()) {
    if (legacy ? countsBare(group) : detected(group)) {
      for (const item of group) counted.add(item);
    }
  }
  for (const heading of placed) {
    if (!legacy && !counted.has(heading)) continue;
    const length = prefixLength(heading.text, counted.has(heading));
    if (!length) continue;
    numbers.removed.push({
      section,
      block: heading.at,
      heading: heading.text,
      prefix: heading.text.slice(0, length),
    });
    takeLead(heading.node, length);
    warnings.add('heading-number-removed');
  }
  return blocks;
}
