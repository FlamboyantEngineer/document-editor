// Merging a document saved by someone else into the reader's changes (D28): a three-way merge by
// element id against the revision the reader edited from. A block only one side changed takes that
// side's version; a container both sides changed, such as a list or a table, merges its children
// the same way; a block both sides changed differently is a conflict for the reader to settle.

import type { DocumentFile, StoredNode, StoredSection } from '../model/format/document-format.js';
import type { TemplatePin } from '../model/format/template-format.js';
import type { Writable } from '../utils/writable.js';
import { withMergedChildren as withChildren } from './merge-children.js';
import { identifyBlocks } from './merge-identity.js';
import { mergeOrder } from './merge-order.js';
import {
  mergedPlacements,
  type MovingSide,
  type Place,
  type PlacementVersions,
} from './merge-placements.js';
import { elementIdOf, sectionKey } from './stored-elements.js';
import { sameStored as same } from './stored-equality.js';

/** A block or section both sides changed differently, or one side changed and the other deleted. */
export interface MergeConflict {
  /** A competing room template choice, including revisions and an explicit base (null). */
  readonly template?: { readonly mine: TemplatePin | null; readonly theirs: TemplatePin | null };
  /** The block's element id, the section's merge key or the room template key. */
  readonly id: string;
  /** The reader's version, or null when the reader deleted it. */
  readonly mine: StoredNode | StoredSection | null;
  /** The stored version, or null when the other writer deleted it. */
  readonly theirs: StoredNode | StoredSection | null;
}

/** A merged document, with its conflicts showing the reader's version, or the edited one. */
export interface DocumentMerge {
  readonly content: DocumentFile;
  readonly conflicts: readonly MergeConflict[];
}

/** The three versions a merge reads. */
export interface MergeInput {
  /** The stored version the reader edited from. */
  readonly base: DocumentFile;
  /** The reader's version. */
  readonly mine: DocumentFile;
  /** The version stored now. */
  readonly theirs: DocumentFile;
  /** Makes the id of a block that has none in any version; a random one by default. */
  readonly newId?: (() => string) | undefined;
}

type Merged = StoredNode | StoredSection;

// What a merge compares of a node apart from the children it merges one by one: the node without
// its content, or the whole node when its children are not merged apart.
type NodeOwn = StoredNode | Omit<StoredNode, 'content'>;
type SectionOwn = Omit<StoredSection, 'content'>;

// An element and its children as a merge reads them; a section is one too. It merges into a `V`
// (a node or a section), comparing its own settings `O` apart from its children.
interface Element<V extends Merged, O> {
  readonly key: string;
  readonly own: O;
  readonly children: readonly StoredNode[] | null;
  readonly value: V;
  /** A section's settings never conflict: the reader's win when both changed them. */
  readonly section: boolean;
  /** The element rebuilt with merged children; null when a container is left with none it needs. */
  readonly withChildren: (own: O, children: StoredNode[]) => V | null;
}

type NodeElement = Element<StoredNode, NodeOwn>;
type SectionElement = Element<StoredSection, SectionOwn>;

// Children merge one by one when each is an element with an id; otherwise the node is one block.
function mergeableChildren(node: StoredNode): readonly StoredNode[] | null {
  const { content } = node;
  if (!content?.length || node.type === 'footnote') return null;
  return content.every((child) => child.type !== 'text' && elementIdOf(child)) ? content : null;
}

function nodeElement(node: StoredNode): NodeElement {
  const children = mergeableChildren(node);
  const { content: _content, ...own } = node;
  const key = elementIdOf(node) ?? '';
  const value = node;
  return { key, own: children ? own : node, children, value, section: false, withChildren };
}

function sectionElement(section: StoredSection, index: number): SectionElement {
  const { content, ...own } = section;
  return {
    key: sectionKey(section, index),
    own,
    children: content,
    value: section,
    section: true,
    withChildren: (settings, children) => ({ ...settings, content: children }),
  };
}

interface MergeContext {
  conflicts: MergeConflict[];
  /** Each version's elements by id, to find a block a side moved to another container. */
  places: PlacementVersions;
  destinations: ReturnType<typeof mergedPlacements>;
}

// Every element a merge reads by id in a version, with its container: a section, or a node whose
// children merge one by one.
function placesOf(file: DocumentFile): ReadonlyMap<string, Place> {
  const places = new Map<string, Place>();
  const walk = (nodes: readonly StoredNode[], parent: string, nested: boolean) => {
    for (const node of nodes) {
      const id = elementIdOf(node);
      if (id === null) continue;
      places.set(id, { node, parent, nested });
      walk(mergeableChildren(node) ?? [], id, true);
    }
  };
  file.sections.forEach((section, index) =>
    walk(section.content, sectionKey(section, index), false),
  );
  return places;
}

// Conflict alternatives keep their own subtree, with any independently relocated child
// omitted so selecting a conflicting version cannot bring back a second copy.
function withoutMoved<V extends Merged, O>(
  element: Element<V, O>,
  context: MergeContext,
): V | null {
  if (!element.children) return element.value;
  const children: StoredNode[] = [];
  for (const child of element.children) {
    const key = elementIdOf(child) ?? '';
    const side = context.destinations.get(key);
    if (side && context.places[side].get(key)?.parent !== element.key) continue;
    const kept = withoutMoved(nodeElement(child), context);
    if (kept) children.push(kept);
  }
  return element.withChildren(element.own, children);
}

function mergeRetained<V extends Merged, O>(
  kept: Element<V, O>,
  side: MovingSide,
  context: MergeContext,
): V | null {
  if (!kept.children) return kept.value;
  const lists = { base: [], mine: [], theirs: [], [side]: kept.children };
  return kept.withChildren(kept.own, mergeChildren(lists, context));
}

// An element one side no longer holds: gone when the side that holds it left it as it was, kept
// when it is new, and a conflict when one side deleted it and the other changed it.
function mergeOneSided<V extends Merged, O>(
  { base, mine, theirs }: Versions<V, O>,
  context: MergeContext,
): V | null {
  const kept = mine ?? theirs;
  if (!kept) return null;
  if (base && same(withoutMoved(base, context), withoutMoved(kept, context))) return null;
  const value = mergeRetained(kept, mine ? 'mine' : 'theirs', context);
  if (base && value) {
    context.conflicts.push({
      id: kept.key,
      mine: mine ? value : null,
      theirs: theirs ? value : null,
    });
  }
  return value;
}

// An element both sides changed: a container merges its settings and children. Competing
// settings on a block are a conflict, without putting a moved child back in its old container.
function mergeBothChanged<V extends Merged, O>(
  {
    base,
    mine,
    theirs,
  }: { base: Element<V, O> | null; mine: Element<V, O>; theirs: Element<V, O> },
  context: MergeContext,
): V | null {
  const own = mergeOwn(base?.own, mine.own, theirs.own) ?? (mine.section ? mine.own : undefined);
  if (own !== undefined && mine.children && theirs.children) {
    const children = mergeChildren(
      { base: base?.children ?? [], mine: mine.children, theirs: theirs.children },
      context,
    );
    return mine.withChildren(own, children);
  }
  const kept = withoutMoved(mine, context);
  const other = withoutMoved(theirs, context);
  if (kept || other) {
    context.conflicts.push({ id: mine.key, mine: kept, theirs: other });
  }
  return kept ?? other;
}

// The three versions of one element, null where a version does not hold it.
interface Versions<V extends Merged, O> {
  base: Element<V, O> | null;
  mine: Element<V, O> | null;
  theirs: Element<V, O> | null;
}

// The versions to merge for an element of one container. A block a side moved to another
// container is merged once, where that side put it, the reader's place when both moved it, from
// its versions wherever each holds them; in any other container it is left out. Read container by
// container it would be deleted in one and new in the other, and kept in both once the other side
// changed it. A block the other side holds no more stays where it was moved, as a new block does.
function versionsAt<V extends Merged, O>(
  here: Versions<V, O>,
  key: string,
  { context, moved }: MergeRun<V, O>,
): Versions<V, O> | null {
  if (!moved) return here;
  const { places } = context;
  const mover = context.destinations.get(key);
  if (!mover) return here;
  if (!here[mover]) return null;
  if (!places[mover === 'mine' ? 'theirs' : 'mine'].has(key)) return here;
  const held = (side: keyof Versions<V, O>) => {
    const place = places[side].get(key);
    return place ? moved(place.node) : null;
  };
  return { base: held('base'), mine: held('mine'), theirs: held('theirs') };
}

// One element's three versions: the one side that changed it wins, and both changed alike agree.
function mergeElement<V extends Merged, O>(
  versions: Versions<V, O>,
  context: MergeContext,
): V | null {
  const { base, mine, theirs } = versions;
  if (!mine || !theirs) return mergeOneSided(versions, context);
  if (same(mine.value, theirs.value)) return mine.value;
  // A container merges child by child even when one side left it as it was: a block the other
  // side moved into it brings along what the first changed in it, in its old container.
  if (mine.children && theirs.children) return mergeBothChanged({ base, mine, theirs }, context);
  if (base && same(base.value, theirs.value)) return mergeRetained(mine, 'mine', context);
  if (base && same(base.value, mine.value)) return mergeRetained(theirs, 'theirs', context);
  return mergeBothChanged({ base, mine, theirs }, context);
}

// An element's own settings, three ways; undefined when both sides changed them differently.
function mergeOwn<O>(base: O | undefined, mine: O, theirs: O): O | undefined {
  if (same(mine, theirs) || same(base, theirs)) return mine;
  return same(base, mine) ? theirs : undefined;
}
const read = (nodes: readonly StoredNode[]) => nodes.map(nodeElement);

function mergeChildren(
  lists: {
    base: readonly StoredNode[];
    mine: readonly StoredNode[];
    theirs: readonly StoredNode[];
  },
  context: MergeContext,
): StoredNode[] {
  return mergeElements(
    { base: read(lists.base), mine: read(lists.mine), theirs: read(lists.theirs) },
    { context, moved: nodeElement },
  );
}

// A merge of one kind of element. A block a side moved to another container is read again where
// it went with `moved`; sections never move.
interface MergeRun<V extends Merged, O> {
  readonly context: MergeContext;
  readonly moved: ((node: StoredNode) => Element<V, O>) | null;
}

function mergeElements<V extends Merged, O>(
  lists: { base: Element<V, O>[]; mine: Element<V, O>[]; theirs: Element<V, O>[] },
  run: MergeRun<V, O>,
): V[] {
  const { context } = run;
  const byKey = (elements: Element<V, O>[]) => new Map(elements.map((each) => [each.key, each]));
  const maps = { base: byKey(lists.base), mine: byKey(lists.mine), theirs: byKey(lists.theirs) };
  const keys = {
    base: lists.base.map((each) => each.key),
    mine: lists.mine.map((each) => each.key),
    theirs: lists.theirs.map((each) => each.key),
  };
  const results = new Map<string, V>();
  for (const key of new Set([...keys.base, ...keys.mine, ...keys.theirs])) {
    const here = {
      base: maps.base.get(key) ?? null,
      mine: maps.mine.get(key) ?? null,
      theirs: maps.theirs.get(key) ?? null,
    };
    const versions = versionsAt(here, key, run);
    const result = versions && mergeElement(versions, context);
    if (result) results.set(key, result);
  }
  return mergeOrder(keys, new Set(results.keys())).flatMap((key) => results.get(key) ?? []);
}

// One side's change of a value from the base: the reader's when they changed it, else the store's.
const mergedValue = <T>(base: T, mine: T, theirs: T): T => (same(base, mine) ? theirs : mine);
const ownText = (file: DocumentFile, key: string) =>
  file.values && Object.hasOwn(file.values, key) ? file.values[key] : undefined;

// The document's language and direction, merged as the pin is, and its texts, merged key by key, so two
// writers who refreshed different variables keep both texts (DOCE-FORMAT-1.7).
function mergedSettings({ base, mine, theirs }: MergeInput): Partial<DocumentFile> {
  const language = mergedValue(base.language, mine.language, theirs.language);
  const direction = mergedValue(
    base.direction ?? null,
    mine.direction ?? null,
    theirs.direction ?? null,
  );
  const keys = new Set([base, mine, theirs].flatMap((file) => Object.keys(file.values ?? {})));
  const values = Object.fromEntries<string>(
    [...keys].flatMap((key) => {
      const text = mergedValue(ownText(base, key), ownText(mine, key), ownText(theirs, key));
      return text === undefined ? [] : [[key, text] as const];
    }),
  );
  const partial: Partial<DocumentFile> = {};
  if (language) partial.language = language;
  if (direction) partial.direction = direction;
  if (Object.keys(values).length) partial.values = values;
  return partial;
}

const sectionsOf = (file: DocumentFile) => file.sections.map(sectionElement);

/**
 * Merges the reader's changes and the stored ones, both made from `base`, by element id (DOCE-
 * SESSION-4.1). A block both changed differently, or one changed and the other deleted, is a
 * conflict: the merged content shows the reader's version, or the changed one over a deletion.
 * The template pin, language and direction merge the same way, the reader's winning when both changed
 * them, and the variable texts key by key. Blocks without
 * an id are given one first, shared by the versions that hold the same block (`identifyBlocks`).
 */
export function mergeDocuments(input: MergeInput): DocumentMerge {
  const { base, mine, theirs } = identifyBlocks(input);
  const places = { base: placesOf(base), mine: placesOf(mine), theirs: placesOf(theirs) };
  const context: MergeContext = {
    conflicts: [],
    places,
    destinations: mergedPlacements(places),
  };
  const sections = mergeElements(
    { base: sectionsOf(base), mine: sectionsOf(mine), theirs: sectionsOf(theirs) },
    { context, moved: null },
  );
  const template = same(base.template ?? null, mine.template ?? null)
    ? (theirs.template ?? null)
    : (mine.template ?? null);
  const head: Writable<Omit<DocumentFile, 'sections'>> = { formatVersion: mine.formatVersion };
  if (template) head.template = template;
  const content: DocumentFile = { ...head, ...mergedSettings({ base, mine, theirs }), sections };
  return { content, conflicts: context.conflicts };
}
