// Element ids in a stored document, checked and assigned without the editor, so a server can
// check a document it is given and give ids to one it builds, the way the editor does (DOCE-EDITING-1).

import { type Fields, isString } from '../../utils/value-guards.js';
import type { Writable } from '../../utils/writable.js';
import { cloneJson } from '../clone-json.js';
import { ELEMENT_ID_PATTERN } from '../element-id.js';
import type { DocumentFile, StoredMark, StoredNode } from './document-format.js';
import { isStoredMark } from './stored-node-shape.js';

/** An element whose id is missing, not of the id form, or one an earlier element holds. */
export interface StoredIdProblem {
  /** Where the element is, such as `sections[0].content[2]`. */
  path: string;
  problem: 'missing' | 'invalid' | 'repeated';
  id: unknown;
}

/** How `assignStoredIds` makes ids and attributes the elements it gives one. */
export interface StoredIdOptions {
  /** Makes a fresh id; a deterministic one makes the same ids each time. */
  newId: () => string;
  /** The writer an element that gets an id is attributed to, as the editor does; none by default. */
  author?: string | null | undefined;
}

// A footnote stores its footnote id as `id`, so its element id is `elementId`.
const idKey = (node: StoredNode) => (node.type === 'footnote' ? 'elementId' : 'id');

interface Visit {
  node: StoredNode;
  path: string;
}

// Each element in document order: every stored node but text, outside a footnote's own text,
// which the editor keeps in the footnote area.
function forEachElement(file: DocumentFile, visit: (element: Visit) => void): void {
  const walk = (nodes: readonly StoredNode[], path: string) => {
    nodes.forEach((node, index) => {
      if (node.type === 'text') return;
      const at = `${path}[${String(index)}]`;
      visit({ node, path: at });
      if (node.type !== 'footnote' && node.content) walk(node.content, `${at}.content`);
    });
  };
  file.sections.forEach((section, index) =>
    walk(section.content, `sections[${String(index)}].content`),
  );
}

// Looks up the stored attribute and reserves it for later elements or generated ids.
function checkAndReserveId(
  node: StoredNode,
  taken: Set<unknown>,
): StoredIdProblem['problem'] | null {
  const id = node.attrs?.[idKey(node)];
  const repeated = taken.has(id);
  taken.add(id);
  if (id === undefined || id === null) return 'missing';
  if (!isString(id) || !ELEMENT_ID_PATTERN.test(id)) return 'invalid';
  return repeated ? 'repeated' : null;
}

/** Each element of a stored document whose id is missing, invalid or repeated, in order. */
export function checkStoredIds(file: DocumentFile): StoredIdProblem[] {
  const problems: StoredIdProblem[] = [];
  const taken = new Set<unknown>();
  forEachElement(file, ({ node, path }) => {
    const problem = checkAndReserveId(node, taken);
    if (problem) problems.push({ path, problem, id: node.attrs?.[idKey(node)] });
  });
  return problems;
}

/**
 * A copy of a stored document in which each element `checkStoredIds` reports gets a fresh id. One
 * that had none or an invalid one keeps its author, or takes `author` when it has none; one that
 * repeated an earlier id is a copy, so it takes `author` and drops its assistant session.
 */
export function assignStoredIds(
  file: DocumentFile,
  { newId, author = null }: StoredIdOptions,
): DocumentFile {
  const copy = cloneJson(file);
  const taken = new Set<unknown>();
  const replacements: { node: StoredNode; problem: StoredIdProblem['problem'] }[] = [];
  // Reserve every original id before asking for a new one, including ids after the replacements.
  forEachElement(copy, ({ node }) => {
    const problem = checkAndReserveId(node, taken);
    if (problem) replacements.push({ node, problem });
  });
  for (const { node, problem } of replacements) {
    let fresh = newId();
    while (taken.has(fresh)) fresh = newId();
    taken.add(fresh);
    const attrs: Writable<Fields> = { ...node.attrs, [idKey(node)]: fresh };
    if (problem === 'repeated' || !attrs.author) attrs.author = author;
    if (problem === 'repeated') delete attrs.aiSession;
    if (attrs.author === null) delete attrs.author;
    node.attrs = attrs;
  }
  return copy;
}

type CopyTargets = Map<string, StoredMark[]>;

function rememberTarget(targets: CopyTargets, id: string, mark: StoredMark): void {
  const marks = targets.get(id);
  if (marks) marks.push(mark);
  else targets.set(id, [mark]);
}

function rememberLink(targets: CopyTargets, mark: StoredMark): void {
  const href = mark.attrs?.href;
  if (isString(href) && href.startsWith('#') && href.length > 1)
    rememberTarget(targets, href.slice(1), mark);
}

function rememberMark(targets: CopyTargets, mark: StoredMark): void {
  if (mark.type === 'link') return rememberLink(targets, mark);
  if (mark.type === 'reference') {
    const target = mark.attrs?.target;
    const type = mark.attrs?.referenceType ?? 'internal-heading';
    if (isString(target) && isString(type) && type.startsWith('internal-'))
      rememberTarget(targets, target, mark);
  }
  if (mark.type !== 'formatChange' || !Array.isArray(mark.attrs?.before)) return;
  const previous: readonly unknown[] = mark.attrs.before;
  for (const format of previous)
    if (isStoredMark(format) && format.type === 'link') rememberLink(targets, format);
}

// Drop comment highlights and collect the marks pointing to each source id. Reserving even missing
// targets keeps a previously unresolved mark from pointing to an unrelated element in the copy.
function collectCopyTargets(nodes: readonly StoredNode[] | undefined, targets: CopyTargets): void {
  for (const node of nodes ?? []) {
    if (node.marks) {
      node.marks = node.marks.filter((mark) => mark.type !== 'comment');
      if (!node.marks.length) delete node.marks;
    }
    for (const mark of node.marks ?? []) rememberMark(targets, mark);
    collectCopyTargets(node.content, targets);
  }
}

/**
 * A new document made from a stored one, as a host's "copy from" makes it: every element gets a
 * fresh id from `newId` and is attributed to `author`, as a copy is (DOCE-EDITING-1.5), dropping its
 * assistant session, and the text keeps no comment highlights, since the copy has no threads.
 */
export function copyDocumentFile(
  file: DocumentFile,
  { newId, author = null }: StoredIdOptions,
): DocumentFile {
  const copy = cloneJson(file);
  const targets: CopyTargets = new Map();
  for (const section of copy.sections) {
    collectCopyTargets(section.content, targets);
    collectCopyTargets(section.header?.content ?? [], targets);
    collectCopyTargets(section.footer?.content ?? [], targets);
  }
  const taken = new Set<unknown>(targets.keys());
  forEachElement(copy, ({ node }) => taken.add(node.attrs?.[idKey(node)]));
  forEachElement(copy, ({ node }) => {
    let fresh = newId();
    while (taken.has(fresh)) fresh = newId();
    taken.add(fresh);
    const key = idKey(node);
    const old = node.attrs?.[key];
    if (isString(old) && old) {
      for (const mark of targets.get(old) ?? []) {
        mark.attrs =
          mark.type === 'link'
            ? { ...mark.attrs, href: `#${fresh}` }
            : { ...mark.attrs, target: fresh };
      }
      targets.delete(old);
    }
    const attrs: Writable<Fields> = { ...node.attrs, [key]: fresh, author };
    delete attrs.aiSession;
    if (author === null) delete attrs.author;
    node.attrs = attrs;
  });
  return copy;
}
