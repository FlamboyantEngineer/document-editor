// Editing a template's section content and placeholders in place, on the pages of its preview shown
// in parts (`createTemplatePreview` with `parts`): each template section's starting content and
// its placeholder are sections the writer edits, and the host hears each part's new content to
// write into its template. The rest of the preview is a read-only sample of the template's styles;
// its headers and footers stay the template's, edited as region editing edits them.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import {
  type DocumentSection,
  findRegionAt,
  joinDocumentPages,
  listDocumentSections,
  listTemplatePartSections,
  type TemplatePartChange,
  writeStoredContent,
} from '../model/index.js';
import { footnotesOf } from './document-sections.js';
import { templateEditingAttributes } from './region-editing.js';
import { withoutScriptOutput } from './template-script-previews.js';
import { isRemoteTransaction } from './transaction-kind.js';

/** What editing the template's content needs: whether it is on, and who hears each edit. */
export interface TemplateContentEditingOptions {
  readonly enabled: () => boolean;
  readonly onChange: (change: TemplatePartChange) => void;
}

/** The template content editing plugin's key. */
const templateContentEditingKey = new PluginKey<DecorationSet>('templateContentEditing');

// Whether each template content editing plugin edits in place now, set when it is made.
const enabledBy = new WeakMap<Plugin<DecorationSet>, () => boolean>();

/** Whether a template's section content and placeholders are edited in place. */
export function editsTemplateContent(state: EditorState): boolean {
  const plugin = templateContentEditingKey.get(state);
  return Boolean(plugin && enabledBy.get(plugin)?.());
}

/**
 * The lock of a preview shown in parts, for an edit lock (`isLocked` of `createDocumentEditing`):
 * the writer may change a template section's content and placeholder and the pages' headers and
 * footers, and nothing of the sample around them, a section's own sample shown alone included.
 */
export function isTemplatePreviewLocked(doc: ProseMirrorNode, pos: number): boolean {
  const region = findRegionAt(doc.resolve(pos));
  if (!region) return true;
  if (region.kind === 'header' || region.kind === 'footer') return false;
  return region.kind !== 'content' || !isPartSection(doc, region.section);
}

// Whether a section of a preview shown in parts holds a part: it is one of the first two sections
// of its name. A third holds the sample of a section shown alone.
function isPartSection(doc: ProseMirrorNode, section: DocumentSection) {
  if (section.name === null) return false;
  const before = listDocumentSections(doc)
    .slice(0, section.index)
    .filter((each) => each.name === section.name);
  return before.length < 2;
}

// The names of a document's sections in order, which a writer's change keeps.
const sectionNames = (doc: ProseMirrorNode) =>
  listDocumentSections(doc)
    .map((section) => section.name ?? '')
    .join('\u0000');

// Whether a change is the writer's: not the pagination's, the regions set from the template, nor
// one from elsewhere.
const isWriters = (tr: Transaction) =>
  tr.docChanged &&
  tr.getMeta('addToHistory') !== false &&
  !tr.getMeta('appendedTransaction') &&
  !isRemoteTransaction(tr);

// Each part's section marked with the part it holds, and the sample's sections as the sample.
function decorate(doc: ProseMirrorNode): DecorationSet {
  const parts = new Map(
    listTemplatePartSections(doc).map(({ section, part }) => [section.pos, part]),
  );
  const decorations = listDocumentSections(doc).map(({ node, pos }) =>
    Decoration.node(pos, pos + node.nodeSize, { 'data-template-part': parts.get(pos) ?? 'sample' }),
  );
  return DecorationSet.create(doc, decorations);
}
const wholeParts = (doc: ProseMirrorNode) => {
  const paged = doc.children.some(
    (section) => section.type.name === 'page_section' && section.childCount > 1,
  );
  return listTemplatePartSections(paged ? joinDocumentPages(doc).doc : doc);
};

// The parts whose content a change made differ, each with its new content.
function changedParts(before: ProseMirrorNode, after: ProseMirrorNode): TemplatePartChange[] {
  const old = wholeParts(before);
  const now = wholeParts(after);
  if (old.length !== now.length) return [];
  return now.flatMap(({ section, part, content }, index) => {
    const was = old[index];
    const same = was?.section.name === section.name && was.part === part;
    if (!same || was.section.node === section.node) return [];
    const footnotes = footnotesOf(section);
    if (was.content.node.content.eq(content.node.content) && footnotes.eq(footnotesOf(was.section)))
      return [];
    const stored = writeStoredContent(withoutScriptOutput(content.node.content), footnotes.content);
    return [{ section: section.name, part, content: stored }];
  });
}

/**
 * Lets a template's section content and placeholders be edited in place on a preview shown in
 * parts while `enabled` holds: each section is marked with the part it holds
 * (`data-template-part`: `content`, `placeholder` or `sample`), a writer's change that would add,
 * remove or rename a section is refused, and `onChange` hears each part's new content, its script
 * blocks without their output (`withoutScriptOutput`). The root is
 * marked `data-template-editing` meanwhile.
 */
export function createTemplateContentEditing(options: TemplateContentEditingOptions): Plugin {
  const plugin = new Plugin<DecorationSet>({
    key: templateContentEditingKey,
    state: {
      init: (_config, state) => (options.enabled() ? decorate(state.doc) : DecorationSet.empty),
      // A writer keeps the sections, so their marks move with the change.
      apply: (tr, value) => {
        if (!options.enabled()) return DecorationSet.empty;
        if (value === DecorationSet.empty) return decorate(tr.doc);
        return tr.docChanged ? value.map(tr.mapping, tr.doc) : value;
      },
    },
    filterTransaction: (tr) =>
      !options.enabled() || !isWriters(tr) || sectionNames(tr.before) === sectionNames(tr.doc),
    props: {
      decorations(state) {
        return templateContentEditingKey.getState(state) ?? null;
      },
      attributes: () => templateEditingAttributes(options.enabled()),
    },
    view: () => ({
      update(view, previous) {
        if (!options.enabled() || view.state.doc === previous.doc) return;
        for (const change of changedParts(previous.doc, view.state.doc)) options.onChange(change);
      },
    }),
  });
  enabledBy.set(plugin, options.enabled);
  return plugin;
}
