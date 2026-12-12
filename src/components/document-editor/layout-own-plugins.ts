// The plugins a document's layout adds to the editor's own: its page debugging, list starts, page
// variables and dynamic template content, the stored texts of the variables a writer adds, search, authorship, region
// and template content editing with its script previews, sections, template edit defaults, change
// lines, version changes, unbreakable citation identifiers, the refresh of abbreviations a writer
// adds and, unless the host installs its own, its lists of contents.

import type { Plugin } from 'prosemirror-state';
import type { RefObject } from 'react';
import { createEditorReading } from '../../engine/editor-reading.js';
import { createTemplateEditDefaults } from '../../engine/figure-defaults.js';
import {
  createAbbreviationRefresh,
  createAuthorship,
  createChangeLines,
  createDocumentSections,
  createDocumentValues,
  createDynamicTemplates,
  createReferenceIdentifiers,
  createRegionEditing,
  createSearch,
  createTemplateContentEditing,
  createTemplateScriptPreviews,
  createVersionChanges,
} from '../../engine/index.js';
import { findTemplateSection, getTemplatePageMetrics } from '../../model/index.js';
import { createListStarts, createPageDebug, createPageVariables } from '../../pagination/index.js';
import { isString } from '../../utils/value-guards.js';
import { editorContents } from './editor-contents.js';
import type { DocumentLayoutOptions } from './use-document-layout.js';

// The count the host's telemetry is told of a template block another editor renders otherwise.
const TEMPLATE_UNSETTLED = 'document-editor.template-block-unsettled';

/** What the layout's own plugins read of the layout's options. */
type LayoutPluginSource = Pick<
  DocumentLayoutOptions,
  | 'template'
  | 'contents'
  | 'compare'
  | 'markup'
  | 'debug'
  | 'host'
  | 'isEditable'
  | 'isSuggesting'
  | 'shared'
  | 'onRegionChange'
  | 'onTemplatePartChange'
>;

/** The plugins the layout adds to the editor's own, reading the options as they are now. */
export function layoutOwnPlugins(latest: RefObject<LayoutPluginSource>): Plugin[] {
  return [
    createPageDebug({
      shown: () => latest.current.debug ?? {},
      sheet: (section) => {
        const { template } = latest.current;
        const stored: unknown = section.attrs['sectionName'];
        const name = isString(stored) ? stored : null;
        return getTemplatePageMetrics(template, findTemplateSection(template, name));
      },
    }),
    createListStarts(),
    createPageVariables(),
    // A writer who reads or suggests renders nothing: the stored texts do not change either.
    createDynamicTemplates({
      enabled: () => latest.current.isEditable !== false && latest.current.isSuggesting !== true,
      onUnsettled: (block) =>
        latest.current.host?.telemetry?.count?.(TEMPLATE_UNSETTLED, 1, { block }),
    }),
    // A writer who reads or suggests stores no text: no suggestion records the top node's change.
    createDocumentValues(() =>
      latest.current.isEditable === false || latest.current.isSuggesting
        ? null
        : {
            value: (key) => latest.current.host?.variables?.value(key),
            template: latest.current.template,
          },
    ),
    editorContents(latest),
    createEditorReading(() => latest.current.markup ?? 'all'),
    createSearch(),
    createSearch('pane'),
    createAuthorship(),
    createRegionEditing({
      enabled: () => Boolean(latest.current.onRegionChange),
      template: () => latest.current.template,
      onChange: (change) => latest.current.onRegionChange?.(change),
    }),
    createTemplateContentEditing({
      enabled: () => Boolean(latest.current.onTemplatePartChange),
      onChange: (change) => latest.current.onTemplatePartChange?.(change),
    }),
    createTemplateScriptPreviews({
      enabled: () => Boolean(latest.current.onTemplatePartChange),
      runner: () => latest.current.host?.scripts,
    }),
    // In a room, a writer who reads, comments or suggests sets no page header or footer, which the
    // room's guard refuses them (DOCE-COLLAB-7.2); alone, the editor shows them to every reader.
    createDocumentSections({
      template: () => latest.current.template,
      enabled: () =>
        latest.current.shared !== true ||
        (latest.current.isEditable !== false && latest.current.isSuggesting !== true),
    }),
    ...createTemplateEditDefaults(() => latest.current.template),
    createChangeLines(),
    createVersionChanges({
      previous: () => latest.current.compare?.previous ?? null,
      display: () => latest.current.compare?.display ?? 'markup',
      suggestions: () => latest.current.compare?.suggestions ?? 'rejected',
      generated: () => latest.current.compare?.generated ?? false,
      scope: () => latest.current.compare?.scope ?? null,
    }),
    createReferenceIdentifiers(),
    createAbbreviationRefresh({
      glossary: () => latest.current.host?.glossary,
      enabled: () => latest.current.isEditable !== false && latest.current.isSuggesting !== true,
    }),
  ];
}
