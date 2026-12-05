// Keeping tables within the page: after a change that widens a table's columns past the width the
// page's content has, the columns that grew give back what is too much, the widest first, never
// below the narrowest a column may be.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import { Mapping } from 'prosemirror-transform';
import { fitColumns } from '../model/layout/column-widths.js';
import { changedNodes } from '../utils/changed-ranges.js';
import { numbersOrNull, stringOrNull } from './attr-values.js';
import { writeColumnWidths } from './table-resize.js';
import { isRemoteTransaction } from './transaction-kind.js';

export { fitColumns };

// The widths of a table's columns, from the cells of its first row; null while one is unset.
function widthsOf(table: ProseMirrorNode): number[] | null {
  const widths: number[] = [];
  const row = table.firstChild;
  if (!row) return null;
  for (let index = 0; index < row.childCount; index += 1) {
    const colwidth = numbersOrNull(row.child(index).attrs.colwidth);
    if (!colwidth?.length || colwidth.some((width) => !width)) return null;
    widths.push(...colwidth);
  }
  return widths;
}

/** How wide tables may be. */
export interface TableWidthOptions {
  /** The width a table may take in a section, in CSS pixels: the width of its pages' content. */
  readonly maxWidth: (sectionName: string | null) => number;
  /** Whether a change came from elsewhere, already fitted there. Defaults to `isRemoteTransaction`. */
  readonly isRemote?: ((tr: Transaction) => boolean) | undefined;
}

/** Keeps the tables a change widens within the page's content width. */
export function createTableWidth({
  maxWidth,
  isRemote = isRemoteTransaction,
}: TableWidthOptions): Plugin {
  return new Plugin({
    key: new PluginKey('table-width'),
    appendTransaction(transactions, before, after) {
      if (!transactions.some((tr) => tr.docChanged && !isRemote(tr))) return null;
      // Where each table was before the changes, to tell the columns that grew.
      const back = new Mapping(transactions.flatMap((each) => each.mapping.maps)).invert();
      const tr = after.tr;
      changedNodes(after.doc, transactions, (node, pos) => {
        if (node.type.spec.tableRole !== 'table') return !node.isTextblock;
        const max = maxWidth(stringOrNull(after.doc.resolve(pos).node(1).attrs.sectionName));
        if (!(max > 0)) return false;
        const widths = widthsOf(node);
        const total = widths?.reduce((sum, width) => sum + width, 0) ?? 0;
        if (!widths || total <= max) return false;
        const old = before.doc.nodeAt(back.map(pos, 1));
        const previous = (old?.type.spec.tableRole === 'table' && widthsOf(old)) || [];
        const fitted = fitColumns(widths, previous, max);
        if (fitted.some((width, index) => width !== widths[index]))
          writeColumnWidths(tr, pos, fitted);
        return false;
      });
      return tr.docChanged ? tr.setMeta('addToHistory', false) : null;
    },
  });
}
