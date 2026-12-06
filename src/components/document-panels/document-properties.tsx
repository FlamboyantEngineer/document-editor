// The properties pane: what the document, the section at the caret and the block at the caret are,
// in the base library's property panel. The document's template, sections, pages and words; the
// section's template section, page size, orientation and margins; the block's style, element id
// and author. A host adds rows and actions to these sections, and sections of its own among them.

import {
  PropertyPanel,
  PropertyRow,
  PropertySection,
} from '@flamboyantengineer/ui-components/property-panel';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { type ReactNode, useRef, useState } from 'react';
import { countDocumentWords, findCustomStyleAt } from '../../engine/index.js';
import {
  findSectionAt,
  findTemplateSection,
  isStructureNode,
  listDocumentSections,
  type TemplateFile,
} from '../../model/index.js';
import { getPageMap } from '../../pagination/index.js';
import { sameFields } from '../../utils/same-fields.js';
import { isString } from '../../utils/value-guards.js';
import {
  type EditorContext,
  useEditorPart,
  useEditorReader,
  useViewportFrames,
} from '../document-editor/document-editor.js';
import { GivenEditor } from './given-editor.js';
import { DEFAULT_PANELS_LABELS, type DocumentPanelsLabels } from './panel-labels.js';

/** A built-in section of the properties pane, by its id. */
export type PropertiesSectionId = 'document' | 'section' | 'selection';

/** A section a host adds to the properties pane. */
export interface PropertiesSection {
  /** Unique among the pane's sections. */
  readonly id: string;
  readonly title: string;
  /** Its rows (`PropertyRow`), which read what they show of the editor (`useDocumentEditorState`). */
  readonly render: () => ReactNode;
  /** Buttons after its title, which read the editor when pressed. */
  readonly renderActions?: (() => ReactNode) | undefined;
}

/**
 * What a host adds to a built-in section: rows after its own, and buttons after its title, which
 * read what they show of the editor themselves (`useDocumentEditorState`).
 */
export interface PropertiesSectionExtension {
  readonly renderRows?: (() => ReactNode) | undefined;
  readonly renderActions?: (() => ReactNode) | undefined;
}

/** What the properties pane shows. */
export interface DocumentPropertiesProps {
  /** The editor described; the editor holding the pane by default. */
  readonly context?: EditorContext | null | undefined;
  /** The template the document and its sections take their pages from. */
  readonly template?: TemplateFile | undefined;
  /** Its sections, in order: built-in ones by id and the host's; the three built-in ones by default. */
  readonly sections?: readonly (PropertiesSectionId | PropertiesSection)[] | undefined;
  /** Rows and buttons a host adds to the built-in sections. */
  readonly extend?: Partial<Record<PropertiesSectionId, PropertiesSectionExtension>> | undefined;
  readonly labels?: Partial<DocumentPanelsLabels> | undefined;
  readonly className?: string | undefined;
}

const BUILT_IN_SECTIONS: readonly PropertiesSectionId[] = ['document', 'section', 'selection'];

interface Described {
  readonly template: TemplateFile | undefined;
  readonly labels: DocumentPanelsLabels;
  readonly extension: PropertiesSectionExtension | undefined;
}

// The section and the block the caret is in.
function caretNodes(state: EditorState) {
  const { $head } = state.selection;
  let block: ProseMirrorNode | null = null;
  for (let depth = $head.depth; depth > 0 && !block; depth -= 1) {
    const node = $head.node(depth);
    if (!isStructureNode(node) && node.isBlock && node.attrs.dataId !== undefined) block = node;
  }
  return { section: findSectionAt($head)?.node ?? null, block };
}

// What a host adds to a built-in section: its rows and the buttons after its title.
const extraRows = ({ extension }: Described) => extension?.renderRows?.();
const extraActions = ({ extension }: Described) => extension?.renderActions?.();

const text = <V,>(value: V, none: string) =>
  value === null || value === undefined || value === '' ? none : String(value);

// The pages a state is laid out on, as the status bar counts them; 1 in the web layout.
const pagesOf = (state: EditorState, view: EditorContext['view']) =>
  Math.max(getPageMap(state, view).pages().length, 1);

// What the document's rows show: its sections, and the pages and words the status bar counts, not
// the page the caret is on. The pages a projection shows the state on change as it lays them out,
// the state unchanged.
const selectDocument = ({ state, view }: EditorContext) => ({
  sections: listDocumentSections(state.doc).length,
  pages: pagesOf(state, view),
  words: countDocumentWords(state).words,
});

const selectView = ({ view }: EditorContext) => view;

// The pages the layout shows the document on, counted again in a frame after each layout, which
// leaves the state as it was; null until counted.
function useLaidOutPages(view: EditorContext['view'] | null) {
  const read = useEditorReader();
  const [pages, setPages] = useState<number | null>(null);
  // Compared with the last count set, so a frame that counts the same draws nothing.
  const last = useRef(pages);
  useViewportFrames(view, () => {
    const editor = read();
    const next = editor ? pagesOf(editor.state, editor.view) : null;
    if (next === last.current) return;
    last.current = next;
    setPages(next);
  });
  return pages;
}

function DocumentRows(described: Described) {
  const { template, labels } = described;
  const shown = useEditorPart(selectDocument, sameFields);
  const laidOut = useLaidOutPages(useEditorPart(selectView));
  if (!shown) return null;
  return (
    <PropertySection id="document" title={labels.document} actions={extraActions(described)}>
      <PropertyRow label={labels.template}>
        {text(template?.name ?? template?.id, labels.none)}
      </PropertyRow>
      <PropertyRow label={labels.sections}>{shown.sections}</PropertyRow>
      <PropertyRow label={labels.pages}>{laidOut ?? shown.pages}</PropertyRow>
      <PropertyRow label={labels.words}>{shown.words}</PropertyRow>
      {extraRows(described)}
    </PropertySection>
  );
}

// The template section name of the section at the caret, or null for a plain section or none.
const selectSectionName = ({ state }: EditorContext) => {
  const { section } = caretNodes(state);
  return isString(section?.attrs.sectionName) ? section.attrs.sectionName : null;
};

function SectionRows(described: Described) {
  const { template, labels } = described;
  const name = useEditorPart(selectSectionName);
  const own = template && name ? findTemplateSection(template, name) : null;
  // The section's page settings over the document's.
  const page = { ...template?.page, ...own?.page };
  const margins = { ...template?.page?.margins, ...own?.page?.margins };
  const none = labels.none;
  return (
    <PropertySection id="section" title={labels.section} actions={extraActions(described)}>
      <PropertyRow label={labels.section}>
        {own ? (own.label ?? own.name) : labels.body}
      </PropertyRow>
      <PropertyRow label={labels.pageSize}>{text(page.size, none)}</PropertyRow>
      <PropertyRow label={labels.orientation}>
        {page.orientation === 'landscape' ? labels.landscape : labels.portrait}
      </PropertyRow>
      <PropertyRow label={labels.margins}>
        {labels.marginValues({
          top: text(margins.top, none),
          right: text(margins.right, none),
          bottom: text(margins.bottom, none),
          left: text(margins.left, none),
        })}
      </PropertyRow>
      {extraRows(described)}
    </PropertySection>
  );
}

// A block's style: its custom style, its heading level or its type.
function styleOf(context: EditorContext, block: ProseMirrorNode | null): string | null {
  const custom = findCustomStyleAt(context.state);
  if (custom) return custom;
  if (!block) return null;
  if (block.type.name === 'heading') return context.labels.heading(Number(block.attrs.level));
  if (block.type.name === 'paragraph') return context.labels.paragraph;
  return block.type.name.replaceAll('_', ' ');
}

// What the selection's rows show of the block at the caret: its style, element id and author.
const selectBlock = (context: EditorContext) => {
  const { block } = caretNodes(context.state);
  return {
    style: styleOf(context, block),
    element: block?.attrs.dataId as unknown,
    author: block?.attrs.dataAuthor as unknown,
  };
};

function SelectionRows(described: Described) {
  const { labels } = described;
  const shown = useEditorPart(selectBlock, sameFields);
  if (!shown) return null;
  return (
    <PropertySection id="selection" title={labels.selection} actions={extraActions(described)}>
      <PropertyRow label={labels.style}>{text(shown.style, labels.none)}</PropertyRow>
      <PropertyRow label={labels.element}>{text(shown.element, labels.none)}</PropertyRow>
      <PropertyRow label={labels.author}>{text(shown.author, labels.none)}</PropertyRow>
      {extraRows(described)}
    </PropertySection>
  );
}

const BUILT_IN_ROWS = { document: DocumentRows, section: SectionRows, selection: SelectionRows };

/**
 * The properties of the document, of the section at the caret and of the block at the caret, with
 * the host's rows, actions and sections.
 */
export function DocumentProperties(props: DocumentPropertiesProps) {
  return (
    <GivenEditor context={props.context}>
      <PropertiesOfEditor {...props} />
    </GivenEditor>
  );
}

const isEditor = () => true;

function PropertiesOfEditor(props: DocumentPropertiesProps) {
  const inEditor = useEditorPart(isEditor);
  if (!inEditor) return null;
  const labels = { ...DEFAULT_PANELS_LABELS, ...props.labels };
  const sections = props.sections ?? BUILT_IN_SECTIONS;
  const keys = sections.map((section) => (isString(section) ? section : section.id));
  return (
    <PropertyPanel
      className={props.className}
      isReadOnly
      allowsMultipleExpanded
      defaultExpandedKeys={keys}
    >
      {sections.map((section) => {
        if (!isString(section)) {
          return (
            <PropertySection
              key={section.id}
              id={section.id}
              title={section.title}
              actions={section.renderActions?.()}
            >
              {section.render()}
            </PropertySection>
          );
        }
        const Rows = BUILT_IN_ROWS[section];
        return (
          <Rows
            key={section}
            template={props.template}
            labels={labels}
            extension={props.extend?.[section]}
          />
        );
      })}
    </PropertyPanel>
  );
}
