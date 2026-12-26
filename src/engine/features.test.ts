import type { Plugin } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { createDocumentKit, FRAGMENT_RULES, type TemplateFile } from '../model/index.js';
import { stringOrNull } from './attr-values.js';
import { createDocumentEditing, createDocumentEditingExtension } from './index.js';

// The registries other code finds by key or by type name (DOCE-FORMAT-7.3): the editing plugins in
// the order they run, and the fragment rules of the splittable types. A change to either changes
// what a host's plugins, commands and stored documents meet, so it changes the spec too.

const TEMPLATE: TemplateFile = { formatVersion: 1, id: 'sample' };

/**
 * A plugin's key name. ProseMirror numbers a key made more than once (`name$2`) and names a plugin
 * made without a key `plugin$`, so the count is left out.
 */
const keysOf = (plugins: readonly Plugin[]) =>
  plugins.map((plugin) =>
    stringOrNull(Object.getOwnPropertyDescriptor(plugin, 'key')?.value)?.replace(/\$\d*$/, ''),
  );

const EDITING_KEYS = [
  'history',
  'history-reveal',
  'selection-reveal',
  'element-ids',
  'footnotes',
  'footnote-numbers',
  'suggested-footnote-entries',
  'body-selection-view',
  'comment-draft',
  'comment-anchors',
  'dispatch-receipts',
  'suggestion-refusal',
  'kept-typing',
  'suggested-break-signs',
  'math-views',
  'object-views',
  'clipboard',
  'delete-in-place',
  'scripts',
  'embeds',
  'checklists',
];
// The way out of a table ending the body, column and row resizing, cells pasted into the grid,
// the rows made even, cell selection, the table pointer and the table keys.
const TABLE_KEYS = [
  'object-exits',
  'table-column-resize',
  'table-row-resize',
  'cell-paste',
  'selectingCells',
  'table-pointer',
  'plugin',
];
// The gap cursor, the list joins, the emptied sections' paragraph, the paging keys, the document's keys with its shortcut table, and the base keymap.
const LAST_KEYS = [
  'plugin',
  'list-joins',
  'section-fill',
  'page-keys',
  'document-shortcuts',
  'plugin',
];
// The typing shortcuts' input rules, the last shortcut they made, Backspace taking it back, and
// addresses ended with Enter or pasted over selected text becoming links.
const TYPING_KEYS = ['plugin', 'typing-rules', 'plugin', 'address-links'];

describe('plugin order', () => {
  it('DOCE-FORMAT-7.3 runs the editing plugins in the recorded key order', () => {
    expect(keysOf(createDocumentEditing(documentSchema))).toEqual([
      ...EDITING_KEYS,
      ...TYPING_KEYS,
      'variable-tokens',
      ...TABLE_KEYS,
      ...LAST_KEYS,
    ]);
  });

  it('DOCE-FORMAT-7.3 places the template plugins before table editing', () => {
    const [first, reveal, selectionReveal, ...rest] = EDITING_KEYS;
    expect(keysOf(createDocumentEditing(documentSchema, { template: () => TEMPLATE }))).toEqual([
      first,
      reveal,
      selectionReveal,
      'edit-lock',
      ...rest,
      'custom-styles',
      'paragraph-numbering',
      ...TYPING_KEYS,
      'variable-tokens',
      'table-width',
      ...TABLE_KEYS,
      ...LAST_KEYS,
    ]);
  });

  it('DOCE-FORMAT-7.3 DOCE-EMBEDS-2.1 builds the same keys in the same order from the editing extension', () => {
    const options = { template: () => TEMPLATE };
    const kit = createDocumentKit({ extensions: [createDocumentEditingExtension(options)] });
    expect(keysOf(kit.buildPlugins(undefined))).toEqual(
      keysOf(createDocumentEditing(kit.schema, options)),
    );
    const shared = createDocumentKit({
      extensions: [createDocumentEditingExtension({ history: false })],
    });
    expect(keysOf(shared.buildPlugins(undefined))).toEqual([
      ...EDITING_KEYS.slice(1),
      ...TYPING_KEYS,
      'variable-tokens',
      ...TABLE_KEYS,
      ...LAST_KEYS,
    ]);
  });
});

describe('fragment rule registry', () => {
  it('DOCE-FORMAT-7.3 records which types split and what their whole block resets', () => {
    const registry = Object.fromEntries(
      Object.entries(FRAGMENT_RULES).map(([name, rule]) => [
        name,
        { whole: rule.whole, join: Boolean(rule.join), continues: Boolean(rule.continues) },
      ]),
    );
    const part = { splitPartIndex: null };
    const joined = { join: true, continues: false };
    expect(registry).toEqual({
      paragraph: {
        whole: { ...part, continuationPlaceholder: false },
        join: false,
        continues: false,
      },
      code_block: {
        whole: {
          ...part,
          codeBlockContinued: false,
          codeLineContinued: false,
          codeLineStart: 1,
          codeGutterDigits: null,
        },
        ...joined,
      },
      linked_code_block: {
        whole: {
          ...part,
          codeBlockContinued: false,
          codeLineContinued: false,
          codeGutterDigits: null,
        },
        ...joined,
      },
      table: {
        whole: { ...part, projectedColumnWidths: null, projectedHeaderRows: null },
        ...joined,
      },
      table_figure: { whole: part, ...joined },
      code_figure: { whole: part, ...joined },
      blockquote: { whole: part, ...joined },
      script_block: { whole: part, ...joined },
      dynamic_template: { whole: part, ...joined },
      embed: { whole: part, ...joined },
      layout_section: { whole: part, ...joined },
      bullet_list: { whole: part, ...joined },
      ordered_list: { whole: part, ...joined },
      list_item: { whole: { ...part, orphanedListContinuation: false }, ...joined },
      toc_block: {
        whole: { entryStart: 0, entryEnd: null, showTitle: true },
        join: true,
        continues: true,
      },
    });
  });

  it('DOCE-FORMAT-7.3 names only schema types and attributes in the fragment rules', () => {
    for (const [name, rule] of Object.entries(FRAGMENT_RULES)) {
      const type = documentSchema.nodes[name];
      expect(type, name).toBeDefined();
      for (const attr of Object.keys(rule.whole)) {
        expect(type?.spec.attrs, `${name}.${attr}`).toHaveProperty(attr);
      }
    }
  });
});
